# The watchman

Starts Redeye for the night, and starts it again when it dies, until the hours of the night are over.

    npm run night
    npm run night -- --plug 3                    # also kill it three times on purpose, in the first third of the night
    npm run night -- --plug 3 --during repair    # the same, but only while Tirion is at work on a repair

No flight is killed twice: a kill that is due waits for the next flight. With `--during repair` it waits until Tirion has been
at work on a repair for five seconds. A kill that finds no such moment before the night ends is written down as skipped.

It writes the planned times down before it kills anything, in `runs/<runId>-watchman.jsonl`. The morning report reads them, so
a planned kill is never told as an accident, and an accident never as a plan. A `killed` line names the flight and the step that
was running, and has `"during": "repair"` if that was asked for.
