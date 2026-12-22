"""Runs a project's linters and its tests, and writes one JUnit file with the verdicts of both.

    python /opt/redeye/checks.py --junit .redeye-junit.xml --config /opt/redeye/checks.json

Exit code 0: all passed. 1: something failed. 2: something could not run, and then there is no JUnit file.
The current folder is a pull request's checkout and is not trusted.
"""

import argparse
import fnmatch
import json
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import xml.etree.ElementTree as ET
from pathlib import Path

PASSED, FAILED, CANNOT_RUN = 0, 1, 2
# Windows allows about 32,000 characters in one command line.
FILES_PER_RUN = 100
TOOL_TIMEOUT_SECONDS = 180
# Redeye hands 1000 characters of a failure to the Mechanic.
TEXT_LIMIT = 900
NOT_XML = re.compile("[^\t\n\r\x20-\ud7ff\ue000-\ufffd\U00010000-\U0010ffff]")
LINE_BREAKERS = re.compile("[\t\n\r\x85\u2028\u2029]")
CRASHED = re.compile(r"^Traceback \(most recent call last\)", re.MULTILINE)
BAD_INPUT = (OSError, ValueError, KeyError, TypeError, AttributeError, re.error, ET.ParseError)


class CannotRun(Exception):
    """An error of the run. It says nothing about the pull request."""


def tail(text):
    return text.strip()[-300:]


def path_inside(folder, value, option):
    """The absolute path that an option names, refused when it leaves the folder."""
    # Not realpath: a link at the report's place must be removed itself, not the file it points to.
    path = os.path.normpath(os.path.join(folder, value))
    if not path.startswith(folder + os.sep):
        raise CannotRun(f"{option} must name a file in {folder}")
    return path


def find_program(name, root):
    """The absolute path of a program that does not come from the checkout."""
    if name == "python":
        return sys.executable
    if os.path.isabs(name):
        candidates = [Path(name)]
    else:
        # Not shutil.which: on Windows it looks in the current folder first.
        endings = ["", ".exe"] if os.name == "nt" else [""]
        folders = [folder for folder in os.environ.get("PATH", "").split(os.pathsep) if os.path.isabs(folder)]
        candidates = [Path(folder, name + ending) for folder in folders for ending in endings]
    for candidate in candidates:
        if candidate.is_file() and os.access(candidate, os.X_OK) and root not in candidate.resolve().parents:
            return str(candidate)
    raise CannotRun(f'cannot find the program "{name}" outside the checkout')


def list_files(root):
    """Every file of the checkout as a relative path with forward slashes.

    Git cannot be asked: the .git file of a worktree names a folder that is not in the container. Redeye makes a
    fresh checkout for every run, so before anything has run the files on disk are the tracked ones.
    """

    def refuse(error):
        raise error

    found = []
    for folder, folders, names in os.walk(root, onerror=refuse):
        folders[:] = [name for name in folders if name != ".git"]
        paths = [Path(folder, name) for name in names if name != ".git"]
        found.extend(path.relative_to(root).as_posix() for path in paths if not path.is_symlink())
    return sorted(found)


def matches(path, patterns):
    return any(fnmatch.fnmatchcase(path, pattern) for pattern in patterns)


def files_for(tool, tracked):
    exclude = tool.get("exclude", [])
    files = [path for path in tracked if matches(path, tool["files"]) and not matches(path, exclude)]
    if not files:
        raise CannotRun(f"{tool['name']}: the checkout has no file for it")
    # Such a name could be split over two lines of the tool's output and so hide its own failure.
    odd = [path for path in files if NOT_XML.search(path) or LINE_BREAKERS.search(path)]
    if odd:
        raise CannotRun(f"{tool['name']}: a file name has control characters: {ascii(odd[0])}")
    return files


