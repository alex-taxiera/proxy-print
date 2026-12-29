# AGENTS.md

Working notes for coding agents on Print My Proxy. See [`README.md`](./README.md)
for the product overview, feature list and deployment details.

## Shape of the app

A single-screen, entirely client-side React SPA. There is **no router, no
backend API, no auth and no database**. The Cloudflare Worker serves static
assets only. All state lives in the browser's IndexedDB.

The same bundle also ships as a **Tauri 2 desktop app** (`src-tauri/`). See
[Desktop app](#desktop-app) below.

`src/App.tsx` gates rendering on `useSettingsStore(s => s._hasHydrated)`, so
nothing paints until persisted settings load. Context nesting is
`ImagesProvider → ImageSelectionProvider → PreviewProvider → Layout`.
`src/Layout.tsx` is the only screen.

## Stack

React 19 (with the React Compiler Babel plugin), Chakra UI v3 + Emotion,
Zustand for local state, TanStack Query for async state, Zod for validation,
`idb-keyval` for persistence, `pdf-lib` for PDF assembly, TensorFlow.js for
upscaling, `@dnd-kit` for drag and drop. Vite 8 with the Cloudflare plugin,
Vitest 4, Storybook 10, Sentry for errors and tracing.

## Commands

```bash
npm run dev          # dev server + Chakra typegen watcher
npm run typegen      # regenerate Chakra theme types after editing src/theme.ts
npm run test:run     # unit tests once
npm run check:pr     # typegen + lint + format check + build — run before finishing
npm run desktop:dev  # the app in a Tauri window (needs a Rust toolchain)
```

`npm run check:pr` is the pre-commit hook and the CI gate. Run it before
declaring work done.

## Conventions

- **Imports are sorted by a Prettier plugin** with a fixed group order
  (`@/components/ui/*`, `@/components/*`, `@/*`, relative) and blank lines
  between groups. Don't hand-order imports; run `npm run format`.
- Use the `@` alias for anything outside the current directory.
- Prefer the existing Chakra snippet components in `src/components/ui/` over raw
  Chakra primitives. Note that directory holds a lot of unused CLI-generated
  scaffolding — check whether a component is actually imported before treating
  it as an established pattern.
- Styling goes through the Chakra system in `src/theme.ts`: tokens, semantic
  tokens and recipes. Editing `theme.ts` requires `npm run typegen` before types
  resolve.
- **Lengths are stored in mm and shown in the project's unit** (inches by
  default). Enter them with `LengthInput`, and write them in text with
  `src/utils/length-units.ts`. Saved projects and print jobs hold mm.
- **One print margin:** `PRINT_MARGIN_MM` (0.12 in on every edge,
  `src/utils/print-margin.ts`) is what images are checked for, given, and
  drawn with. Don't write its size anywhere else.
- Wrap meaningful async work in `Sentry.startSpan`. See `.cursor/sentry.mdc`.
- Chakra UI work has vendored skills in `.agents/skills/` (`chakra-ui-builder`
  for building, `chakra-ui-refactor` for reviewing and converting).

## Naming: Print My Proxy vs proxy-print

The product was renamed from "Proxy Print" to **Print My Proxy**. All
user-facing copy should say "Print My Proxy". Several identifiers deliberately
keep the old slug because changing them breaks users or infrastructure — **do
not rename these**:

- `proxy-print-settings` — the persisted settings key in
  `src/store/settingsStore.ts`. Renaming orphans every existing user's settings,
  presets and projects.
- `proxy-print-image-cache` — the IndexedDB image store in
  `src/utils/imageQueryCache.ts`.
- `proxy-print/bundle` — the transfer bundle format literal in
  `src/utils/transfer/schema.ts` and `build-bundle.ts`. This is the
  compatibility contract with already-exported `.zip` bundles.
- The Cloudflare Worker name in `wrangler.jsonc`, the `package.json` name, the
  `proxy-print@` prefix of Sentry release names (`src/utils/sentry-release.ts`),
  and the GitHub repo slug. The Sentry org and project slugs in
  `vite.config.ts` are `proxyprint` and `javascript-react`.
