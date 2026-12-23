# The watchman

Starts Redeye for the night, and starts it again when it dies, until the hours of the night are over.

    npm run night
    npm run night -- --plug 3    # also kill it three times on purpose, in the first third of the night

It writes the planned times down before it kills anything, in `runs/<runId>-watchman.jsonl`. The morning report reads them, so
a planned kill is never told as an accident, and an accident never as a plan.
