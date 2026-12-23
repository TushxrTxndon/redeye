"""Works out the examples of one file with the code of the checkout in the current folder.

    python -I -B -X utf8 /deps/eval/examples.py pr48.json

eval/examples.mjs starts it in a container. The first line of the input is a marker, and only a line that starts with it is
an answer. It is not an argument, because the checkout's code could read those.
"""

import importlib
import json
import os
import sys
from pathlib import Path

TEXT_LIMIT = 500


def describe(error):
    lines = str(error).splitlines() or [""]
    return f"{type(error).__name__}: {lines[0]}"[:TEXT_LIMIT]


def load(name, root):
    sys.path.insert(0, str(root))
    module = importlib.import_module(name)
    # The image could have the project installed too.
    origin = getattr(module, "__file__", None)
    if origin is None or not Path(origin).resolve().is_relative_to(root):
        raise ImportError(f"{name} does not come from the checkout")
    return module


def work_out(code, names):
    try:
        # The code is ours, from eval/examples/. What it calls is the checkout's, so all of this runs in a container.
        return {"value": str(eval(code, dict(names)))[:TEXT_LIMIT]}  # pylint: disable=eval-used
    except Exception as error:  # pylint: disable=broad-exception-caught
        return {"error": describe(error)}


def answer_all(asked, root):
    name, examples = asked["import"], asked["examples"]
    try:
        names = {name: load(name, root)}
    except Exception as error:  # pylint: disable=broad-exception-caught
        return [{"id": example["id"], "error": describe(error)} for example in examples]
    return [{"id": example["id"], **work_out(example["code"], names)} for example in examples]


def main(name):
    marker = sys.stdin.readline().strip()
    if not marker:
        print("examples.py: the first line of the input must be a marker", file=sys.stderr)
        return 2
    asked = json.loads((Path(__file__).resolve().parent / "examples" / name).read_text(encoding="utf-8"))
    # From here on, whatever the checkout prints goes to stderr.
    output = os.dup(1)
    os.dup2(2, 1)
    answers = answer_all(asked, Path.cwd().resolve())
    with os.fdopen(output, "w", encoding="utf-8", newline="\n") as file:
        file.writelines(f"{marker} {json.dumps(answer)}\n" for answer in answers)
    return 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1]))
