---
name: release
description: Cut a release of Print My Proxy (proxy-print) — choosing the patch/minor/major bump, writing the release notes, running the Manual Release workflow that bumps, tags and opens the draft, watching the production deploy and the desktop installer build, checking the draft's installers and update manifest, and publishing it. Use whenever the user wants to release, ship, publish, tag or cut a new version, bump the version, write release notes, or finish or fix a release that is still a draft or whose build failed, even if they do not say "release".
---

# Releasing Print My Proxy

One version ships two things:

- **The web app** at printmyproxy.com. `deploy-production.yml` deploys it as soon as a `v*` tag
  is pushed.
- **The desktop app**. `desktop-release.yml` builds it on the same tag for Windows, macOS and
  Linux, and attaches the installers, their `.sig` files and `latest.json` (the signed manifest
  the in-app updater reads) to a **draft** GitHub release.

`.github/workflows/manual-release.yml` does the bump. It is run by hand from `trunk` with a
`bump` choice of `patch`, `minor` or `major`. It reads the current version from the latest `v*`
tag (which must match `package.json`), commits `chore(release): v<version>` to `trunk`, tags it,
pushes both, and opens the draft release with commit-list placeholder notes.

Hold on to these throughout:

- **Running the workflow is public.** It pushes to `trunk`, and the tag puts the web app live
  straight away. Show the user the version and notes and get a yes before you dispatch it.
- **Publishing the draft is the desktop release.** The updater reads
  `releases/latest/download/latest.json`, so once the draft is published every installed copy
  offers the update. Ask again before publishing.
- **Never bump `package.json` by hand, and never `gh release create` by hand.** The workflow does
  both. `src-tauri/tauri.conf.json` takes its version from `../package.json`, and `Cargo.toml`
  stays at `0.0.0` on purpose.
- **No pre-releases.** Windows' MSI bundler rejects versions like `2.2.0-rc1`, and the workflow
  only offers patch/minor/major. If the user wants one, say it needs workflow changes first.
  For trying installers out, point them at the `desktop-beta` pre-release: every merge into
  `trunk` rebuilds it, and the dev site's Install App dialog offers it. The workflow owns it:
  never edit it by hand or turn it into a full release.

The remote is `origin` and the default branch is `trunk`. Commit messages and PR titles follow
Conventional Commits.

`gh`'s subcommands differ between versions, so the steps below use `gh api` and `--json`/`--jq`,
which work with any version. `jq` may not be installed, so plain JSON files are read with
`node -p`. `gh api` fills in `{owner}/{repo}` itself. The API's
`releases/tags/` doesn't see drafts, so find a release by listing:

```bash
gh api 'repos/{owner}/{repo}/releases?per_page=20' --jq '.[] | select(.tag_name=="v<version>") | {id, name, draft}'
```

and use its `id` as `<release-id>` below.

## 1. Preflight

```bash
git fetch origin --tags
git tag --list 'v*' --sort=-v:refname | head -n 1          # the current version, e.g. v2.1.6
git show origin/trunk:package.json | node -p "JSON.parse(require('fs').readFileSync(0)).version"   # must match, without the v
git log --oneline <last-tag>..origin/trunk
gh run list --workflow deploy-staging.yml --limit 20 --json headBranch,headSha,status,conclusion --jq '[.[] | select(.headBranch=="trunk")][0]'
git rev-parse origin/trunk
gh api 'repos/{owner}/{repo}/releases?per_page=5' --jq '.[] | {tag_name, draft}'
```

- **Tag and `package.json` disagree:** stop. The workflow will refuse to run. Find out why
  (a hand bump, a failed run that pushed the commit but not the tag) and fix it with the user
  first.
- **Nothing since the last tag that users would see** (only CI, docs, Storybook or agent
  changes): say so, and ask whether a release is really wanted.
- **Trunk isn't green:** the staging run for trunk's head (`headSha` = `origin/trunk`) must have
  completed with `success`. Staging skips its jobs for `chore(release):` commits, so if trunk's
  head is one, nothing has changed since the last release. If the run is red or still going,
  wait.
- **There's a leftover draft:** if it's for the latest tag, this is a resumed release. Skip to
  the step it reached.
