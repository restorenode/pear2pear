# Release audit — 2026-12-18

Scope: implementation, architecture, reliability and security of Pear2Pear at
`0240ac5`, checked against the original brief. Method: read every source file
outside `node_modules`, ran `npm audit` / `npm outdated`, inspected the packaged
macOS app, and probed suspected issues with the CLI. Findings marked **confirmed**
were reproduced; the others are read from the code.

## Status

Fixed on 2026-12-18 (each with a test that fails without the fix, except S1, checked
by driving the real main process): B1 `4c93a25`, B2 `513f2ca` (plus `7d1ed86`, a
crash the first B2 fix introduced, caught by the packaged-worker check), S1 and the
`startWorker` part of S3 `f6be210`, S2 `3301057`, R1 `6fc2ac4`, the CLI save name
from R5 `f6be210`.

Then, also on 2026-12-18:

- **S2, across identities** `e26657d`: at most 1000 reporters per channel, and the
  log is compacted once more than half of it is outdated (`lib/report-log.js`
  since `ddf563d`). The test uses many distinct signed identities.
- **X1** `884acdd`: Electron 45 and Forge 8.1. Checked with `npm test`, e2e, the
  packaged worker (17/17), a packaged launch, and UI renders that match Electron 42
  pixel for pixel. This drops macOS 11–12, 32-bit Windows and 32-bit ARM Linux.
- **R3** `99a95c7`: the package holds only `electron/`, `renderer/`, `workers/`,
  `lib/`, `node_modules/`, `package.json` and `build/icon.png`.
- **R2** `aa2707c`: `pear2pear://<key>` opens the Join dialog with the key filled
  in (it never joins on its own). Tested in the packaged macOS app for all four
  ways a link arrives. MSIX declares the protocol; on AppImage the link starts the
  app without the key.
- **R4, short of publishing** `498124c`: `npm run pack:cli` builds a separate CLI
  package and CI installs and tests it. It stays private until the license and
  publishing are approved.
- **Documentation**: the code is split into modules and has a code tour
  (`7935e9c`, `521ec21`). New guides: `docs/install.md`, `docs/cli.md` and
  `docs/releasing.md`. The README links them all, and its second half is now
  presented as the template's deployment manual.

Open: X2 (license) and X3 (production identity), both your decisions. Also open:
`publish.yml`, which would publish the app's source to npm on any `v*` tag (see
`docs/releasing.md`); Electron fuses (S3); 18 dev-dependency advisories in build
tooling (S4, none in the app); the update-scheduled notice (R5); and the manual
cross-device tests below.

## Requirements coverage

| Brief item (priority)           | State      | Evidence                                                   | Open                                                                          |
| ------------------------------- | ---------- | ---------------------------------------------------------- | ----------------------------------------------------------------------------- |
| OTA updates (Critical)          | Works      | macOS 1.0.0 → 1.0.1 over a throwaway link                  | Production multisig key, Windows/Linux, failed-update hang (B1)               |
| Replication, re-seeding (Crit.) | Works      | `npm run e2e` (6 checks, 256 MiB), CLI over the public DHT | Runs across real networks and devices                                         |
| Channels and publishing (Crit.) | Works      | `npm test`, e2e                                            | Same-name files replace each other silently (B2)                              |
| Packaging (Critical)            | macOS only | `npm run package`, packaged worker 17/17                   | Windows/Linux builds, dev files shipped (R3), Electron EOL (X1), license (X2) |
| Docs and demo (Critical)        | Partial    | README intro, `docs/testing.md`, `AGENTS.md`               | README second half is the template's manual; no demo or launch content        |
| UI (High)                       | Done       | Design-system renders, light/dark                          | —                                                                             |
| Offline library (High)          | Done       | e2e check 5                                                | —                                                                             |
| Readiness dashboard (High)      | Done       | `test/readiness.js` (30), CLI test                         | Not yet run between two packaged apps; log growth (S2)                        |
| CLI (Bonus)                     | Done       | `test/cli.js` (18), public-DHT join                        | Only runs from the repo (R4)                                                  |

## Release blockers — need your decision

**X1. Electron 42 is out of support.** Electron supports the three latest majors;
45 shipped 2026-10-21, so 42 gets no more security fixes. Bumping to 45 is an
"ask first" change (`AGENTS.md`) and needs a full re-test (packaged worker, e2e, UI).

**X2. No license.** `package.json#license` is empty and there is no `LICENSE`
file (the upstream template has none either), while the Snap metadata says
Apache-2.0 and the Flatpak metainfo says MIT. Pick one and make all three agree.

**X3. Production identity is still placeholder.** `pear.json#multisig` has
`<PUBKEY_HERE>` keys; `package.json#upgrade` is a development link from the spike;
`forge.config.js` sets `ElectronTeamID: '1A2B3C4D5E'` (template value, used by
macOS signing); the Flatpak screenshot is the template's. Editing `pear.json`
changes the production key, so it is yours to do.

