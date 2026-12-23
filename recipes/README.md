# Recipes

A recipe lets Redeye repair lint and formatting failures. It is a Docker image with a project's test packages, its
linters and `checks.py`, which runs both and writes one JUnit file. Every source file is one test case for each linter,
for example `lint.black > arrow/parser.py`. A linter that is missing or crashes is an error of the run, never a verdict.

Before the linters, `checks.py` parses every `*.py` file that one of them reads, for example `syntax > arrow/parser.py`. It
never imports or runs a file for this. When a file is not valid Python and the tests then leave no usable JUnit file, the
report has the syntax and lint cases without tests. When the file stops a linter, the linter runs again without it. A
linter with `together` follows imports and would meet the file again, so its cases are skipped as "not checked".

## Use the arrow recipe

1. Build the image, from the root of this repository. On Linux add `--build-arg UID=$(id -u)`, and do not build as root.

       docker build -f recipes/arrow/Dockerfile -t redeye-arrow recipes

2. Copy `target` from `arrow/redeye.config.example.json` into your `redeye.config.json`. `image` is the name you gave
   the image, `test` starts `tools.py` in it, and `junit` is the same file as after `--junit`. `format` is optional: with it
   Redeye lays out the tests of a pull request with the project's own formatters, because Tirion may not touch a test that exists.
   `newTest` is optional too: the one path at which Tirion may add a test file, after SonarQube refused a repair for its coverage.

## Add a project

Copy `arrow/` and change:

- `requirements.txt`: the linters in the versions the project's own checks use, and what its tests need.
- `requirements.lock`: the same with every dependency and its hashes, which is what the image installs. Make it again
  after each change, in the recipe's folder, with the image's Python version and on Linux:

      pip-compile --generate-hashes --output-file requirements.lock requirements.txt

- `tools.py`: `test` is the test command, which gets the path of its JUnit file at its end. Each entry in `tools` has a
  `name`, a `command` that gets the files at its end, and the `files` it reads (`exclude` is optional). `failedCodes` are
  the exit codes for a complaint, `complaints` the patterns that find the `file` in the output, and `crash` (optional) a
  pattern for the tool's own errors. A match with a group `note` adds text to a complaint but is none itself.
  `together` (optional) gives the tool all files in one run instead of 100 at a time. `timeoutSeconds` is optional too.
  `format` (optional) is the command that lays out the files at its end in place, with the same options as `command`.
- `Dockerfile`: the paths. `tools.py` must lie beside `checks.py`.

A command is what follows `python -I`, so `-m` and a module; `checks.py` adds the rest. With `-I` the checkout is not on
the import path. pytest adds the folder above `tests/` itself when `tests/` has an `__init__.py`.

Copy the project's linter options into the image, as `arrow/` does. Build the image again when the
project changes its options. Try it on the project's own default branch first: everything has to pass there.

## Format files

    python /opt/redeye/tools.py --format tests/test_api.py

runs every tool that has a `format`, in the order of `tools`, on exactly these files. Then it compares the syntax trees
before and after. Only the order of imports and of the names in them, and the indentation of docstrings, may differ. If
more changed or a tool failed, every file is put back and the exit code is 2. Redeye calls it only for complaints of tools
named `black` or `isort`. An image that was built before this has to be built again.

## What a pull request can still influence

No configuration file for the linters: arrow's black, isort, flake8 and mypy take their options from the image only.
Comments in the code still count: `noqa`, `fmt: off`, `fmt: skip`, `isort: skip`, `isort: skip_file`, `isort: off`,
`type: ignore`, `mypy: ...`. mypy also reads the types of a module from the checkout before those of an installed package.

The tests are the pull request's own code. pytest reads `pytest.toml`, `.pytest.toml`, `pytest.ini`, `.pytest.ini`,
`pyproject.toml`, `tox.ini`, `setup.cfg` and every `conftest.py`. A `pytest.py` in the checkout does not replace pytest.

`src/guards.mjs` refuses a repair that edits one of these files, or that adds one of these comments. A comment
that the repair only moves along with its code is not a new one. The guards do not refuse a new folder `black/` or `mypy/` in the root, or an option of mypy that only makes it less strict. A person has to see those.

## Not here: dateutil

dateutil's failing check is `darker`, which judges only the lines changed since a base revision. It would need that base
revision inside the container, where the checkout has no git history today.