def start_tool(tool, files, root):
    program, *args = tool["command"]
    # The leading ./ keeps a file called --config=x.py from being read as an option.
    command = [find_program(program, root), *args, *(f"./{path}" for path in files)]
    timeout = tool.get("timeoutSeconds", TOOL_TIMEOUT_SECONDS)
    try:
        return subprocess.run(
            command, cwd=root, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace",
            timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise CannotRun(f"{tool['name']} took longer than {timeout} seconds") from error


def sections(pattern, output):
    """Yields each file name the pattern finds, with the text from there to the next one."""
    found = list(re.finditer(pattern, output, re.MULTILINE))
    ends = [match.start() for match in found[1:]] + [len(output)]
    for match, end in zip(found, ends):
        yield match["file"], output[match.start():end]


def collect_complaints(tool, files, root, outputs):
    """Maps each file the tool complains about to what it says."""
    known = {os.path.normcase(root / path): path for path in files}
    named = [found for pattern in tool["complaints"] for output in outputs for found in sections(pattern, output)]
    complaints = {}
    for name, text in named:
        path = known.get(os.path.normcase(os.path.normpath(root / name)))
        if path is None:
            raise CannotRun(f"{tool['name']} complains about a file it was not given: {ascii(name)}")
        complaints[path] = complaints.get(path, "") + text
    return complaints


def run_tool(tool, files, root):
    name = tool["name"]
    done = start_tool(tool, files, root)
    said = f"exit {done.returncode}: {tail(done.stderr or done.stdout)}"
    if done.returncode not in [0, *tool["failedCodes"]] or CRASHED.search(done.stderr):
        raise CannotRun(f"{name} crashed or is missing, {said}")
    if "crash" in tool and re.search(tool["crash"], done.stdout + "\n" + done.stderr, re.MULTILINE):
        raise CannotRun(f"{name} reports an error of its own, {said}")

    complaints = collect_complaints(tool, files, root, [done.stdout, done.stderr])
    if done.returncode != 0 and not complaints:
        raise CannotRun(f"{name} crashed or is missing: it failed but names no file, {said}")
    return complaints


def shorten(text):
    clean = NOT_XML.sub("\ufffd", text).strip()
    if len(clean) <= TEXT_LIMIT:
        return clean
    return clean[:TEXT_LIMIT].rsplit("\n", 1)[0] + "\n... (cut)"


def check_files(tool, tracked, root):
    """One test case for each file, whatever the verdict, so that the ids stay the same from run to run."""
    files = files_for(tool, tracked)
    complaints = {}
    for start in range(0, len(files), FILES_PER_RUN):
        complaints.update(run_tool(tool, files[start:start + FILES_PER_RUN], root))
    cases = []
    for path in files:
        case = ET.Element("testcase", classname=f"lint.{tool['name']}", name=path)
        if path in complaints:
            failure = ET.SubElement(case, "failure", message=f"{tool['name']} complains about this file")
            failure.text = shorten(complaints[path])
        cases.append(case)
    return cases


def has_failures(suites):
    return any(suite.find(f".//testcase/{kind}") is not None for suite in suites for kind in ("failure", "error"))


def read_report(path, note):
    if not (os.path.lexists(path) and stat.S_ISREG(os.lstat(path).st_mode)):
        raise CannotRun(f"the tests left no JUnit file, {note}")
    try:
        report = ET.parse(path).getroot()
    except ET.ParseError as error:
        raise CannotRun(f"the tests left a broken JUnit file ({error}), {note}") from error
    suites = [report] if report.tag == "testsuite" else list(report)
    if not any(suite.find(".//testcase") is not None for suite in suites):
        raise CannotRun(f"the tests reported no test, {note}")
    return suites


def run_tests(command, root):
    """Runs the project's own tests, which is the pull request's code, and returns their JUnit suites."""
    folder = tempfile.mkdtemp(prefix="redeye-")
    try:
        junit = os.path.join(folder, "tests.xml")
        program, *args = [part.replace("{junit}", junit) for part in command]
        done = subprocess.run(
            [find_program(program, root), *args], cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT, encoding="utf-8", errors="replace", check=False,
        )
        note = f"exit {done.returncode}: {tail(done.stdout)}"
        if done.returncode < 0:
            raise CannotRun(f"the tests were killed, {note}")
        suites = read_report(junit, note)
        if done.returncode != 0 and not has_failures(suites):
            raise CannotRun(f"the tests failed but their report names no failed test, {note}")
        return suites
    finally:
        shutil.rmtree(folder, ignore_errors=True)


def write_report(path, suites):
    report = ET.Element("testsuites")
    report.extend(suites)
    # "x" never follows a link that the tests left in this place.
    with open(path, "xb") as file:
        ET.ElementTree(report).write(file, encoding="utf-8", xml_declaration=True)


def remove(path):
    if os.path.lexists(path):
        os.remove(path)


def run_checks(config, root):
    tracked = list_files(root)
    # The linters go first: once the tests run, the pull request's code could rewrite the files they judge.
    cases = [case for tool in config["tools"] for case in check_files(tool, tracked, root)]
    failed = sum(case.find("failure") is not None for case in cases)
    # Without a name, because Redeye puts the names of suites in front of the ids.
    lint = ET.Element("testsuite", tests=str(len(cases)), failures=str(failed))
    lint.extend(cases)
    return [*run_tests(config["test"], root), lint]


def main():
    parser = argparse.ArgumentParser(description="Runs linters and tests and writes one JUnit file.")
    parser.add_argument("--junit", required=True)
    parser.add_argument("--config", required=True)
    options = parser.parse_args()
    root = Path.cwd().resolve()
    try:
        junit = path_inside(str(root), options.junit, "--junit")
        remove(junit)
        # Only from beside this script, which is in the image, and never from the checkout.
        config_file = path_inside(os.path.dirname(os.path.abspath(__file__)), options.config, "--config")
        with open(config_file, encoding="utf-8") as file:
            config = json.load(file)
        suites = run_checks(config, root)
        remove(junit)
        write_report(junit, suites)
    except CannotRun as error:
        print(f"checks.py: {error}", file=sys.stderr)
        return CANNOT_RUN
    except BAD_INPUT as error:
        print(f"checks.py: {type(error).__name__}: {error}", file=sys.stderr)
        return CANNOT_RUN
    return FAILED if has_failures(suites) else PASSED


if __name__ == "__main__":
    sys.exit(main())
