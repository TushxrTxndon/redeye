# All checks were green, and the repair was still wrong

In [the second run](EVIDENCE.md#the-second-run) Redeye opened 11 drafts. Every one had passed the tests, the Reviewer and SonarQube.
We read them anyway. Ten were right. [Draft 63](https://github.com/TushxrTxndon/arrow-mirror/pull/63), the repair for
[pull request 38](https://github.com/TushxrTxndon/arrow-mirror/pull/38), was wrong.

## What the author wanted

arrow turns a time difference into words, like "2 hours ago". The author rounds the number towards zero before the words are chosen.
That matters only for past differences that round to zero: 1 second ago, counted in minutes, went from "0 minutes ago" to "in 0 minutes".
A test of the project expects the old words, so it failed.

## What the repair did

In effect, Tirion wrote: use the rounded number, but if it is zero, use the original one.

```python
trunc(delta) or delta
```

The zero cases were the only ones that the author had changed. So the repair brought every old answer back, and the test passed
because nothing was different any more.

## How we know

We compared 979,020 answers of arrow, in all its languages. The author's commit changes 73,309 of them. Draft 63 changes none.
[The output and the script](receipts/2026-12-23-draft-63.txt) are here. Amogh had found the same before, with 169,371 other cases that are not saved.

## Why Redeye missed it

The Reviewer already had a rule against undoing the author's change. But the code looked different, so it took for granted that
something of the change was left.

Now it has to name one input for which the author's change still gives another result. If it finds none, it refuses.
That took three wordings:

| Reviewer | Refused draft 63 |
| --- | --- |
| Before | 0 of 5 times |
| First wording | 3 of 5 |
| Second wording | 2 of 6 |
| The wording of today | 10 of 10, and it still accepted 10 of 10 right repairs |

These tries are not saved, so the table is our word. We also tuned the wording on this very repair, so it does not show how the
rule does on others. [A new pair of planted repairs](REVIEWER.md) of the same kind is saved, and the Reviewer judged both right.

## What we count

The run gave 11 drafts, 10 right and 1 wrong, and left 5 pull requests to a person. Later we ran Redeye once more on pull request 38
alone, and it left it to a person. That is the right answer, because a test of the project rules out what the author wants. But Tirion
declined by itself that time, so the new rule was not needed. We did not run all 16 again, so we claim no better number.

**This is why Redeye never merges, and a person has the last word.**
