"""arrow's tools and its test command. In the image this file lies beside checks.py."""

import sys

from checks import main

BLACK = {
    "name": "black",
    "command": (
        "-m", "black", "--config", "/opt/redeye/no-options.toml",
        "--check", "--diff", "--quiet", "--safe", "--target-version=py36", "--",
    ),
    "format": (
        "-m", "black", "--config", "/opt/redeye/no-options.toml", "--quiet", "--safe", "--target-version=py36", "--",
    ),
    "files": ("*.py", "*.pyi"),
    "failedCodes": (1, 123),
    "complaints": (
        r"^--- (?P<file>[^\t\r\n]+)\t.*\r?\n\+\+\+ ",
        r"^error: cannot format (?P<file>[^\t\r\n]+?): Cannot parse",
    ),
    "crash": r"^error: (?!cannot format [^\r\n]+: Cannot parse)",
}

ISORT = {
    "name": "isort",
    "command": ("-m", "isort", "--settings-file", "/opt/redeye/isort.cfg", "--check-only", "--diff", "--"),
    "format": ("-m", "isort", "--settings-file", "/opt/redeye/isort.cfg", "--"),
    "files": ("*.py", "*.pyi"),
    "failedCodes": (1,),
    "complaints": (
        r"^--- (?P<file>[^\t\r\n]+):before\t.*\r?\n\+\+\+ ",
        r"^ERROR: (?P<file>[^\t\r\n]+) Imports are incorrectly sorted",
    ),
    "crash": (
        r"^ERROR: (?!.* Imports are incorrectly sorted)"
        r"|^[^\s+@-]\S*: UserWarning: Unable to parse file|^Broken \d+ paths"
    ),
}

FLAKE8 = {
    "name": "flake8",
    "command": (
        "-m", "flake8", "--isolated", "--exclude=",
        "--per-file-ignores=arrow/__init__.py:F401,tests/*:ANN001,ANN201",
        "--extend-ignore=E203,E501,W503,ANN101,ANN102,ANN401",
        "--format=%(path)s\t%(row)d:%(col)d %(code)s %(text)s", "--",
    ),
    "files": ("*.py",),
    "failedCodes": (1,),
    "complaints": (r"^(?P<file>[^\t\r\n]+)\t\d+:\d+ ",),
    "crash": r"^(?:There was a critical error during execution|Run flake8 with greater verbosity|\.\.\. stopped)",
}

MYPY = {
    "name": "mypy",
    "command": (
        "-m", "mypy", "--config-file", "/opt/redeye/mypy.ini", "--show-error-codes", "--no-pretty",
        "--no-error-summary", "--cache-dir=/dev/null",
    ),
    "files": ("arrow/*.py",),
    "together": True,
    # 2 is a crash, but also a syntax error in a file. Without the name of a file it stays a crash.
    "failedCodes": (1, 2),
    "complaints": (r"^(?P<file>[^\t\r\n]+?)(?::\d+)?: (?:error|(?P<note>note)): ",),
    # mypy names the file that it was reading when it crashed.
    "crash": r"error: INTERNAL ERROR",
}

PROJECT = {
    "test": ("-m", "pytest", "-q", "--no-cov", "-p", "no:cacheprovider", "--junitxml"),
    "tools": (BLACK, ISORT, FLAKE8, MYPY),
}

if __name__ == "__main__":
    sys.exit(main(sys.argv[1:], PROJECT))
