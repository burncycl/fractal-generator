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

### Deploying

The production setup for `https://fractal.burncycl.net` is a dependency-free static server behind
nginx. Its files live in `toprod/` on the server and are not part of this repository. After the
one-time install, `make deploy` builds and restarts the service (sudo is used for the restart only).

Build and install as your normal user. A `sudo npm ci` or `sudo npm run build` leaves root-owned
files in `node_modules/` and `dist/` that the next build cannot replace
(`sudo chown -R "$USER": node_modules dist` repairs it). The server reads `dist/` into memory at
startup, so the live site changes only after the restart. After a release, submit
`https://fractal.burncycl.net/sitemap.xml` to the search engines' webmaster tools.
