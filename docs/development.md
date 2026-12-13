## development

How to set up, run, test and deploy the app.

### Prerequisites

[mise.toml](../mise.toml) pins Node.js 22. With [mise](https://mise.jdx.dev) installed, run `mise install` in the repository.

- Node.js 20 or 22 and npm (`node -v` reports 20 or higher).
- A WebGL2 browser, such as a recent Chrome, Edge, Firefox or Safari with hardware acceleration on. Other browsers show a message instead of a blank page.
- TypeScript is a project dependency, so no global install is needed.

### Run

```bash
make setup   # once: npm install and the Playwright Chromium browser
make dev     # Vite dev server at http://localhost:5173
```

Edits apply live, and the dev server reloads on source changes.

Both servers bind `0.0.0.0` (set in `vite.config.ts`), so other devices can reach the dev server
(`:5173`) and the preview server (`:4173`) at `http://<this-machine-IP>:5173`. Find the IP with
`hostname -I` and open the port if it is firewalled (for example `sudo ufw allow 5173/tcp`).

### Commands

The `make` targets are listed in the [project README](../README.md#make-targets). Each one runs the npm script of the same purpose from [package.json](../package.json), so `make` is optional.

### Tests

| Command | What it runs | Time on a 24-core machine |
| --- | --- | --- |
| `make test-unit` | Vitest unit tests in Node, no browser | about 20 s |
| `make test-golden` | Playwright tests in headless Chromium with software GL (SwiftShader) | about 5 min |
| `make test` | Both, unit tests first | |

To run part of a suite: `npx vitest run tests/schema.test.ts`, `npx playwright test controls.spec.ts`,
or `npx playwright test -g "palette"` for the tests whose title matches.

#### Golden tests

The specs in `tests/golden/` drive the real app through the dev server, which Playwright starts
itself (or reuses, if `make dev` is already running). `test-results/` holds the artifacts of the
last run and is ignored by git.

- **Starting state.** Every test starts as a returning visitor whose last design is the built-in
  default image: `playwright.config.ts` puts that design in the browser's storage and the app
  restores it at startup. A first visit generates a flame with a random seed instead, which is a
  different picture on every run and keeps software GL busy for minutes. A test about the first
  visit asks for it with `test.use({ storageState: FIRST_VISIT })`, as `session.spec.ts` does.
  The helpers are in `tests/golden/app.ts`.
- **Comparing pictures.** An escape-time image is refined over 16 frames and each of them differs
  from the one before. Compare finished pictures only: `settledPicture(page)` reads the canvas
  once two frames in a row are identical. Do not sleep for a fixed time and take a screenshot. On a
  busy machine the wait can end before a frame has been drawn.
- **Render-only specs.** `golden`, `quality` and `fractalQuality` only call the render hook,
  which draws off screen at a fixed size. They run in a 160×120 window (`RENDER_ONLY_VIEWPORT`) so
  the live view does not compete with the render. The hook's output is the same bytes at any window size.
- **Parallelism.** Tests run one per worker, spread over the workers test by test
  (`fullyParallel`). The worker count is low on purpose: a sixth of the cores, between 2 and 4.
  SwiftShader uses up to 16 threads per page and the app redraws on every frame, so one 800×600
  page keeps about 13 cores busy. The suite takes the same five minutes with 4, 6 or 8 workers, and
  tests start to time out at 8. `npx playwright test --workers=N` overrides the count.
- **Shared state.** The only state tests share is the dev server's in-memory gallery. Other specs
  add to it whenever they click Save Design, so `gallery.spec.ts` finds its own cards by design name.

#### Unit tests

Vitest runs test files side by side, and the tests inside one file one after another. The slow
suites generate flames and fractals, so they are split over several files:
`flameStyles*.test.ts` (the split is described in `tests/flameStyles.shared.ts`) and
`randomizeFlame*.test.ts`. The longest file takes 16 to 18 s and sets the time of the whole
run. Put a new slow test in the shortest of those files, or in a new one.

### Deploying

The production setup for `https://fractal.burncycl.net` is a dependency-free static server behind
nginx. Its files live in `toprod/` on the server and are not part of this repository. After the
one-time install, `make deploy` builds and restarts the service (sudo is used for the restart only).

Build and install as your normal user. A `sudo npm ci` or `sudo npm run build` leaves root-owned
files in `node_modules/` and `dist/` that the next build cannot replace
(`sudo chown -R "$USER": node_modules dist` repairs it). The server reads `dist/` into memory at
startup, so the live site changes only after the restart. After a release, submit
`https://fractal.burncycl.net/sitemap.xml` to the search engines' webmaster tools.
