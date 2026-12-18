# Releasing Pear2Pear

How a Pear2Pear release goes out, and what has to be decided before the first one.
The project-specific stage → provision → multisig sequence is in the
[README](../README.md#pear-deployment-manual); this page tracks release readiness.

> **Pending the maintainer's approval:** production deployment, the license and
> publishing the CLI to npm. Nothing on this page has been run against production.
> Over-the-air updates have only been tested on a throwaway link
> ([testing.md](testing.md#ota-update-test)).

## Decisions still open

| Decision           | Where it lands                                                                       | Now                                       |
| ------------------ | ------------------------------------------------------------------------------------ | ----------------------------------------- |
| License            | `LICENSE`, `package.json#license`, the CLI package (`scripts/pack-cli.js`)           | none (`""`; the CLI package `UNLICENSED`) |
| Production signers | `pear.json#multisig.publicKeys` (three keys, quorum 2)                               | `<PUBKEY_HERE>` placeholders              |
| Apple signing      | `release` environment secrets; `ElectronTeamID` (Info.plist) in `forge.config.js`    | template value `1A2B3C4D5E`               |
| Windows signing    | `Publisher` in `build/AppxManifest.xml` must equal the certificate's subject         | `CN=My Publisher`                         |
| Flatpak hosting    | `url` and `sha512` per architecture in `flatpak/io.github.restorenode.Pear2Pear.yml` | `localhost` placeholders                  |
| CLI on npm         | name `@restorenode/pear2pear`, `private: true` in `scripts/pack-cli.js`              | packed and tested, not published          |

`pear.json` is the production identity: **any edit to it is a different production
key**, so fill it in once, with the final signers.

## The links

- `package.json#upgrade` is the link the app checks for updates. The committed link
  is the development release line (created with `pear touch`). Packaged builds can
  point elsewhere with `UPGRADE_KEY`, without editing the file.
- Production is the multisig link derived from `pear.json`. Once that exists,
  `package.json#upgrade` moves to it (step 7c in the README's diagram), and every
  later release needs a quorum of signers.

## A release, step by step

1. **Version.** Raise `version` in `package.json`, add a `<release>` to
   `flatpak/io.github.restorenode.Pear2Pear.metainfo.xml`, and update the Flatpak
   URLs and `sha512` values once the assets are hosted.
2. **Check.** `npm run lint`, `npm test`, `npm run e2e`, then `npm run package` and
   a packaged launch (the worker loads modules differently when packaged). Then the
   manual checks in [testing.md](testing.md) on real devices.
3. **Build distributables.** Run the **Build Release** workflow on GitHub. It signs
   with the `release` environment's secrets (see
   [build-release.yml](../.github/workflows/build-release.yml) and the
   [Pear build guide](https://docs.pears.com/pear/how-to/operate-an-app/build-and-package/build-desktop-distributables/)).
   It builds installers only; staging is manual.
4. **Stage.** `pear build` the deployment folder, then `pear stage` it to the
   release line and `pear seed` it. Keep the deployment folder **outside** this
   repository, so the next package doesn't include it.
5. **Try the update** from the previous version to the new one, as in the OTA test.
6. **Provision and sign** for production: `pear provision`, then
   `pear multisig` request → sign (quorum of signers) → verify → commit. The README
   and the [Pear deployment docs](https://docs.pears.com/pear/how-to/operate-an-app/manual-deployment/deployment/)
   give the commands.
7. **Keep it seeded.** Updates spread peer to peer, but at least one seeder must be
   reachable when a release goes out. Seeders behind a strict firewall report
   `firewalled: true` and may not be reachable.

The inherited npm publish workflow has been removed. Version tags are still a
deliberate release action, not a step in a local test; edit the version without
creating a tag until the release is approved. Neither the desktop app nor the CLI
is currently published to npm.

## Release checklist

- [x] Bare backend and CLI tests, local three-peer replication and 1 GiB crash,
      resume, integrity and re-seeding checks pass on macOS arm64.
- [x] Pear OTA is offered only for packaged macOS `.app` outside MAS, Windows MSIX
      and Linux AppImage; eligibility has automated tests.
- [x] Inherited version-tag-triggered npm publishing is removed.
- [ ] Choose and apply a license consistently across package and store metadata.
- [ ] Finalize `pear.json` multisig signers and quorum, macOS signing identity,
      Windows publisher certificate and Flatpak artifact hosting.
- [ ] Produce signed installers and test packaged boot and P2P on clean target
      operating systems. The [platform evidence table](testing.md#platform-evidence)
      records what has and has not been tested.
- [ ] Complete the manual three-device, two-network test and record results.
- [ ] With approval, test installation from a staged `pear://` link and a Pear OTA
      update on a second machine; then provision, verify and commit production with
      the approved signers. Keep a reachable seeder online.
- [ ] For the Tether take-home submission, provide the 5–7 post launch thread,
      2–3 minute walkthrough video and plain-language P2P post alongside the app.

## The command-line package

```sh
npm run pack:cli -- --test   # packs out/cli/*.tgz, installs it into a temporary prefix, tests it
```

To publish it, once approved: set the license and remove `private: true` in
`scripts/pack-cli.js`, pack again, and run `npm publish --access public` on the
tarball. Users then install it with `npm install --global bare <package name>`
([cli.md](cli.md)).
