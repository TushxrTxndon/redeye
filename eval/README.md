# The examiner

Scores the verdicts of a night against an answer key that comes from GitHub's own results, not from us.

    npm run eval -- runs/<runId>-summary.json

A pull request without a provable label, or with a newer commit than the labelled one, is left out of the score and listed.
