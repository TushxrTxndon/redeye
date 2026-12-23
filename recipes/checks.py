"""Runs a project's linters and its tests, and writes one JUnit file with the verdicts of both.

    python /opt/redeye/tools.py --junit .redeye-junit.xml
    python /opt/redeye/tools.py --format tests/test_api.py

tools.py is the project's own module. It names the tools and hands them to main().

Exit code 0: all passed. 1: something failed. 2: something could not run, and then there is no JUnit file.
With --format the project's formatters lay out these files in place. 0: done. 2: every file is as it was before.
The current folder is a pull request's checkout and is not trusted.
"""

import argparse
import ast
import fnmatch
import itertools
import os
import re
import shutil
import stat
import subprocess
import sys
import tempfile
import warnings
import xml.etree.ElementTree as ET
from pathlib import Path

PASSED, FAILED, CANNOT_RUN = 0, 1, 2
# -I keeps the checkout off the import path, or its modules could replace a tool. It also ignores
# PYTHONDONTWRITEBYTECODE, so -B says the same again.
PYTHON = (sys.executable, "-I", "-B", "-X", "utf8")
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


def path_inside(folder, value):
    """The absolute path that --junit names, refused when it leaves the folder."""
    # Not realpath: a link at the report's place must be removed itself, not the file it points to.
    path = os.path.normpath(os.path.join(folder, value))
    if not path.startswith(folder + os.sep):
        raise CannotRun(f"--junit must name a file in {folder}")
    return path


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


def reads(tool, path):
    return matches(path, tool["files"]) and not matches(path, tool.get("exclude", []))


def files_for(tool, tracked):
    files = [path for path in tracked if reads(tool, path)]
    if not files:
        raise CannotRun(f"{tool['name']}: the checkout has no file for it")
    # Such a name could be split over two lines of the tool's output and so hide its own failure.
    odd = [path for path in files if NOT_XML.search(path) or LINE_BREAKERS.search(path)]
    if odd:
        raise CannotRun(f"{tool['name']}: a file name has control characters: {ascii(odd[0])}")
    return files


def start_tool(tool, files, root):
    # The leading ./ keeps a file called --config=x.py from being read as an option.
    command = [*PYTHON, *tool["command"], *(f"./{path}" for path in files)]
    timeout = tool.get("timeoutSeconds", TOOL_TIMEOUT_SECONDS)
    try:
        return subprocess.run(
            command, cwd=root, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace",
            timeout=timeout, check=False,
        )
    except subprocess.TimeoutExpired as error:
        raise CannotRun(f"{tool['name']} took longer than {timeout} seconds") from error


def sections(pattern, output):
    """Yields each match of the pattern, with the text from there to the next one."""
    found = list(re.finditer(pattern, output, re.MULTILINE))
    ends = [match.start() for match in found[1:]] + [len(output)]
    for match, end in zip(found, ends):
        yield match, output[match.start():end]


def collect_complaints(tool, files, root, outputs):
    """Maps each file the tool complains about to what it says."""
    known = {os.path.normcase(root / path): path for path in files}
    named = [found for pattern in tool["complaints"] for output in outputs for found in sections(pattern, output)]
    texts, blamed = {}, set()
    for match, text in named:
        path = known.get(os.path.normcase(os.path.normpath(root / match["file"])))
        # A note only explains. It can name any file, even one of an installed package.
        if not match.groupdict().get("note"):
            if path is None:
                raise CannotRun(f"{tool['name']} complains about a file it was not given: {ascii(match['file'])}")
            blamed.add(path)
        texts[path] = texts.get(path, "") + text
    return {path: text for path, text in texts.items() if path in blamed}


def describe_end(done):
    return f"exit {done.returncode}: {tail(done.stderr or done.stdout)}"


def refuse_crash(tool, done, codes):
    """Raises when the tool failed by itself. `codes` are the exit codes that say something about the files."""
    name = tool["name"]
    if done.returncode not in codes or CRASHED.search(done.stderr):
        raise CannotRun(f"{name} crashed or is missing, {describe_end(done)}")
    if "crash" in tool and re.search(tool["crash"], done.stdout + "\n" + done.stderr, re.MULTILINE):
        raise CannotRun(f"{name} reports an error of its own, {describe_end(done)}")


