# Whose fault is it?

    npm run whose -- owner/repo           # the newest red pull requests, at most 10
    npm run whose -- owner/repo 123       # one pull request

It works for any public repository and needs Node and a clone of Redeye, but no `npm ci`, account, key, Docker or
configuration. A link to a repository or a pull request on github.com works too.

An example of what it prints:

    8 open pull requests looked at, 3 are red.

    Not their fault, 1. main fails in the same way: repair it there, once.
      PR 44  Update the readme
             build (3.8), build (3.9)

    Broken by the pull request itself, 1.
      PR 41  Fix the parser for dates without a year
             lint. Also red on main: build (3.8), build (3.9)

    Cannot tell, 1.
      PR 38  Add a cache
             its base was never tested

    This is what GitHub's results say. Redeye runs the tests itself before it blames
    anybody.

For each red check it looks at the check of the same name on the commit where the pull request left its base branch:

| On the base | Answer |
| --- | --- |
| passed | broken by the pull request itself |
| failed | not its fault: the base fails in the same way |
| no result, or passed and failed | cannot tell |

One check of its own puts a pull request under "Broken by the pull request itself"; what the base fails too stands behind
it. If the base branch has been repaired since, update the pull requests under "Not their fault".

If that commit was never tested, the newest tested one among the last 5 of the base branch takes its place, marked with `*`.
A check that still runs, was cancelled or skipped decides nothing. While one of them has no result (still running or
cancelled), a pull request is not cleared, because that check might be its own fault. Drafts and forks are read like the
others and named below the list.

The rules are those of [eval/label.mjs](../eval/label.mjs), except for three:

- SonarQube counts here, because the author sees it red. But it judges only new code, so a red gate on the base excuses nobody.
- Commit statuses count too. Many projects still use them, and without them a red pull request could look green.
- A name that is both green and red on the base proves nothing. In an unknown repository these can be two different jobs.

It only reads, and only from api.github.com. One run sends at most 40 requests, four at a time; GitHub allows 60 an hour
without a key. If they run out, it says so and prints what it has. `GITHUB_TOKEN` is used if it is set, and sent nowhere else.

The exit code is 0 for an answer, also for "cannot tell", 1 if GitHub could not be read, and 2 for wrong arguments.

## The census: many projects, one table

    npm run census -- eval/census-projects.txt --write    # ask GitHub, save the answers, write the page
    npm run census -- --write                             # make the page again from the saved answers

The list is a file in `eval/` with one `owner/repo` per line; empty lines and lines that start with `#` are skipped. Each
project is asked about as above, one after the other, but with at most 100 requests each. That is more than the 60 an hour
without a key, so set `GITHUB_TOKEN`: with it GitHub allows 5,000 an hour, enough for 45 projects. A project that cannot be
read is a row with the reason. When GitHub's limit is used up, the rest reads "not checked".

Below the headline the page says for how many of "cannot tell" a red check has no result on the base. What could only be read
in part is listed below the table, one line for each reason.

The answers go to `eval/census.json`: numbers, verdicts and the names of the checks, but no titles, people or links. The page
`docs/CENSUS.md` is counted from that file alone. Without `--write` it is printed.
