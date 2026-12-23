# The black box

Compares the log of a night with what GitHub and SonarQube say in public. It needs no account and no key.

    npm run blackbox                  # the longest night in runs/
    npm run blackbox -- <runId>
    npm run blackbox -- --offline     # ask nobody

Each claim gets one word: **confirmed**, **contradicted**, or **not checked**, which is not a pass.
