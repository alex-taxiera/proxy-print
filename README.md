# Print My Proxy

**[printmyproxy.com](https://printmyproxy.com)**

Print My Proxy lays out proxy playing cards for printing at home. Drop in card
images, tune bleed, cut guides and duplex alignment for your specific printer,
and export print-ready PDFs. It also generates the registration marks and DXF
cut lines that automatic cutters like the Silhouette Cameo need.

Everything runs in your browser. There is no account, no upload, and no server
holding your images — card data, settings and projects live in your browser's
IndexedDB, and PDFs are rendered locally in web workers.

## Features

**Getting cards in**

- Upload local image files, or drag and drop them onto the page.
- Import an [MPC Autofill](https://mpcfill.com) order XML; fronts, backs, slot
  counts and the default card back are all read from the file and the images
  are pulled from the MPC Autofill CDN.
- Paste a decklist and resolve it against [Scryfall](https://scryfall.com),
  with a configurable default import language.
- Change a card's printing from its menu, step through the rest of the deck
  without closing the dialog, and change every copy of a card (basic lands,
  say) at once.

**Layout**

- Card sizes: standard (63×88mm), Japanese (59×86mm), tarot (70×120mm), or
  custom.
- Page sizes: Letter, Legal, Tabloid, A4, A3, A3+, or custom, in inches or
  millimetres.
- Print modes: duplex, side-by-side, inline faces, fronts only, backs only.
- Per-face X/Y offsets and rotation to calibrate a duplex printer that doesn't
  land the back exactly on the front.
- Configurable grid columns, row and column gaps, with optional separate gaps
  for the back face.
- Bleed edge synthesis for borderless art, plus cut guides with adjustable
  colour, thickness, length and placement.

**Preview and editing**

- Paginated preview with zoom, drag-and-drop reordering, and multi-select.
- Per-card and bulk actions: duplicate, remove, download, move between pages,
  say whether an image has its print margin, add or remove upscaling, darken
  edges, revert to original.

**Output**

- Print-ready PDFs rendered in parallel across web workers, with a DPI cap
  (300–1200) and optional JPG conversion to keep file sizes manageable. Output
  is split automatically before hitting Chrome's 2GB blob limit.
- Auto-cutter support: generate a base PDF carrying Silhouette registration
  marks (including a borderless mode that moves marks to 3.5mm from the edge to
  fit 3×3 layouts), and export a matching DXF of rounded-rect cut lines. In
  Silhouette Studio, set Preferences → Import → DXF → Open to "As-is", then
  center the imported cut lines on the page.
- Optional 4× upscaling of low-resolution art: plain bicubic or Lanczos, or the
  `anime-fast` AI model via TensorFlow.js, running on WebGPU where available and
  falling back to WebGL.

**Saving and sharing**

- Save layout settings as named presets, and card sets as named projects.
- Export either as a ZIP bundle containing the settings, base PDF bytes and
  image blobs, then import it elsewhere with name-collision resolution.

## Quick start

Requires **Node 24 or newer**.

```bash
git clone git@github.com:alex-taxiera/proxy-print.git
cd proxy-print
npm ci
npm run dev
```

The dev server binds to your LAN (`vite --host`) so you can test on a phone or
tablet. `npm run dev` also starts the Chakra typegen watcher; if you edit
`src/theme.ts` outside of it, run `npm run typegen` to regenerate theme types.

> The repo carries ~131MB of TensorFlow.js model weights in `public/models/`,
> so the initial clone is large.

## Scripts

| Script                         | What it does                                                  |
| ------------------------------ | ------------------------------------------------------------- |
| `npm run dev`                  | Vite dev server on the LAN, plus Chakra typegen in watch mode |
| `npm run build`                | Type-check every tsconfig project, then bundle                |
| `npm run preview`              | Build, then serve through the real Cloudflare Worker runtime  |
| `npm test`                     | Vitest in watch mode                                          |
| `npm run test:run`             | Vitest once                                                   |
| `npm run lint` / `lint:fix`    | ESLint                                                        |
| `npm run format` / `format:ci` | Prettier write / check                                        |
| `npm run check:pr`             | Typegen, lint, format check and build — the pre-commit gate   |
| `npm run typegen`              | Regenerate Chakra theme types from `src/theme.ts`             |
| `npm run storybook`            | Storybook on port 6006                                        |
| `npm run build-storybook`      | Static Storybook build                                        |
| `npm run deploy`               | Build and deploy to Cloudflare Workers                        |
| `npm run desktop:dev`          | Run the desktop app against the dev server                    |
| `npm run desktop:build`        | Build the desktop app and its installers                      |

A Husky pre-commit hook runs `npm run check:pr`, so commits are blocked on lint,
formatting and a clean build.

## Project structure

```
src/
├── App.tsx            Providers, plus a gate that waits for IndexedDB hydration
├── Layout.tsx         The only screen: header, preview, sidebar, bottom bar
├── index.tsx          Sentry init and the React root
├── theme.ts           Chakra system: tokens and component recipes
├── asm/               imghelper.c compiled to WASM — alpha-channel detection
├── components/
│   ├── BottomBar/     Pagination, preview actions, selection action bar
│   ├── Header/         Header, community banner, social links
│   ├── Preview/       Page grid, drag overlay, zoom, and Card/ internals
│   ├── Sidebar/       Uploader, settings form, base PDFs, DXF and bundle export
│   └── ui/            Chakra v3 snippet components and their recipes
├── context/           Images, selection, preview, settings schema, cutter,
│                      download and upscale queue managers
├── desktop/           Desktop-only glue: window controls, save dialog,
│                      external links, updater
├── hooks/             useGeneratePdf, useTransfer, useUpscaleImage, and friends
├── queries/           Image fetching, the Scryfall client and the MPC
│                      Autofill client (desktop only)
├── store/             Persisted settings store, download progress store
├── utils/             Bleed, DXF, grid layout, base PDFs, decklist parsing,
│                      and the transfer/ bundle format
└── workers/           PDF render pipeline, Silhouette marks, zip and upscale
```

Elsewhere:

- `src-tauri/` — the desktop app's Rust side: window setup, capabilities and
  the MPC Autofill request command. See [Desktop app](#desktop-app).
- `.storybook/` — Storybook config; stories run as a Vitest browser project.
- `.github/workflows/` — CI and deploys, see below.
- `.agents/skills/` — vendored Chakra UI agent skills, pinned by
  `skills-lock.json`. `.claude/skills/` symlinks to them, and also holds
  `release/`, the skill for cutting a release.
- `.cursor/sentry.mdc` — Sentry usage rule for agents.
- `test/rats.xml` — a sample MPC Autofill order XML for manual testing.
- `public/models/` — TensorFlow.js weights for the upscaler.

## Configuration

Copy `.env.example` to `.env.local`. Every variable is optional; the app runs
with none of them set.

| Variable                  | Purpose                                                                             |
| ------------------------- | ----------------------------------------------------------------------------------- |
| `VITE_SENTRY_DSN`         | Sentry DSN. Unset disables error reporting.                                         |
| `VITE_SENTRY_ENV`         | Environment reported to Sentry; defaults to Vite's `MODE`.                          |
| `VITE_CLOUDFLARE_ORIGINS` | Comma-separated mirror hosts substituted for `cards.scryfall.io` when fetching art. |

In development, Vite proxies `/cdn-images` to the MPC Autofill CDN to work
around CORS. Production fetches the CDN directly.

## Testing

Unit tests are colocated in `src/` as `*.test.ts` and run in Node via
`vitest.config.ts` — they cover the pure layout, geometry, bleed, DXF, decklist
and bundle logic, including snapshot tests of the PDF operation spec.

Storybook stories run as a separate Vitest browser project (defined inside
`vite.config.ts`) in headless Chromium via Playwright. Playwright is only that
browser provider; there are no end-to-end specs.

## Deployment

The app deploys to Cloudflare Workers as an assets-only Worker with SPA
fallback. `wrangler.jsonc` defines two environments:

| Environment  | Domains                                                                                  |
| ------------ | ---------------------------------------------------------------------------------------- |
| `production` | `printmyproxy.com`, `proxyprint.taxiera.net` (legacy)                                    |
| `staging`    | `dev.printmyproxy.com`, `dev-proxyprint.taxiera.net` and `devprint.taxiera.net` (legacy) |

The Worker itself is still named `proxy-print`. Renaming it in Cloudflare would
create a new Worker and drop the custom domain bindings, so it keeps the
pre-rebrand slug.

Workflows in `.github/workflows/`:

- **`test-and-build.yml`** — install, typegen, lint, format check and build.
  Runs on PRs into `trunk`, and is called by every deploy workflow.
- **`deploy-staging.yml`** — deploys to staging on every push to `trunk`,
  skipping release commits.
- **`deploy-production.yml`** — deploys to production on a `v*` tag.
- **`deploy-preview.yml`** — manually dispatched; uploads a Worker version under
  a per-branch preview alias and reports the URL in the job summary.
- **`manual-release.yml`** — manually dispatched from `trunk` with a
  patch/minor/major choice. It bumps the version from the latest `v*` tag,
  tags it, and opens a draft release. Pushing the tag triggers the production
  deploy and the desktop release build. Publishing the draft ships the desktop
  update. The `release` agent skill in `.claude/skills/release/` goes through
  the whole process, from the release notes to publishing.
- **`desktop-release.yml`** — on a `v*` tag, builds the desktop app for
  Windows, macOS and Linux and attaches the installers and updater manifest to
  that draft release. On every push to `trunk` it builds a beta and replaces
  the installers on the `desktop-beta` pre-release, cancelling the build of
  any older push. Dispatched by hand it only builds, keeping the installers as
  workflow artifacts.
- **`desktop-check.yml`** — formats, lints and tests the Rust crate on PRs
  that touch `src-tauri/`.

### Self-hosting

`Dockerfile` builds the app and serves `dist/` from nginx with an SPA fallback:

```bash
docker compose up --build   # http://localhost:3000
```

This path is independent of the Cloudflare deployment and isn't exercised by CI.

## Desktop app

The same app also ships as a desktop app built with [Tauri 2](https://tauri.app).
It is the web build in a native window, plus the things a browser can't do:

- **MPCFill art.** The "Change print..." dialog gains an MPCFill tab, which
  searches an [MPC Autofill](https://github.com/chilli-axe/mpc-autofill) server
  for other images of the card. The MPC Autofill API sends no CORS headers for
  third-party sites, so the website can't offer this. The server defaults to
  `https://mpcfill.com` and can be changed in the dialog.
- **Its own title bar.** On Windows and Linux the header is the window's title
  bar, with its own minimize, maximize and close buttons; macOS keeps its
  traffic lights over the header.
- **Native save dialogs** for PDF, ZIP, DXF, XML and bundle exports, and
  **in-app updates** from GitHub releases.

Building it needs a [Rust toolchain and Tauri's system
dependencies](https://tauri.app/start/prerequisites/) as well as Node:

```bash
npm run desktop:dev     # the dev server in a desktop window
npm run desktop:build   # installers in src-tauri/target/release/bundle/
```

How it fits together:

- `npm run desktop:*` sets `TAURI_ENV_PLATFORM`, which `vite.config.ts` uses to
  drop the Cloudflare plugin and build to `dist-desktop/`. The web build is
  unaffected.
- Desktop-only frontend code lives in `src/desktop/` and is gated on
  `IS_DESKTOP`. Tauri packages are imported on demand so the web bundle doesn't
  carry them.
- The page can only make the outside requests a browser could, with one
  exception: the `mpcfill_request` command in `src-tauri/src/mpcfill.rs`,
  which reaches a fixed list of MPC Autofill API routes on the configured
  server. What the window may do is listed in
  `src-tauri/capabilities/default.json`.
- The app version comes from `package.json`, so `manual-release.yml` remains the
  only place a version is bumped.
- `src-tauri/app-icon.svg` is a placeholder. Replace it and run
  `npm run tauri icon src-tauri/app-icon.svg` to regenerate `src-tauri/icons/`.

### Releases and updates

`desktop-release.yml` attaches installers and `latest.json` to the draft release
for a tag. Installed apps check
`releases/latest/download/latest.json`, so an update reaches users once that
draft is published.

Every merge into `trunk` also rebuilds the `desktop-beta` pre-release. The
Install App dialog offers it on the dev site, branch previews and local dev,
and offers the latest full release everywhere else. The beta has no
`latest.json` and pre-releases are never GitHub's "latest", so installed apps
never update to it. It keeps `package.json`'s version, so its installers carry
the current release's version number. A beta install keeps the normal updater:
it never sees newer betas, but offers the first full release newer than that
version. The dialog tells dev-site visitors so, and points them to
printmyproxy.com for the regular app.

The Install App dialog follows the URL hash, so it can be linked to directly:
`https://printmyproxy.com/#/install` opens it on the visitor's system, and
`#/install/windows`, `#/install/macos` or `#/install/linux` on that system's
tab.

Updates are signed. One-time setup:

1. `npm run tauri signer generate -- -w ~/.tauri/print-my-proxy.key`
2. Put the contents of the generated `.pub` file in `plugins.updater.pubkey` in
   `src-tauri/tauri.conf.json`, replacing `REPLACE_WITH_UPDATER_PUBLIC_KEY`. The
   release workflow refuses to run while the placeholder is there.
3. Add the private key and its password as the repository secrets
   `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD`.

Keep the private key: installed apps only accept updates signed with it.

The installers are not code-signed (no Apple Developer ID or Windows
certificate), so Windows SmartScreen and macOS Gatekeeper warn on first run.

## Contributing

Run `npm run check:pr` before opening a pull request — the pre-commit hook does
this for you. PRs target `trunk`. Imports are sorted by a Prettier plugin, so
let `npm run format` order them rather than doing it by hand.

Agent-facing conventions and gotchas live in [`AGENTS.md`](./AGENTS.md).

## Community

[Join the Proxy Community Discord!](https://discord.gg/A5AkkyP8CU)

Want to design your own cards? Try [Card Anvil](https://cardanvil.com).

## License

[GNU Affero General Public License v3.0](./LICENSE)
