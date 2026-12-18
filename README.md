# Pear2Pear

**Sharing is pearing 🍐**

Publish once. Let your community carry it forward. Pear2Pear distributes files to
communities, classrooms and teams through channels. A publisher adds files;
subscribers download them automatically and serve their copies to later peers,
even when the publisher is offline. There is no central application file server.
Peers still need DHT discovery and at least one reachable holder of the files.

A channel has a title, icon, optional description and a shareable key. The publisher
can replace files and edit the description. Subscribers can opt in to sharing their
readiness with the publisher; reported and independently confirmed availability
are shown separately. [Channel access and privacy](docs/security.md) explains what
the key does and what Pear2Pear does not encrypt.

> **Release status:** No release has been staged or signed yet. The production link
> is `pear://hpaqq6r6rdbrn13bkqm51o3jyygyt3kmosyzy63j3i86ad3wkppo` (2-of-3 multisig); it installs nothing until the
> first release is committed to it. See the
> [release checklist](docs/releasing.md#release-checklist) and
> [verified platform status](docs/testing.md#platform-evidence).

## Run from source

Use npm and Node.js 22.13 or later. Run `npm run install:mac` on macOS or
`npm run install:all` on Windows/Linux to install and prepare native dependencies.
The Bare CLI and automated P2P tests also need `bare` on `PATH`
(`npm install --global bare`).

```sh
npm run install:mac                 # macOS; use install:all on Windows/Linux
npm start                           # desktop development; Pear OTA is off
npm start -- --storage <dir>        # another storage location
npm run cli -- --help              # Bare CLI
```

The committed `package.json#upgrade` is the production link, so a packaged build
follows production releases. For a test build, set `UPGRADE_KEY` to a link from
`pear touch`; it does not rewrite the source package used by `npm start`. Pear OTA is available only in supported
packaged installations. See [updates](docs/install.md#updates).

## How it works

Electron creates the window and native file dialogs. Its sandboxed renderer sends
requests through a narrow bridge to a Bare worker. The worker owns the Corestore,
Hyperswarm, channels and updater; file data streams directly between disk and the
worker, not through the renderer. Each channel is a Hyperdrive. All peers join its
discovery topic as clients and servers, so subscribers can re-seed. The backend in
`lib/` is also used by the [Bare CLI](docs/cli.md), which keeps separate storage
and can run as an always-on seeder. Read the [code tour](docs/code-tour.md) for the
publish-to-peer path.

The app uses `pear-runtime` and its `pear-runtime-updater` dependency for P2P OTA.
The Electron process brokers the update messages; the updater runs in Bare.

## Check the app

```sh
npm run lint       # formatting and lunte
npm test           # backend, security/readiness, CLI and OTA availability checks
npm run spike      # three peers; subscriber B downloads from A after publisher exits
npm run e2e        # 1 GiB streaming, crash/resume, offline hashes and re-seeding
npm run package    # local packaged app in out/Pear2Pear-<platform>-<arch>/
```

The P2P tests use a local DHT test network. They do not establish reachability
between devices on different networks. See [testing](docs/testing.md) for recorded
results, platform coverage and the cross-device procedure.

## Pear deployment manual

These are release instructions, **not a record of a production release**. A build
must be assembled and staged before `pear install pear://<link>` can install it
from peers. Perform deployment only with the maintainer's approval. Use the
[Pear deployment reference](https://docs.pears.com/pear/how-to/operate-an-app/manual-deployment/deployment/)
for the exact commands and flags for your installed Pear CLI.

1. **Choose the release identity.** Confirm the license and vendor signing details.
   `pear.json` holds the three signers' public keys and a quorum of 2; any change
   gives a different production link.
   Generate signing keys and obtain the production link using Pear's
   [multisig setup guide](https://docs.pears.com/pear/how-to/operate-an-app/multisig/set-up-multisig/).
   Set `package.json#upgrade` to the intended release line before building.
2. **Version and verify.** Increase `package.json#version` without creating a
   version tag; keep Flatpak metadata and artifact URLs in step. Run lint, tests,
   the 1 GiB e2e check, a packaged worker boot, and the manual cross-device tests.
   Verify signed installers on clean target systems. The
   [release checklist](docs/releasing.md#release-checklist) tracks the remaining
   decisions and evidence.
3. **Make distributables.** Run `npm run make` per target or manually dispatch
   `.github/workflows/build-release.yml` with the approved signing secrets.
   The workflow makes installers; it does not stage, publish to npm or create a
   production Pear release. Do not run `npm run make` merely to check the version:
   its `preMake` hook rewrites the MSIX manifest version in the source tree.
4. **Build and stage.** On a release machine, run `pear build` with the packaged
   artifacts and `package.json`, placing the deployment directory **outside** the
   repository. Check that its root `package.json` has no `bin` field unless the
   deployment also contains the corresponding executable under each
   `by-arch/<platform>/app/` directory. The Pear2Pear CLI is packaged separately
   with `npm run pack:cli`; the desktop deployment contains `Pear2Pear.app`.
   Inspect `pear stage --dry-run <stage-link> <deployment-dir>` before
   `pear stage <stage-link> <deployment-dir>`. Keep a reachable `pear seed` process
   serving the staged link and test `pear install <stage-link>` plus an OTA update
   on another machine.
5. **Provision and sign.** Provision the versioned stage output onto the approved
   provision link, dry-running and inspecting the diff first. For production,
   prepare a multisig request from the versioned provision link, collect the
   agreed quorum of signatures, verify them, then commit. Follow Pear's
   [signing procedure](https://docs.pears.com/pear/how-to/operate-an-app/multisig/sign-with-multisig/)
   and do not interrupt a running commit. Confirm the production link is seeded
   and that a fresh `pear install <production-link>` works.

Stage and provision drives are locally writable; the production multisig link
requires the configured quorum. Updates only move to strictly newer versions, so a
rollback must be staged under a higher version. At least one seeder must stay
reachable for new installs and updates. The inherited automatic npm publishing
workflow has been removed; no version tag publishes this repository to npm.

## Guides

- [Install and use the desktop app](docs/install.md)
- [Use the Bare CLI](docs/cli.md)
- [Code tour](docs/code-tour.md)
- [Channel access and privacy](docs/security.md)
- [Testing and platform evidence](docs/testing.md)
- [Release checklist and operator notes](docs/releasing.md)
- [Current audit status](docs/audit.md)
- [Maintainer contracts](AGENTS.md)

## License

Pear2Pear's own code is licensed under the [Apache License 2.0](LICENSE). Pear2Pear
started from Holepunch's [hello-pear-electron](https://github.com/holepunchto/hello-pear-electron)
template, which is published without a license. Pear2Pear does not relicense the
template's code; [NOTICE](NOTICE) lists the files that came from it and credits
Holepunch, and [releasing.md](docs/releasing.md#license) tracks the open question.
