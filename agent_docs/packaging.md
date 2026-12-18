# Packaging gotchas (`forge.config.js`, `build/`, `flatpak/`)

> Read before touching `forge.config.js`, `build/`, or `flatpak/`, or when
> rebranding or changing signing. Only non-obvious, code-verified facts — the
> code is the reference for everything else. Index: [AGENTS.md](../AGENTS.md).

- **asar must stay off**: workers are spawned by an external Bare binary from real
  file paths; asar breaks every spawn.
- `packagerConfig.ignore` is an **allowlist** (`RUNTIME` in `forge.config.js`): only
  `package.json`, `electron/`, `renderer/`, `workers/`, `lib/`, `node_modules/` and
  `build/icon.png` are bundled. A new runtime file or folder outside these (a
  worker dependency in a new top-level folder, an asset read via `__dirname`) must
  be added there, or the packaged app fails while `npm start` works. Check with
  `npm run package` and the packaged boot.
- The `readPackageJson` hook validates the upgrade link and runs for `start` too.
  The committed link is the production multisig link; `UPGRADE_KEY` overrides it
  at package time (use one for test builds), not in a development run.
- `preMake` rewrites the `AppxManifest.xml` Version **in place** (dirties git;
  handles plain `x.y.z` only — prereleases produce an invalid MSIX version).
- `AppxManifest.xml`: Publisher CN must equal the signing cert's CN and stay stable
  across builds or Windows rejects OTA updates. Rebrand fields appear in several
  places; only Version is auto-synced.
- macOS signing activates only when `MAC_CODESIGN_IDENTITY` is set
  (+ `KEYCHAIN_PROFILE` for notarization). The `APPLE_*` vars in the README are
  consumed by the CI action, **not** by `forge.config.js`.
- The snap maker force-sets `base: core24`, strict confinement, name/version and
  the app command (`Pear2Pear --no-sandbox`) **after** merging config — overriding
  those in the `snapcraft` block is silently ignored.
- The flatpak maker emits a **tarball** consumed by `flatpak/*.yml`, whose
  URLs/sha512 are localhost placeholders; version syncs by hand in three places.
- deb/rpm/zip makers are installed but unconfigured. The prebuild plugins rename
  (not merge) darwin prebuilds and prune non-target platforms.
- `allowScripts` is a convention for allow-scripts tooling — nothing enforces it
  locally.