## Bugs — fix before release

**B1. A failed update leaves the app stuck on "Applying…" (confirmed in code).**
The worker reports failure as `pear:updateFailed <message>`, but the
`pear:applyUpdate` handler in `electron/main.js` only resolves on
`pear:updateApplied`, so the renderer's `await` never returns and its error toast
never shows. Inherited from the template. Fix: reject on `pear:updateFailed` and
when the worker exits.

**B2. Publishing two files with the same name keeps only the last one
(confirmed).** Publishing `x/notes.md` and `y/notes.md` reported both as added; the
channel then held one `notes.md` with the second file's content. Replacing a file
on purpose is a valid way to update it, so: refuse duplicate names within one
batch, and say "Replaced notes.md" (app toast and CLI) when a name already exists.

## Security

**S1. The window can be navigated away from the app.** There is no `will-navigate`
or `setWindowOpenHandler` guard and the renderer doesn't handle drops, so dropping
a file on the window opens it in place. The preload runs on any page in that
window, so a dropped HTML file would get `window.bridge`, which reaches every
worker command (`saveFile` writes to any path, `leave` deletes channels). It needs
the user to drop a malicious HTML file, but the fix is a few lines: deny
navigation and new windows in `electron/main.js`, ignore drops in the renderer.

**S2. A peer can grow the publisher's readiness log without limit.** Anyone who
has the channel key can connect, make up to 1000 signing keys, and send a
different report in every message; each change is appended to the publisher's
local `pear2pear/readiness` core, with no rate limit and no compaction. Fix:
persist at most one record per reporter every few seconds and drop messages above
a per-peer rate. Honest use stays small (a record per state change).

**S3. Low, template-level.** `pear:startWorker` lets the renderer start any file
under the app folder (could allow only `/workers/main.js`). Electron fuses are not
set (`RunAsNode` stays on); setting them needs `@electron/fuses`, a new dev
dependency. The content security policy is strict (`script-src 'self'`, no inline
scripts); untrusted text (titles, descriptions, names, file names) is rendered
only as text nodes, and channel icons come from a fixed list.

**S4. Dependencies.** Production dependencies: 0 known vulnerabilities. Dev
dependencies: 18 (1 critical, 5 high), all in build tooling (`cross-spawn`, `tar`,
`image-size`, …); updating Forge to 8.1.2 (in range) should clear some. None ship
in the app.

What holds up: the renderer is sandboxed with context isolation; readiness
reports are signed per channel and bound to the connection, forged and replayed
messages are rejected (tested), only the verified publisher receives them, and
sharing is off by default; leaving finishes after a crash; manifests from peers
are cleaned before use.

## Reliability and distribution

**R1. CI runs lint only.** `integrate.yml` doesn't run `npm test` (needs `bare`:
`npm i -g bare`). The CLI and backend tests would catch regressions on every push.

**R2. `pear2pear://` links do nothing.** The app registers the protocol, but
`handleDeepLink` only logs. Either open the Join flow with the key (small
feature, your call) or stop registering the protocol until it does.

**R3. The package ships development files.** Next to the app code it carries
`test/`, `spike/`, `docs/`, `agent_docs/`, `assets/` (brand masters, 500 KB),
`build/` (installer assets, 1.5 MB), `flatpak/`, `bin/`, `forge.config.js`,
`AGENTS.md`, `CHANGELOG.md` and `pear.json`. Dev dependencies are correctly
pruned. Needs a `packagerConfig.ignore` list, then a packaged boot check (the app
needs `renderer/`, `electron/`, `workers/`, `lib/`, `build/icon.png` on Linux, and
`package.json`).

**R4. The CLI only runs from a checkout.** `npm i -g github:restorenode/pear2pear`
would pull Electron and the build tools; a slim package (`@restorenode/pear2pear`,
since `pear2pear` is taken on npm) means publishing, which is your call.

**R5. Minor.** The updater's "update scheduled" delay (up to an hour) is forwarded
by the worker but not shown, so a staged update looks like nothing is happening.
The library and readiness logs are append-only and never compacted (small in
practice). The CLI's default save name should use the base name only, in case a
non-Pear2Pear writer put folders under `/files/`.

## Documentation

- `AGENTS.md` says Electron ^40 / Forge ^7.11; `package.json` has ^42 / ^8.0.1.
- `README.md` from "hello-pear-electron" onward is the template's manual (OS
  support, storage paths, store submissions); keep what applies, rewrite for
  Pear2Pear, drop the rest.
- No install guide for end users and no documented production release (to be
  written in the release step).

## Needs manual cross-device testing

- Readiness between two packaged apps (doable on one Mac with `--storage`).
- Replication across different networks (home, mobile hotspot, office/NAT).
- OTA on Windows (MSIX) and Linux (AppImage); Snap/Flatpak should not update.
- Installers on clean machines: Gatekeeper/notarization, SmartScreen, AppImage.
- Large libraries over hours: sleep/wake, network changes, disk full.
