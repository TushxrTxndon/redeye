# Recipes

A recipe lets Redeye repair lint and formatting failures. It is a Docker image with a project's test packages, its
linters and `checks.py`, which runs both and writes one JUnit file. Every source file is one test case for each linter,
for example `lint.black > arrow/parser.py`. A linter that is missing or crashes is an error of the run, never a verdict.

## Use the arrow recipe

1. Build the image, from the root of this repository. On Linux add `--build-arg UID=$(id -u)`, and do not build as root.

       docker build -f recipes/arrow/Dockerfile -t redeye-arrow recipes

2. Copy `target` from `arrow/redeye.config.example.json` into your `redeye.config.json`. `image` is the name you gave
   the image, `test` starts `checks.py` in it, and `junit` is the same file as after `--junit`.

## Add a project

Copy `arrow/` and change:

- `requirements.txt`: the linters in the versions the project's own checks use, and what its tests need.
- `checks.json`: `test` is the test command, which writes its JUnit file to `{junit}`. Each entry in `tools` has a `name`,
  a `command` that gets the files at its end, and the `files` it reads (`exclude` is optional). `failedCodes` are the exit
  codes for a complaint, `complaints` the patterns that find the `file` in the output, and `crash` (optional) a pattern
  for the tool's own errors. `timeoutSeconds` is optional too.
- `Dockerfile`: the paths. `checks.json` must lie beside `checks.py`; no other place is accepted.

Copy the project's linter options into the image, as `arrow/` does, and start Python tools with `-I`. Build the image again
when the project changes its options. Try it on the project's own default branch first: everything has to pass there.

## What a pull request can still influence

No configuration file for the linters: arrow's black, isort and flake8 take their options from the image only.
Comments in the code still count: `noqa`, `fmt: off`, `fmt: skip`, `isort: skip`, `isort: skip_file`, `isort: off`.

The tests are the pull request's own code. pytest reads `pytest.toml`, `.pytest.toml`, `pytest.ini`, `.pytest.ini`,
`pyproject.toml`, `tox.ini`, `setup.cfg` and every `conftest.py`, and a `pytest.py` in the checkout would replace pytest.

`src/guards.mjs` refuses a repair that edits `pytest.ini`, `pyproject.toml`, `tox.ini`, `setup.cfg` or `conftest.py`, or that
adds `noqa`. It does not refuse the other files and comments named here.

## Not here: dateutil

dateutil's failing check is `darker`, which judges only the lines changed since a base revision. It would need that base
revision inside the container, where the checkout has no git history today.