def run_tool(tool, files, root):
    done = start_tool(tool, files, root)
    refuse_crash(tool, done, [0, *tool["failedCodes"]])
    complaints = collect_complaints(tool, files, root, [done.stdout, done.stderr])
    if done.returncode != 0 and not complaints:
        raise CannotRun(f"{tool['name']} crashed or is missing: it failed but names no file, {describe_end(done)}")
    return complaints


def shorten(text):
    clean = NOT_XML.sub("\ufffd", text).strip()
    if len(clean) <= TEXT_LIMIT:
        return clean
    return clean[:TEXT_LIMIT].rsplit("\n", 1)[0] + "\n... (cut)"


def syntax_error(source):
    """Why the bytes of a file are not valid Python, or None. They are parsed, never run."""
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("ignore")
            ast.parse(source)
    # Not only SyntaxError: a hostile file can also raise ValueError, RecursionError, MemoryError or what its codec raises.
    except Exception as error:  # pylint: disable=broad-exception-caught
        text = f"{type(error).__name__}: {getattr(error, 'msg', None) or error}"
        number = getattr(error, "lineno", None)
        if not number:
            return text
        line = b"".join(source.splitlines()[number - 1:number])
        return f"{text}, line {number}\n{line.decode('utf-8', 'replace')[:300]}"
    return None


def check_syntax(tools, tracked, root):
    """One test case for each Python file of the tools, and the set of the files that are not valid."""
    files = {path for tool in tools for path in files_for(tool, tracked) if path.endswith(".py")}
    cases, invalid = [], set()
    for path in sorted(files):
        case = ET.Element("testcase", classname="syntax", name=path)
        error = syntax_error((root / path).read_bytes())
        if error:
            invalid.add(path)
            ET.SubElement(case, "failure", message="this file is not valid Python").text = shorten(error)
        cases.append(case)
    return cases, invalid


def run_beside_invalid(tool, files, invalid, root):
    """run_tool, but an invalid file that stops the tool does not end the run. Also returns the files left unchecked."""
    try:
        return run_tool(tool, files, root), []
    except CannotRun:
        if invalid.isdisjoint(files):
            raise
    # Such a tool follows imports, so it would come upon the invalid file again.
    if tool.get("together"):
        return {}, files
    valid = [path for path in files if path not in invalid]
    complaints = run_tool(tool, valid, root) if valid else {}
    complaints.update({path: "It is not valid Python." for path in files if path in invalid})
    return complaints, []


