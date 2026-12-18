# AGENTS.md

Holepunch's template for Electron apps with **peer-to-peer OTA updates** (no update
server). The demo UI is trivial on purpose: the plumbing is the product and forks build
their app on top of it. This fork is **Pear2Pear** (P2P channel distribution): app code
lives in `lib/` (shared backend), `workers/main.js` (glue) and `renderer/`. Stack: Electron ^45 (macOS 13+, 64-bit only) + Forge ^8.1 (CommonJS), `pear-runtime`
(worker body in the `hello-pear-worker` package), prettier + lunte.
[README](README.md) = the human deployment manual (stage → provision → multisig);
[docs/code-tour.md](docs/code-tour.md) = how the pieces fit, for human readers.

Key fact: **the OTA updater does not run in Electron.** `electron/main.js` only
spawns a Bare sidecar (`workers/main.js`) and pipes bytes; the updater lives in the
worker.

Pear2Pear layout: `lib/channel.js` (a channel = one Hyperdrive; every peer joins its
topic as client + server, so subscribers re-seed) and `lib/feed.js` (library of
followed channels, persisted in a local Hypercore; auto-sync for subscribers), plus `lib/progress.js`
(download progress from stored blocks and the blob core's `download` events) and
`lib/readiness.js` (opt-in subscriber readiness: signed messages over a Hypercore
extension) with `lib/report-log.js` (the publisher's bounded store of received
reports). All are runtime-agnostic with no builtins, shared by the worker and the CLI
(`bin/pear2pear.js`, Bare, own storage; its flags are its own, not the Electron app's). The
worker uses the updater's corestore and swarm for channels, and does all disk I/O
(`bare-fs`). The renderer is plain ES modules with no build step: `renderer/app.js` (entry),
`renderer/lib/` (state, formatting, worker connection, toasts and dialogs),
`renderer/views/` and `renderer/dialogs/`, `renderer/styles/tokens.css` = the design
tokens, bundled OFL fonts in `renderer/fonts/`, logos in `renderer/brand/`; brand masters (logos, channel
icons, tray icons) live in `assets/brand/`.

## Commands

npm only — pnpm breaks `forge.config.js` (undeclared hoisted `pear-link`).

```sh
npm start                            # dev, updates OFF
npm start -- --updates               # dev + update download (apply can't work in dev)
npm start -- --storage <dir>         # second instance / custom storage
npm run lint                         # prettier --check . && lunte  (CI runs this and npm test)
npm run format                       # prettier --write . && lunte --fix
npm run package                      # → out/Pear2Pear-<platform>-<arch>/
npm run make                         # → installers in out/make/
npm test                             # lib/ end to end (Bare, local testnet): feed, progress, readiness, leave; then the CLI (Node drives bare)
npm run spike                        # Pear2Pear 3-peer replication check (Bare, local testnet; -- --public for real DHT)
npm run test:hypercore -- <versions>  # progress + readiness tests against other Hypercore versions (before bumping the pin)
npm run cli -- <command>             # the CLI (Bare); needs `bare` on PATH
npm run pack:cli                     # the CLI as its own npm package → out/cli/*.tgz (-- --test: install it and run test/cli.js); private, never publish without approval
npm run e2e                          # reliability: 1 GiB streaming, kill/resume, reconnect, progress accuracy, offline (Node runs Bare peers)
```

`start`/`package`/`make` all fail at the forge gate until `package.json#upgrade`
holds a real key (`pear touch`) or `UPGRADE_KEY` is set — the committed value is a
placeholder. `UPGRADE_KEY` only helps the gate and _packaged_ builds (the hook
rewrites the packaged `package.json`); in dev the running app reads the committed
file, so with the placeholder on disk `npm start` opens the window but the worker
dies on the invalid link at boot (`--no-updates` doesn't prevent this — the
updater parses the link in its constructor). A working dev run needs a
well-formed key committed.

## Contracts: editing one side breaks the other, often silently

- Six-arg spawn argv order: `getWorker()` in `electron/main.js` ↔ the worker's positional reads
- Specifier `'/workers/main.js'`: renderer ↔ IPC channel names
- Pipe strings `updating`/`updated`/`pear:applyUpdate`/`pear:updateApplied`; FramedStream on both ends
- Feed protocol `pear2pear:` + JSON (`{id, cmd, args}` → `{id, ok, result|error}`, plus
  `{event}` pushes): `renderer/lib/worker.js` (`request()`) ↔ the `commands` table in `workers/main.js`;
  the `sync` values (`published|waiting|syncing|ready|error`) ↔ `SYNC` in the renderer;
  the progress fields (`bytes: {local, total, estimated}`, `blocks: {local, total}` and
  `rate` per channel; `bytes`, `estimated`, `blocks` per file) ↔ `progressOf()`/
  `transfer()`/`availability()` in the renderer, which treats them as optional.
  Blocks are measured; partial-file bytes are estimates and must be shown as such.
  Readiness: `share` (subscribers) and `readiness` (publishers) per channel and the
  `setSharing` command ↔ `readinessPanel()`/`readinessTable()` in the renderer;
  `describe` and `leave` (`{withdrawn, freed}`) ↔ `openDescribe()`/`leaveRun()`
- Readiness wire format (`lib/readiness.js`): the Hypercore extension name
  `pear2pear/readiness`, message `v: 1` and the signed proof namespaces are shared by
  every installed version, so changing them cuts old and new peers off from each
  other. The renderer must keep "reported" and "confirmed" apart and list only
  subscribers who share
- Library records (`add`, `remove`, `purged`, `share`, `withdrawn`) in the local
  `pear2pear/library` core and report records (`report`, `withdrawn`, `cleared`) in
  `pear2pear/readiness` (`lib/report-log.js`): stored on users' disks, so new code must keep reading old
  records. `remove` is written before a channel's storage is purged and `purged` after,
  so an interrupted leave is finished at the next start
- Channel manifest `/channel.json` (`{title, icon, createdAt, description?}`): written
  by the publisher, replicated to every subscriber, read by every installed version.
  `updateManifest()` keeps fields it doesn't know, and readers must clean what they
  read (`iconKey`, `cleanDescription`, title length), since a manifest can hold
  anything
- Channel icon keys: `ICONS` in `lib/channel.js` ↔ `CHANNEL_ICONS` in
  `renderer/lib/icons.js`. The key is stored in each channel's `/channel.json`, which
  subscribers replicate, so renaming a key changes published channels (unknown keys
  fall back to `default`)
- Invitation links `pear2pear://<key>`: the scheme is `package.json#name` (also
  in `AppxManifest.xml`'s `windows.protocol`); keys copied from the app are links,
  and the join field and CLI accept both forms
- `app:*` IPC (native pickers, clipboard, `takeLink`/`openLink`): `ipcMain.handle` in `electron/main.js` ↔
  `electron/preload.js` ↔ `bridge.*` calls in the renderer
- Node builtins used under `workers/` ↔ `package.json#imports`: Bare has no `events`,
  so in-project worker code needs a `{"bare": "bare-events", "default": "events"}`
  entry (hypercore and hyperswarm ship the same map). Dev silently resolves a hoisted
  npm shim, the packaged app prunes it — the worker then dies at boot with
  `MODULE_NOT_FOUND` and the UI shows nothing but a dead backend
- `productName` ↔ `AppxManifest.xml` Identity ↔ CI artifact names ↔ storage dirs
- `AppxManifest.xml` Publisher CN ↔ Windows signing cert (stable across builds)
- `pear.json#multisig`: **any edit = different production key**
- `package.json#version` ↔ generated package metadata (AppImage/Snap/MSIX/Flatpak) ↔ release metadata (metainfo.xml <release>, Flatpak URLs + sha512)

## Boundaries

You are a tool assisting the maintainer, not a substitute for them. Exceptions to
any rule here are the human's call: when a task seems to require one, stop and
surface the conflict instead of working around it. Exceptions are expected to be
rare.

- ✅ **Always:** if your change makes a _descriptive_ statement in AGENTS.md or
  `agent_docs/` false, update the doc and flag it in your summary; if it conflicts
  with a contract or boundary, stop and ask instead — never rewrite a rule to
  legalize your own change
- ✅ **Always:** check worker changes in a packaged build (`npm run package`) —
  Bare resolves modules differently there than in dev, so `npm start` passing
  proves nothing about the worker booting for a user. Work is done when lint
  passes and, for worker changes, the packaged app boots.
- ⚠️ **Ask first:** `pear.json`, `AppxManifest.xml` identity/publisher, new deps,
  electron bumps
- 🚫 **Never:** deployment and publishing (`pear stage`,
  `pear provision`, `pear multisig`, `pear seed`, pushing `v*` tags — that
  triggers npm publish), unless the user explicitly asked for exactly that in
  this session
- 🚫 **Never:** enable asar (breaks worker spawning); add CLI flags/launch surfaces
  without declaring them to paparam in `electron/main.js` (unknown argv crashes the
  packaged app); commit secrets

## Topic docs — match your task, read the doc BEFORE editing that area

Each `agent_docs/` file holds only code-verified facts you cannot deduce from this
repo's sources (cross-package contracts, failure semantics, dependency behavior);
each opens with its own scope statement. Routing:

- Editing `electron/`, `renderer/`, `workers/`, or debugging worker spawn/IPC/startup
  → [`agent_docs/architecture.md`](agent_docs/architecture.md)
- Touching the update flow or update UI, adding P2P data, or debugging missing
  updates → [`agent_docs/updates.md`](agent_docs/updates.md)
- Touching `forge.config.js`, `build/`, `flatpak/`, rebranding, or signing
  → [`agent_docs/packaging.md`](agent_docs/packaging.md)
- Touching `.github/`, or cutting/troubleshooting a release
  → [`agent_docs/releases.md`](agent_docs/releases.md)
