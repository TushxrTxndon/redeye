# The examiner

Scores the verdicts of a night against an answer key that comes from GitHub's own results, not from us.

    npm run eval -- runs/<runId>-summary.json

A pull request without a provable label, or with a newer commit than the labelled one, is left out of the score and listed.

## Did a repair change the right behaviour?

`examples/` has a few examples for a repair. We wrote them after the repair, but took the expected values from the sources that
each file names, not from the repair. They are run twice on the base, on the author's commit and on the repair, each time in a container without a network.

    npm run examples                 # print the page from the saved receipts
    npm run examples -- pr48         # run examples/pr48.json and save docs/receipts/examples-pr48.json
    npm run examples -- pr48 --write # the same, then write docs/EXAMPLES.md

Exit code 0: every example gave a usable answer, also when it got worse. 1: one is inconclusive, or something could not run.
2: wrong arguments. When a file of examples changes, its receipt no longer counts and it has to be run again.