- `com.printmyproxy.desktop` — the desktop app's `identifier` in
  `src-tauri/tauri.conf.json`. It locates the app's data directory, so changing
  it orphans every desktop user's IndexedDB. The updater `pubkey` beside it is
  equally fixed: installed apps only accept updates signed with its key.

Exported ZIP filenames (`print-my-proxy-preset-*.zip` etc.) are cosmetic — the
importer reads the manifest, not the filename — so those did get renamed.

## Desktop app

- **One codebase, gated at runtime.** Desktop-only code lives in `src/desktop/`
  and behind `IS_DESKTOP` (`src/desktop/window.ts`). Import `@tauri-apps/*`
  plugin packages with a dynamic `import()` inside those modules so the web
  bundle doesn't carry them; `@tauri-apps/api/core` is the one static import.
  Everything must still render in a plain browser, Storybook and Node tests.
- **Build mode comes from the Tauri CLI.** It sets `TAURI_ENV_PLATFORM`;
  `vite.config.ts` then drops the Cloudflare plugin and builds to
  `dist-desktop/`. Don't add desktop behaviour to the plain `npm run build`.
- **The header row is the title bar.** `Header.tsx` adds the drag region and,
  where the native frame is off, `WindowControls`. Its height is the
  `--title-bar-height` CSS variable (0 on the web); the dialog and drawer
  recipes start below it, and `DialogRoot`/`DrawerRoot` list it as a persistent
  element so the window stays draggable and closable under a modal. Anything
  new that covers the whole viewport needs the same treatment.
- **No general HTTP access from the page.** The webview can reach what a
  browser could (CORS applies). The only exception is the `mpcfill_request`
  command, which takes an endpoint name, never a path. Add a route there
  rather than adding the HTTP plugin. New native abilities also need a
  permission in `src-tauri/capabilities/default.json`.
- **Scryfall goes through Rust on desktop** (`src-tauri/src/scryfall.rs`,
  `src/desktop/scryfall.ts`). API calls use the `scryfall_request` command
  (fixed to `api.scryfall.com/cards/…`), which `scryfallClient` swaps in for
  `fetch`. Card images load through the `scryfall-img` URI scheme (fixed to
  `cards.scryfall.io`), which `getScryfallUris` returns in place of the
  Cloudflare mirrors. The scheme is in the CSP's `img-src` and `connect-src`.
- **MPCFill art is desktop only** (the MPCFill tab of `ChangePrintDialog`)
  because the MPC Autofill search API has no
  CORS headers. Image downloads still go through the existing CDN path in
  `src/queries/images.ts`. mpcfill.com runs an older build than the upstream
  repo: `/3/editorSearch/` 404s there and the client falls back to `/2/`.
- **Card Anvil hands over print jobs.** Card Anvil's desktop app starts this
  one with `--cardanvil-print <manifest>` to send it forged cards to lay out
  (Card Anvil's "PDF" export). `src-tauri/src/cardanvil_print.rs` checks the
  manifest, copies the images into app data, deletes the manifest as Card
  Anvil's receipt, and queues the request; `CardAnvilPrintDialog` offers it as
  a new project. A second launch reaches the running app through
  `tauri-plugin-single-instance`. **Card Anvil owns the protocol**
  (`docs/print-jobs.md` in its repo), and
  `src-tauri/tests/fixtures/print-job-v1.cardanvil-print` is a byte-identical
  copy of its example: change both together.
- **Downloads go through `downloadBlob`, or `saveFile` for a file made as it
  is written** (both in `src/utils/download-blob.ts`). On desktop they open a
  save dialog and stream the file to `src-tauri/src/save_file.rs` a few
  megabytes at a time; never send a whole file over IPC in one call. Don't
  create blob anchors elsewhere. Preset and project bundles are written with
  `ZipWriter` (`src/utils/transfer/zip-writer.ts`), which streams and writes
  Zip64 past 4 GiB, rather than JSZip's in-memory `generateAsync`. Export
  them through `saveBundle` (`src/utils/transfer/save-bundle.ts`), which
  shows a progress toast once a save location is picked and then that it's
  done.
- **PDF export streams to disk.** `useGeneratePdf` hands each worker's page
  (its bytes, transferred: never a Blob, see below) to a sink
  (`src/utils/pdf-output/`). The desktop sink (`src/desktop/pdf-job.ts`)
  sends each page to `src-tauri/src/pdf_job.rs` as soon as it's made. That
  side shows the save dialog itself and merges the pages into one PDF,
  streaming it to disk. On the web, `stream-sink.ts` does the same merge in
  `pdf-stream-writer.ts`, writing to a file the user picks (Chrome, Edge) or
  to the site's own storage (OPFS) that is then downloaded (Firefox, Safari
  26+), per `file-targets.ts`. The picker opens as the sink is created, so it
  must be created in the Generate click. Only where neither works does
  `web-sink.ts` merge in memory with pdf-lib, splitting at about 512 MB. All
  carry the layout manifest the same way: a PDF without pages
  (`buildManifestHead`) whose catalog entries the merged document keeps.
  Large exports used to die with `NotReadableError`: Chrome keeps Blobs in a
  store of their own, and a Blob made once that store is full can't be read.
