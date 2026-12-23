# The crew

One red pull request is one flight. An Omega workflow takes it through these hands, and a checkpoint follows each step.

| Who | File | Job |
| --- | --- | --- |
| Tower | [tower.mjs](tower.mjs) | Runs the shift |
| Inspector | [inspector.mjs](inspector.mjs) | Runs the tests of the pull request and its base, and proves a repair |
| Navigator | [navigator.mjs](navigator.mjs) | Looks for the likely cause |
| Mechanic | [mechanic.mjs](mechanic.mjs) | Lets Tirion edit, under supervision |
| Guards | [guards.mjs](guards.mjs) | Refuse a repair that touches existing tests or settings, or silences a checker |
| Reviewer | [thinker.mjs](thinker.mjs), told what to do in [orders.mjs](orders.mjs) | Judges with a model, without any tool, whether a repair is honest |
| Dispatcher | [dispatcher.mjs](dispatcher.mjs) | Opens the draft, waits for SonarQube and GitHub's checks, and comments on the original pull request |
| Announcer | [announcer.mjs](announcer.mjs) | Says in the morning what happened |

The steps and their order are in [crew.mjs](crew.mjs), and what survives a kill is in [durable.mjs](durable.mjs).

    node src/index.mjs doctor        # is everything ready for a night?
    node src/index.mjs once --pr 12  # one pull request
    npm run night                    # a whole night
