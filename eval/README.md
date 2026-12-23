# The examiner

Scores the verdicts of a night against an answer key that comes from GitHub's own results, not from us.

    npm run eval -- runs/<runId>-summary.json

A pull request whose label cannot be proven from GitHub's results is left out of the score, with the reason.
