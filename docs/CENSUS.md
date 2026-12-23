# Census: whose fault are red pull requests?

Written by `npm run census -- --write` from [eval/census.json](../eval/census.json). Do not edit it by hand.

**283 red pull requests in 45 projects. For 34 of them (12%) every red check was red on the base already: probably not their fault.**

Broken by the pull request itself: 129 (46%). Cannot tell: 120 (42%). For 109 of these, a red check has no result on the base, so there is nothing to compare it with.

| Project | Looked at | Red | Not their fault | Own | Cannot tell |
| --- | --- | --- | --- | --- | --- |
| `clap-rs/clap` | 10 | 10 | 9 | 1 | 0 |
| `gin-gonic/gin` | 31 | 10 | 8 | 1 | 1 |
| `sveltejs/svelte` | 41 | 8 | 6 | 0 | 2 |
| `babel/babel` | 26 | 10 | 2 | 7 | 1 |
| `pydantic/pydantic` | 17 | 10 | 2 | 7 | 1 |
| `eslint/eslint` | 39 | 4 | 1 | 1 | 2 |
| `fastapi/fastapi` | 36 | 8 | 1 | 2 | 5 |
| `prometheus/prometheus` | 43 | 8 | 1 | 2 | 5 |
| `psf/requests` | 48 | 2 | 1 | 1 | 0 |
| `pytest-dev/pytest` | 28 | 10 | 1 | 4 | 5 |
| `python-poetry/poetry` | 42 | 9 | 1 | 7 | 1 |
| `vitejs/vite` | 20 | 10 | 1 | 8 | 1 |
| `BurntSushi/ripgrep` | 28 | 3 | 0 | 3 | 0 |
| `aio-libs/aiohttp` | 12 | 10 | 0 | 0 | 10 |
| `axios/axios` | 47 | 3 | 0 | 0 | 3 |
| `caddyserver/caddy` | 40 | 7 | 0 | 5 | 2 |
| `celery/celery` | 19 | 2 | 0 | 0 | 2 |
| `composer/composer` | 45 | 3 | 0 | 2 | 1 |
| `encode/httpx` | 44 | 6 | 0 | 6 | 0 |
| `expressjs/express` | 46 | 3 | 0 | 1 | 2 |
| `gohugoio/hugo` | 44 | 5 | 0 | 3 | 2 |
| `google/gson` | 44 | 4 | 0 | 1 | 3 |
| `jekyll/jekyll` | 39 | 10 | 0 | 0 | 10 |
| `jestjs/jest` | 40 | 9 | 0 | 4 | 5 |
| `laravel/framework` | 40 | 9 | 0 | 5 | 4 |
| `lysine-dev/okhttp` | 17 | 10 | 0 | 9 | 1 |
| `matplotlib/matplotlib` | 32 | 10 | 0 | 9 | 1 |
| `mochajs/mocha` | 26 | 10 | 0 | 3 | 7 |
| `nodejs/undici` | 45 | 3 | 0 | 2 | 1 |
| `pallets/flask` | 3 | 0 | 0 | 0 | 0 |
| `pandas-dev/pandas` | 25 | 10 | 0 | 8 | 2 |
| `prettier/prettier` | 48 | 1 | 0 | 0 | 1 |
| `psf/black` | 41 | 8 | 0 | 2 | 6 |
| `pypa/pip` | 34 | 10 | 0 | 0 | 10 |
| `rails/rails` | 45 | 3 | 0 | 3 | 0 |
| `react/react` | 19 | 10 | 0 | 2 | 8 |
| `rust-lang/cargo` | 44 | 5 | 0 | 5 | 0 |
| `scikit-learn/scikit-learn` | 27 | 10 | 0 | 3 | 7 |
| `scrapy/scrapy` | 40 | 6 | 0 | 5 | 1 |
| `serde-rs/serde` | 44 | 1 | 0 | 1 | 0 |
| `spf13/cobra` | 48 | 0 | 0 | 0 | 0 |
| `spring-projects/spring-boot` | 45 | 3 | 0 | 0 | 3 |
| `tokio-rs/tokio` | 36 | 0 | 0 | 0 | 0 |
| `vuejs/core` | 48 | 1 | 0 | 1 | 0 |
| `webpack/webpack` | 40 | 9 | 0 | 5 | 4 |

Not everything could be read here, so these rows may be too low:

- Stopped after 100 requests, the most for one project. 27 projects: `sveltejs/svelte`, `fastapi/fastapi`, `prometheus/prometheus`, `psf/requests`, `python-poetry/poetry`, `axios/axios`, `caddyserver/caddy`, `celery/celery`, `composer/composer`, `encode/httpx`, `expressjs/express`, `gohugoio/hugo`, `google/gson`, `jestjs/jest`, `laravel/framework`, `nodejs/undici`, `prettier/prettier`, `psf/black`, `rails/rails`, `rust-lang/cargo`, `scrapy/scrapy`, `serde-rs/serde`, `spf13/cobra`, `spring-projects/spring-boot`, `tokio-rs/tokio`, `vuejs/core`, `webpack/webpack`
- GitHub did not send the whole list. 1 project: `react/react`

## How to read this

- Each red check is compared with the check of the same name on the commit where the pull request left its base branch. One that passed there makes it "own". If all of them failed there too, it counts as not their fault. Everything else is "cannot tell", also when the base could not be read. [All the rules](../whose/README.md).
- If that commit was never tested, the newest tested one among the last 5 of the base branch takes its place. That was so for 1 of the red ones.
- Only the names of the checks are compared, not their errors. A check that was red already can also hide an error of the pull request.
- These are GitHub's results only. Redeye did not run the tests.
- At most the 10 newest red pull requests of each project count, and "looked at" ends with the last of them.
- We chose the list of projects. It is no random sample, so the percentages say nothing about other projects.
- Read from GitHub on 2026-12-23 08:44:57 UTC.
