# Pear2Pear

**Sharing is pearing 🍐**

Publish files to a channel and share its link. People who join download verified
copies and help pass them on while online. If you go offline, another reachable
peer can keep the files available. 🍐

Use it for class lessons, workshop materials, research datasets, or any files a
group needs to keep sharing.

> **Not publicly released yet.** The production Pear link has no signed release.
> A separate staging link was used for a demo. [Run from source](docs/install.md#build-from-source) or see
> [platform status](docs/testing.md#platform-evidence).

## ✨ What you can do

- **Publish:** Create a channel, add files, and share its invite link.
- **Join:** Open a link to download files. Keep the app open to share your copy.
- **Keep going:** Downloads resume after interruptions; large files show progress,
  speed, and estimated time left.
- **Check readiness:** Subscribers can opt in to sharing their status with the
  publisher. Reported and confirmed availability are shown separately.

**Before sharing:** Anyone with a channel key can download and re-share its files.
Pear2Pear verifies data but does not encrypt channel files or local storage at the
application layer. See [access and privacy](docs/security.md).

## 🚀 Run it

Requires [Node.js](https://nodejs.org) 22.13+, npm, and git. On macOS:

```sh
git clone https://github.com/restorenode/pear2pear
cd pear2pear
npm run install:mac
npm start
```

On Windows/Linux, use `npm run install:all` instead. The
[desktop guide](docs/install.md#getting-started) covers creating and joining
channels. For the CLI or P2P tests, install Bare with `npm install --global bare`.

```sh
npm start -- --storage <dir> # separate library
npm run cli -- --help        # Bare CLI
```

Development runs do not apply Pear updates. For test packages, override the
production update link with `UPGRADE_KEY=<pear touch link>`.

## 🧩 How it works

Each channel is a **Hyperdrive**. **Hyperswarm** finds peers, and **Corestore**
stores their copies. Subscribers can serve files to other subscribers. There is
no central app file server, but discovery needs the DHT and at least one reachable
peer with the files.

**Bare** handles networking, storage, and updates behind the Electron interface.
The same backend powers the [CLI](docs/cli.md); file bytes never pass through the
renderer. See the [code tour](docs/code-tour.md) for the full path.

Supported packaged apps also receive [Pear updates](docs/install.md#updates)
through peers.

## 🧪 Check it

```sh
npm run lint    # format and lint
npm test        # backend, CLI, readiness, updates
npm run spike   # three-peer re-seeding
npm run e2e     # 1 GiB, resume, integrity
npm run package # local desktop app
```

P2P tests use a local DHT. See [testing and platform evidence](docs/testing.md)
for cross-device checks and verified targets.

## Pear deployment manual

The production link is
`pear://hpaqq6r6rdbrn13bkqm51o3jyygyt3kmosyzy63j3i86ad3wkppo` (2-of-3
multisig). It cannot install the app until a release is committed. Maintainers
can follow the [release checklist](docs/releasing.md#release-checklist)
and [Pear's deployment guide](https://docs.pears.com/pear/how-to/operate-an-app/manual-deployment/deployment/).

<details>
<summary>🚢 Show the release steps</summary>

1. **Set the identity.** Confirm license and signing details. `pear.json` defines
   the multisig key; changing it changes the production link. Set
   `package.json#upgrade` to the intended link.
2. **Version and verify.** Bump `package.json#version` and Flatpak metadata. Run
   lint, tests, the 1 GiB e2e check, a packaged worker boot, and cross-device
   tests. Verify signed installers on clean systems. Do not create a version tag.
3. **Build installers.** Run `npm run make` or the manual
   `.github/workflows/build-release.yml` workflow. Neither stages a Pear release
   or publishes to npm. `npm run make` rewrites the source MSIX version.
4. **Stage.** Run `pear build` with the packaged app and `package.json`, keeping
   the deployment directory outside this repo. The desktop app is
   `Pear2Pear.app`; package the CLI separately. The root deployment
   `package.json` must have no `bin` entry unless the matching executable is
   present under `by-arch/<platform>/app/`. Inspect
   `pear stage --dry-run <stage-link> <deployment-dir>`, then stage, seed, and
   test installation and OTA on another machine.
5. **Provision and sign.** Dry-run `pear provision`, then provision the versioned
   stage output. Run multisig request → sign → verify → commit with the approved
   quorum. Do not interrupt commit. Seed the production link and test a fresh
   install.

</details>

Updates need a reachable seeder and only move to newer versions. A rollback
needs a higher version number. No version tag automatically publishes to npm.

## 📚 Guides

- **Use:** [Desktop](docs/install.md) · [CLI](docs/cli.md) · [Privacy](docs/security.md)
- **Build:** [Code tour](docs/code-tour.md) · [Testing](docs/testing.md) · [Releasing](docs/releasing.md)
- **Project:** [Audit status](docs/audit.md) · [Maintainer notes](AGENTS.md)

## License

Pear2Pear's own code is [Apache-2.0](LICENSE). It began from Holepunch's
[hello-pear-electron](https://github.com/holepunchto/hello-pear-electron)
template, which has no published license. [NOTICE](NOTICE) credits the template;
[release notes](docs/releasing.md#license) track its unresolved terms.