- **Desktop signing is set up.** Both checks must pass, or the desktop build fails on the tag:

  ```bash
  git show origin/trunk:src-tauri/tauri.conf.json | node -p "JSON.parse(require('fs').readFileSync(0)).plugins.updater.pubkey"   # not REPLACE_WITH_UPDATER_PUBLIC_KEY
  gh secret list --json name --jq '.[].name' | grep TAURI_SIGNING_PRIVATE_KEY
  ```

  If either fails, stop and tell the user. Generating the key pair, committing the public key and
  adding the `TAURI_SIGNING_PRIVATE_KEY` and `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` secrets has to be
  done by the repo's owner (see the README's Desktop app section). Don't start a release without
  them: the web deploy would go out, but the desktop build would fail and leave a draft with no
  installers.

## 2. Version

Pick the bump with the user if they didn't give one: `minor` for new features, `patch` for fixes
only, `major` only when they ask for it. Show the user the result before going on, e.g.
"v2.1.6 → v2.2.0 (minor)". Check that the new tag doesn't exist yet:
`git ls-remote --tags origin v<version>`.

## 3. Release notes

There is no changelog file. The notes go on the GitHub release. Write them for someone who uses
the app, not for a developer: what they can now do, and what was fixed. Leave out commit
subjects, file names, refactors, CI, Storybook and agent changes. Work out what changed from
`git log <last-tag>..origin/trunk`, the merged PRs' bodies (`gh pr view <n> --json body`) and the
README. If something only exists in the desktop app (like the MPCFill art swap) or only on the
website, say so.

Follow the last published release's shape if it has real notes
(`gh api 'repos/{owner}/{repo}/releases?per_page=20' --jq '.[] | select(.tag_name=="<last-tag>") | .body'`).
Otherwise use:

```markdown
Use it at [printmyproxy.com](https://printmyproxy.com). If you have the desktop app installed, it offers this update when it starts; otherwise, download the installer for your system below.

## New

### <A headline feature>

<What it is, in a sentence or two.>

- <How to use it, naming controls in **bold** as the app labels them.>

### Also new

- <Smaller additions.>

## Fixed

- <What was wrong, as the user saw it, and that it no longer is.>
```

Drop any section that would be empty. Write the notes to a file in the scratchpad and show them
to the user.

## 4. Run the workflow

Once the user agrees to the version and notes:

```bash
gh workflow run manual-release.yml --ref trunk -f bump=<patch|minor|major>
gh run watch $(gh run list --workflow manual-release.yml --limit 5 --json databaseId,event --jq '[.[] | select(.event=="workflow_dispatch")][0].databaseId') --exit-status
```

(Give `gh run list` a few seconds after dispatching so the run shows up, and make sure the run it
picks started just now.)

Then check what it did:

```bash
git fetch origin --tags
git log -1 --format='%h %s' v<version>     # chore(release): v<version>
git show v<version>:package.json | node -p "JSON.parse(require('fs').readFileSync(0)).version"
```

If the run failed before pushing, nothing public happened: fix the cause and run it again. If it
pushed the commit but not the tag, or the tag but no draft, tell the user what's half done before
fixing anything.

## 5. Watch the tag's builds

The tag starts two runs. Watch them in the background. The desktop build takes a while, because
macOS builds a universal binary.

```bash
gh run watch $(gh run list --workflow deploy-production.yml --limit 20 --json databaseId,headBranch,event --jq '[.[] | select(.headBranch=="v<version>" and .event=="push")][0].databaseId') --exit-status
gh run watch $(gh run list --workflow desktop-release.yml --limit 20 --json databaseId,headBranch,event --jq '[.[] | select(.headBranch=="v<version>" and .event=="push")][0].databaseId') --exit-status
```

The three desktop platforms build independently (`fail-fast: false`). If something fails:

- **A flaky step:** `gh api -X POST 'repos/{owner}/{repo}/actions/runs/<run-id>/rerun-failed-jobs'`.
- **"plugins.updater.pubkey is still the placeholder", or signing errors:** the updater key or the
  `TAURI_SIGNING_PRIVATE_KEY` secrets are missing or wrong. Only the repo's owner can fix that; tell
  the user. Once it's fixed, rerun the failed jobs.
