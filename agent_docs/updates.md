# OTA update behavior

> Read before touching the update flow or update UI, adding P2P data to the
> worker, or when debugging how OTA updates land. Only
> non-obvious, code-verified facts — the code is the reference for everything
> else. Index: [AGENTS.md](../AGENTS.md).

Flow: stage a new build (as described in README) → the worker's swarm replicates the drive → the
updater mirrors the bundle → pipe strings flip the renderer UI → apply → relaunch.

Timing:

- Immediate check at every launch; after a drive append, a check on a randomized
  delay (drawn once per process, ≤1 h by default; appends within 60 s of boot check
  immediately; each new append reschedules the pending check).
- Only strictly-newer semver wins. **No downgrade path** — a rollback must be
  re-staged under a _higher_ version.

Apply:

- Pear OTA is offered for packaged macOS `.app` (outside the Mac App Store),
  Windows MSIX and Linux AppImage. `electron/updates.js` disables it for Mac App
  Store, Windows `.exe`, Snap, Flatpak and unpackaged runs. Snap and Flatpak update
  through their stores; their read-only mounts cannot be swapped by the updater.
- The updater has a one-shot apply latch: a second `applyUpdate()` returns at once
  without applying. The worker therefore keeps the first attempt's promise and
  answers every later `pear:applyUpdate` with that outcome, so a retry never
  relaunches into the old version. It catches failures and sends
  `pear:updateFailed`. Main (`electron/apply-update.js`) rejects the renderer
  promise on that reply, when the pipe closes, or after `APPLY_TIMEOUT` (5 min,
  sized for an MSIX install) if a live worker never answers.
- Development runs do not apply or download OTA updates (`shouldUpdate()` requires
  `app.isPackaged`), including when `--updates` is passed.

Seeding / replication:

- Apps join the drive client-only and never seed — run dedicated `pear seed`ers.
- In the upstream template `store.replicate` is registered **only when updates are
  enabled**, so app data would not replicate under the dev default `--no-updates`.
  Pear2Pear has hoisted `swarm.on('connection', (c) => store.replicate(c))` out of
  the updates-gated block and joins each channel topic separately — only the
  updater-drive join stays gated behind `updates`. Keep it that way.

Surface the template doesn't use (see the `pear-runtime` / `pear-runtime-updater`
READMEs): updater opts `delay` (rollout cap; `0` = instant, good for tests),
`storage`, `bootstrap` (local DHT), `bundled`; events `error` (attach a listener or
a crash), `update-scheduled`, `updating-progress`, `updating-delta`;
`updater.next` = staged path for custom install logic. `PearRuntime` without
`store`/`swarm` creates its own (pass both or neither).
