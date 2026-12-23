# Contributing

    npm ci --ignore-scripts
    npm test

- One change, one pull request. Say what you checked, and what you did not.
- A change of behaviour comes with a test that fails without it.
- SonarQube's gate has to pass. Repair the cause; do not hide an issue, and do not remove a test to get past it.
- Never edit `runs/`. The logs are evidence.
- Use only packages of `@future-agi`, and no new ones without a reason.
- During the hackathon Tirion writes the code. Name its session in the commit: `Tirion-Session: <id>`.