def check_files(tool, tracked, root, invalid):
    """One test case for each file, whatever the verdict, so that the ids stay the same from run to run."""
    files = files_for(tool, tracked)
    size = len(files) if tool.get("together") else FILES_PER_RUN
    complaints, unchecked = {}, set()
    for start in range(0, len(files), size):
        found, missed = run_beside_invalid(tool, files[start:start + size], invalid, root)
        complaints.update(found)
        unchecked.update(missed)
    cases = []
    for path in files:
        case = ET.Element("testcase", classname=f"lint.{tool['name']}", name=path)
        if path in complaints:
            failure = ET.SubElement(case, "failure", message=f"{tool['name']} complains about this file")
            failure.text = shorten(complaints[path])
        elif path in unchecked:
            ET.SubElement(case, "skipped", message=f"not checked: an invalid file stopped {tool['name']}")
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
        done = subprocess.run(
            [*PYTHON, *command, junit], cwd=root, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE,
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


def run_checks(project, root):
    tracked = list_files(root)
    # The linters go first: once the tests run, the pull request's code could rewrite the files they judge.
    cases, invalid = check_syntax(project["tools"], tracked, root)
    cases.extend(case for tool in project["tools"] for case in check_files(tool, tracked, root, invalid))
    failed = sum(case.find("failure") is not None for case in cases)
    # Without a name, because Redeye puts the names of suites in front of the ids.
    lint = ET.Element("testsuite", tests=str(len(cases)), failures=str(failed))
    lint.extend(cases)
    try:
        return [*run_tests(project["test"], root), lint]
    except CannotRun as error:
        if not invalid:
            raise
        # An invalid file can keep the tests from starting. That is the pull request's fault and not the run's.
        print(f"checks.py: reported without tests: {error}", file=sys.stderr)
        return [lint]


def file_to_format(root, value):
    """The file as a relative path. A missing one, one outside of the checkout and one behind a link are refused."""
    path = os.path.normpath(os.path.join(root, value))
    is_inside = path.startswith(f"{root}{os.sep}") and os.path.normcase(os.path.realpath(path)) == os.path.normcase(path)
    if not (is_inside and os.path.isfile(path)):
        raise CannotRun(f"--format needs files of the checkout, not {ascii(value)}")
    return Path(path).relative_to(root).as_posix()


def names_of(statement):
    """One text for each name that an import statement brings in."""
    source = ""
    if isinstance(statement, ast.ImportFrom):
        source = f"from {'.' * statement.level}{statement.module or ''} "
    return [f"{source}import {alias.name} as {alias.asname}" for alias in statement.names]


def sort_imports(statements):
    """The same statements, with the names of imports that follow each other in an order of ours."""
    result = []
    for is_import, group in itertools.groupby(statements, lambda node: isinstance(node, (ast.Import, ast.ImportFrom))):
        result.extend(sorted(name for node in group for name in names_of(node)) if is_import else group)
    return result


def strip_docstring(node):
    first = node.body[0] if node.body else None
    if isinstance(first, ast.Expr) and isinstance(first.value, ast.Constant) and isinstance(first.value.value, str):
        first.value.value = "\n".join(line.strip() for line in first.value.value.splitlines()).strip()


def syntax_of(source, path):
    """The syntax tree as text, without what a formatter may change: the order of imports and the indentation of docstrings."""
    try:
        tree = ast.parse(source)
        for node in ast.walk(tree):
            if isinstance(node, (ast.Module, ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)):
                strip_docstring(node)
            if isinstance(node, ast.Constant):
                # Only says whether a string was written as u"...".
                node.kind = None
            for name, value in ast.iter_fields(node):
                if isinstance(value, list) and value and isinstance(value[0], ast.stmt):
                    setattr(node, name, sort_imports(value))
        return ast.dump(tree)
    except (SyntaxError, ValueError, RecursionError) as error:
        raise CannotRun(f"{ascii(path)} cannot be read as Python: {type(error).__name__}") from error


def formatters_for(project, files):
    """The project's formatters, each with those of the files that it reads."""
    tools = [tool for tool in project["tools"] if "format" in tool]
    for path in files:
        if not any(reads(tool, path) for tool in tools):
            raise CannotRun(f"no formatter reads {ascii(path)}")
    chosen = [(tool, [path for path in files if reads(tool, path)]) for tool in tools]
    return [(tool, paths) for tool, paths in chosen if paths]


def format_files(names, project, root):
    files = sorted({file_to_format(str(root), name) for name in names})
    if not files:
        raise CannotRun("--format needs at least one file")
    chosen = formatters_for(project, files)
    before = {path: (root / path).read_bytes() for path in files}
    try:
        for tool, paths in chosen:
            refuse_crash(tool, start_tool({**tool, "command": tool["format"]}, paths, root), [0])
        for path, source in before.items():
            if syntax_of(source, path) != syntax_of((root / path).read_bytes(), path):
                raise CannotRun(f"the formatters changed more than the layout of {ascii(path)}")
    except BaseException:
        for path, source in before.items():
            (root / path).write_bytes(source)
        raise


def check_project(argv, project, root):
    parser = argparse.ArgumentParser(description="Runs linters and tests and writes one JUnit file.")
    parser.add_argument("--junit", required=True)
    options = parser.parse_args(argv)
    junit = path_inside(str(root), options.junit)
    remove(junit)
    suites = run_checks(project, root)
    remove(junit)
    write_report(junit, suites)
    return FAILED if has_failures(suites) else PASSED


def main(argv, project):
    root = Path.cwd().resolve()
    try:
        # Not for argparse, which would take a file called --x.py for an option.
        if argv[:1] == ["--format"]:
            format_files(argv[1:], project, root)
            return PASSED
        return check_project(argv, project, root)
    except CannotRun as error:
        print(f"checks.py: {error}", file=sys.stderr)
        return CANNOT_RUN
    except BAD_INPUT as error:
        print(f"checks.py: {type(error).__name__}: {error}", file=sys.stderr)
        return CANNOT_RUN