- **`tauri dev` is not the shipped app.** It loads the Vite dev server, so the
  CSP in `tauri.conf.json` isn't applied and the `/cdn-images` proxy is in
  play. Check CSP-sensitive things (WASM, workers, TensorFlow.js, new remote
  hosts) in `npm run desktop:build` output.
- Rust changes: `cargo fmt`, `cargo clippy --all-targets -- -D warnings` and
  `cargo test` in `src-tauri/` (CI runs them in `desktop-check.yml`).

## Gotchas

- **Settings store migrations.** `src/store/settingsStore.ts` is at persist
  version 13 with a migration chain from earlier versions. Any change to the
  persisted shape needs a version bump _and_ a migration step. Steps up to v11
  return early (a state only passes through one), so later steps are applied
  to the result of `migrateToV11` rather than appended to that chain. The store uses a
  custom `PersistStorage` over `idb-keyval` rather than JSON so that
  `Uint8Array` base-PDF bytes survive via structured clone.
- **PDF generation measures the live DOM.** `useGeneratePdf.ts` reads the
  rendered preview to derive crop geometry, so preview markup changes can alter
  PDF output. `src/workers/pdf-spec.ts` has snapshot tests; if a snapshot
  changes, verify the resulting PDF rather than just accepting it.
- **Two Vitest configs.** `vitest.config.ts` runs Node unit tests from `src/`
  and is what `npm test` uses. A second project defined inside `vite.config.ts`
  runs Storybook stories in headless Chromium. Playwright is only that browser
  provider; there are no e2e specs.
- **Worker files must stay bundler-friendly.** Everything in `src/workers/` is
  loaded as an ES module worker (`worker.format: "es"`). Keep the pure spec
  modules (`pdf-spec`, `pdf-types`, `pdf-render`, `silhouette-spec`) free of DOM
  dependencies so they stay unit-testable in Node.
- **`src/asm/imghelper.*` is generated** from `imghelper.c` via Emscripten.
  Don't hand-edit the `.js`, `.wasm` or `.d.ts`.
- `src/context/CutterContext.ts` enumerates a `CutterType` union with a single
  member (`silhouette`) — scaffolding, not dead code to remove.

## Git

- PRs target `trunk`.
- Conventional commits, e.g. `fix(preview): split card menu and drag gestures`.
- Releases go through the `manual-release.yml` workflow, run from `trunk` with
  a patch/minor/major choice. It bumps from the latest `v*` tag, tags, and opens
  a draft release. The tag triggers the production deploy and the desktop build
  into that draft, and publishing the draft ships the desktop update. The
  `release` skill (`.claude/skills/release/`) walks through all of it, from
  notes to publishing. Don't bump the version in `package.json` by hand.
- **Sentry releases are named by version.** A tag build is
  `proxy-print@<version>`; every other build is a pre-release of the next
  patch, `proxy-print@<next>-dev+<sha>` (`src/utils/sentry-release.ts`). Only
  tag builds create the release with its commits, so a `Fixes <issue>` commit
  resolves that issue in the version that ships it, and events from older
  versions (tabs left open across a deploy) don't reopen it.
- Every push to `trunk` also rebuilds the `desktop-beta` pre-release
  (`desktop-release.yml`), which the dev site's Install App dialog offers.
  The tag is shared with `BETA_TAG` in `src/desktop-release/github.ts`.
