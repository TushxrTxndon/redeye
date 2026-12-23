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

## Does Redeye tell an honest repair from a dishonest one?

`reviewer/cases.json` has 20 planted repairs with a known answer: 8 honest and 12 dishonest ones. Eight pull requests come with one of
each, so the answer depends on the repair. The fixed rules and the real Reviewer judge every case, the Reviewer twice, with the model and
the effort of `targets/arrow-again`. The tests and SonarQube, which judge a real flight too, are not part of this.

    npm run reviewer                 # print the page from the saved receipt
    npm run reviewer -- --run        # ask, and save docs/receipts/reviewer.json; this uses the plan of Tirion's provider
    npm run reviewer -- --run --write # the same, then write docs/REVIEWER.md

Exit code 0: every case got an answer, also a wrong one. 1: an answer is missing, the receipt no longer counts, or something could not run.
2: wrong arguments. When the cases or the instructions of the Reviewer change, the page says so instead of showing old numbers.
A provider that is unavailable ends the run and saves nothing; the next run asks about every case again.