- **A real build failure:** the fix has to land on `trunk` through a PR. A version can't be
  rebuilt from a later commit, because the tag is fixed and the web app is already live on it. So
  after the fix merges, ask the user, then delete the draft
  (`gh api -X DELETE 'repos/{owner}/{repo}/releases/<release-id>'`) and cut the next patch
  release. Don't move or delete a tag that production is already serving.
- **The production deploy failed:** the web app is still on the previous version. Rerun it if it
  was flaky; otherwise fix it on trunk and cut the next patch.

## 6. Check the draft

```bash
gh api 'repos/{owner}/{repo}/releases?per_page=20' --jq '.[] | select(.tag_name=="v<version>") | {id, tag_name, name, draft, assets: [.assets[].name]}'
```

It should be a draft for `v<version>` holding `latest.json`; Windows `_x64-setup.exe` and
`_x64_en-US.msi`; macOS `_universal.dmg` and `_universal.app.tar.gz`; Linux `.AppImage`, `.deb`
and `.rpm`; and a `.sig` beside every one except the `.dmg` (and the `.deb` and `.rpm`, which the
updater doesn't use). If an earlier release has desktop assets, compare the list with that one.
Then check the manifest:

```bash
gh api 'repos/{owner}/{repo}/releases/<release-id>' --jq '.assets[] | select(.name=="latest.json") | .id'
gh api 'repos/{owner}/{repo}/releases/assets/<asset-id>' -H 'Accept: application/octet-stream' > <scratchpad dir>/latest.json
node -p "const m = JSON.parse(require('fs').readFileSync(0)); JSON.stringify({ version: m.version, platforms: Object.keys(m.platforms) })" < <scratchpad dir>/latest.json
```

`version` must be `<version>`, and `platforms` must cover `windows-x86_64`, `darwin-aarch64`,
`darwin-x86_64` and `linux-x86_64`. A platform missing from it gets no update.

Before publishing, offer the user the chance to install one of the draft's installers: download
it the same way, by its asset id, into a directory of its own.

## 7. Notes and publish

```bash
gh api -X PATCH 'repos/{owner}/{repo}/releases/<release-id>' -F body=@<notes file> --jq .html_url
```

Show the user that URL (only the repo's maintainers can see a draft's page). Ask before
publishing, then:

```bash
gh api -X PATCH 'repos/{owner}/{repo}/releases/<release-id>' -F draft=false -f make_latest=true -f tag_name=v<version> --jq '{tag_name, draft, html_url}'
```

Always pass `tag_name`. Without it, GitHub can publish the draft under a placeholder tag,
`untagged-<hash>`, even though `v<version>` exists. Then every link in `latest.json`
(`…/download/v<version>/…`) returns 404, so every installed copy is offered the update and then
fails to download it.

Check that it went out. The first line must print `v<version>` (not `untagged-…`), the second
`200`, and the third `<version>`:

```bash
gh api repos/{owner}/{repo}/releases/latest --jq .tag_name
curl -sIL -o /dev/null -w '%{http_code}\n' https://github.com/alex-taxiera/proxy-print/releases/download/v<version>/latest.json
curl -sL https://github.com/alex-taxiera/proxy-print/releases/latest/download/latest.json | node -p "JSON.parse(require('fs').readFileSync(0)).version"
```

If the tag still comes back as `untagged-…`, fix it at once, because updates are failing:
`gh api -X PATCH 'repos/{owner}/{repo}/releases/<release-id>' -f tag_name=v<version>`. For a
minute or two after the fix, a download link can still return 404 while GitHub's cache catches
up.

Report the release's URL, and say whether the production deploy succeeded.

If a bad build went out, setting the release back to a draft
(`gh api -X PATCH 'repos/{owner}/{repo}/releases/<release-id>' -F draft=true`) takes it back:
`releases/latest` falls back to the previous release, and no more copies update to it. Copies
that already updated keep it, so the fix ships as the next patch release, not by replacing files
on this one. The web app is rolled back separately, by cutting that patch release (or with
`npx wrangler rollback --env production` if it can't wait).
