# Audit status — 2026-12-18

This is the current status of the Tether Technical Content Creator take-home
submission. The earlier pre-release audit remains in Git history. The assessment
asks for a real-world Pear app installable from a `pear://` link, using Holepunch
building blocks, Pear OTA and a Bare backend. It also asks for a 5–7 post launch
thread, a 2–3 minute walkthrough video and a plain-language P2P post. A backend
shared across app releases and the CLI is a bonus.

## Verified in this checkout

- A channel is a Hyperdrive; Hyperswarm discovers peers and every subscriber
  re-seeds. The app runs its network and file backend in a Bare worker; the Bare
  CLI uses the same `lib/` backend with separate storage.
- `npm test` passes backend, progress, readiness, leave, CLI and OTA eligibility
  checks. Regression cases cover synchronized empty channels, unknown metadata,
  CLI `join`/`sync` completion and offline restart.
- `npm run spike` shows a second subscriber downloading from the first after the
  publisher exits. `npm run e2e` passes 1 GiB streaming, kill/resume,
  reconnection, offline SHA-256 and re-seeding on a local DHT testnet.
- `npm run package` produced a macOS arm64 app after the OTA eligibility change.
  The package includes `electron/updates.js`; no worker code changed in that
  change. `npm run lint` passes with three existing non-failing `require-await`
  warnings in `forge.config.js`.
- The inherited `v*` tag-triggered npm publish workflow has been removed. No npm
  package or production Pear release was published during this remediation.

## Not yet demonstrated

- A fresh `pear install pear://<link>` from a staged or production release and a
  signed production OTA update. A one-Mac throwaway-link OTA test is recorded in
  [testing.md](testing.md), not a public release.
- Clean-machine Windows, Linux and macOS x64 installation; cross-device,
  cross-network peer reachability. See the
  [platform evidence table](testing.md#platform-evidence).
- The launch thread, walkthrough video and P2P explainer post required by the
  assessment. They are not present in this repository.

## Remaining decisions and risks

- License: Pear2Pear's own code is Apache-2.0 (`LICENSE`, `NOTICE`, package and
  store metadata). The hello-pear-electron template has no declared license; its
  terms are unresolved until Holepunch answers.
- `pear.json` has three signers and a quorum of 2, and `package.json#upgrade` is the
  production link, but all three keys are on one device. The Apple signing identity,
  Windows certificate and Flatpak hosting are still placeholders.
- Pear OTA is now offered only where this app can apply it: packaged macOS outside
  MAS, Windows MSIX and Linux AppImage. Snap, Flatpak and MAS rely on stores.
  Availability is unit-tested; target-platform installation and update behavior
  still needs manual validation.
- Resolved: `pear:applyUpdate` now also rejects when a live worker doesn't answer
  within 5 minutes, and a repeated apply reports the first attempt's outcome
  instead of relaunching without the update. `test/updates.js` covers the timeout.

The [release checklist](releasing.md#release-checklist) lists the concrete gates.
[Channel access and privacy](security.md) describes what a channel key reveals,
what is signed, and what is not encrypted.
