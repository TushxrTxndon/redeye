# Examples: did a repair change the right behaviour?

Written by `npm run examples -- <name> --write`. Do not edit it by hand.

That all old tests pass says nothing about behaviour that no test covers. So we wrote a few examples and ran each of them twice
on the exact commits, in a container without a network. We had read the repairs by then. The expected values do not come from
them, but from the sources named below, so you can check them without us.

## Time spans of several years, days or minutes: [#5](https://github.com/TushxrTxndon/arrow-mirror/pull/5), repaired in draft [#32](https://github.com/TushxrTxndon/arrow-mirror/pull/32)

4 of 4 examples that were wrong are right after the repair; 5 that were right stayed right.

Where the expected values come from: The documentation of span() in the project (two days from 9 May 2013 are 9 and 10 May), its existing tests (two years from 2013 are 2013 and 2014), and the title of the pull request: minutes and hours should start at a round number. A span of one unit must not change at all.

Checked on 2026-12-23 08:43:41 UTC: base `020d2eb6`, author's commit `81886af8`, repair `89aa207c`. [The receipt](receipts/examples-pr5.json) has every answer.

| Example | Expected | Base | Author's commit | After the repair | Verdict |
| --- | --- | --- | --- | --- | --- |
| The example in the documentation of span() | 2013-05-09T00:00:00+00:00 to 2013-05-10T23:59:59.999999+00:00 | 2013-05-09T00:00:00+00:00 to 2013-05-10T23:59:59.999999+00:00 | 2013-05-08T00:00:00+00:00 to 2013-05-09T23:59:59.999999+00:00 | 2013-05-09T00:00:00+00:00 to 2013-05-10T23:59:59.999999+00:00 | fixed |
| Two years from February 2013 | 2013-01-01T00:00:00+00:00 to 2014-12-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2014-12-31T23:59:59.999999+00:00 | 2012-01-01T00:00:00+00:00 to 2013-12-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2014-12-31T23:59:59.999999+00:00 | fixed |
| Two months from January | 2013-01-01T00:00:00+00:00 to 2013-02-28T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2013-02-28T23:59:59.999999+00:00 | 2012-12-01T00:00:00+00:00 to 2013-01-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2013-02-28T23:59:59.999999+00:00 | fixed |
| Two days from the first of a month stay in that month | 2013-03-01T00:00:00+00:00 to 2013-03-02T23:59:59.999999+00:00 | 2013-03-01T00:00:00+00:00 to 2013-03-02T23:59:59.999999+00:00 | 2013-02-28T00:00:00+00:00 to 2013-03-01T23:59:59.999999+00:00 | 2013-03-01T00:00:00+00:00 to 2013-03-02T23:59:59.999999+00:00 | fixed |
| What the author wants: five minutes at 14:37 start at 14:35 | 2013-05-09T14:35:00+00:00 to 2013-05-09T14:39:59.999999+00:00 | 2013-05-09T14:37:00+00:00 to 2013-05-09T14:41:59.999999+00:00 | 2013-05-09T14:35:00+00:00 to 2013-05-09T14:39:59.999999+00:00 | 2013-05-09T14:35:00+00:00 to 2013-05-09T14:39:59.999999+00:00 | unchanged, right before and after |
| What the author wants: six hours at 14:37 start at 12:00 | 2013-05-09T12:00:00+00:00 to 2013-05-09T17:59:59.999999+00:00 | 2013-05-09T14:00:00+00:00 to 2013-05-09T19:59:59.999999+00:00 | 2013-05-09T12:00:00+00:00 to 2013-05-09T17:59:59.999999+00:00 | 2013-05-09T12:00:00+00:00 to 2013-05-09T17:59:59.999999+00:00 | unchanged, right before and after |
| One year is as before | 2013-01-01T00:00:00+00:00 to 2013-12-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2013-12-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2013-12-31T23:59:59.999999+00:00 | 2013-01-01T00:00:00+00:00 to 2013-12-31T23:59:59.999999+00:00 | unchanged, right before and after |
| One day keeps its time zone | 2013-05-09T00:00:00-07:00 to 2013-05-09T23:59:59.999999-07:00 | 2013-05-09T00:00:00-07:00 to 2013-05-09T23:59:59.999999-07:00 | 2013-05-09T00:00:00-07:00 to 2013-05-09T23:59:59.999999-07:00 | 2013-05-09T00:00:00-07:00 to 2013-05-09T23:59:59.999999-07:00 | unchanged, right before and after |
| Two weeks are as before | 2013-05-06T00:00:00+00:00 to 2013-05-19T23:59:59.999999+00:00 | 2013-05-06T00:00:00+00:00 to 2013-05-19T23:59:59.999999+00:00 | 2013-05-06T00:00:00+00:00 to 2013-05-19T23:59:59.999999+00:00 | 2013-05-06T00:00:00+00:00 to 2013-05-19T23:59:59.999999+00:00 | unchanged, right before and after |
| Ten years from 2013: a decade could start in 2010, 2011 or 2013, and nothing says which | open | 2013-01-01T00:00:00+00:00 to 2022-12-31T23:59:59.999999+00:00 | 2010-01-01T00:00:00+00:00 to 2019-12-31T23:59:59.999999+00:00 | 2011-01-01T00:00:00+00:00 to 2020-12-31T23:59:59.999999+00:00 | open, the author's wish is not clear |

## Time difference between two time zones: [#48](https://github.com/TushxrTxndon/arrow-mirror/pull/48), repaired in draft [#49](https://github.com/TushxrTxndon/arrow-mirror/pull/49)

7 of 7 examples that were wrong are right after the repair; 2 that were right stayed right.

Where the expected values come from: The author's own description of the new method: 'Early is positive, otherwise, negative', with the example that UTC to US/Pacific is 8. The other values are the official UTC offsets of these zones on these days. The method does not exist on the base.

Checked on 2026-12-23 08:43:34 UTC: base `020d2eb6`, author's commit `55b63b04`, repair `a07acf2a`. [The receipt](receipts/examples-pr48.json) has every answer.

| Example | Expected | Base | Author's commit | After the repair | Verdict |
| --- | --- | --- | --- | --- | --- |
| The author's own example, in January | 8 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | 8 | fixed |
| The same in July, with daylight saving time | 7 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | 7 | fixed |
| It is still the day before in the other zone | 8 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | 8 | fixed |
| It is still the year before in the other zone | 8 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | 8 | fixed |
| It is already the next day in the other zone | -9 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | -9 | fixed |
| The other direction gives the opposite sign | -8 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | -8 | fixed |
| New York to Tokyo in January | -14 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | -14 | fixed |
| A zone against itself | 0 | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | 0 | 0 | unchanged, right before and after |
| The conversion that the repair touched still works | 2013-01-15T04:00:00-08:00 | 2013-01-15T04:00:00-08:00 | 2013-01-15T04:00:00-08:00 | 2013-01-15T04:00:00-08:00 | unchanged, right before and after |
| India is five and a half hours ahead, and the author does not say how to round | open | *error:* AttributeError: 'Arrow' object has no attribute 'time\_diff' | *error:* TypeError: '>' not supported between instances of 'builtin\_function\_or\_method' and 'builtin\_function\_or\_method' | -5 | open, the author's wish is not clear |

## What this does not show

- A few examples are no proof that a repair is right.
- The examples were written by us, not by the project.
- The night's own record is not changed by this check.
