# Releasing Pear2Pear

How a Pear2Pear release goes out, and what has to be decided before the first one.
The project-specific stage → provision → multisig sequence is in the
[README](../README.md#pear-deployment-manual); this page tracks release readiness.

> **Pending the maintainer's approval:** production deployment and publishing the
> CLI to npm. Nothing on this page has been run against production.
> Over-the-air updates have only been tested on a throwaway link
> ([testing.md](testing.md#ota-update-test)).

## Decisions still open

| Decision           | Where it lands                                                                       | Now                                                                             |
| ------------------ | ------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------- |
| License            | `LICENSE`, `NOTICE`, `package.json#license`, the CLI package (`scripts/pack-cli.js`) | Apache-2.0 for Pear2Pear's code; template terms unclarified ([below](#license)) |
| Production signers | `pear.json#multisig.publicKeys` (three keys, quorum 2)                               | Set; all three keys on one device ([below](#signing-keys))                      |
| Apple signing      | `release` environment secrets; `ElectronTeamID` (Info.plist) in `forge.config.js`    | template value `1A2B3C4D5E`                                                     |
| Windows signing    | `Publisher` in `build/AppxManifest.xml` must equal the certificate's subject         | `CN=My Publisher`                                                               |
| Flatpak hosting    | `url` and `sha512` per architecture in `flatpak/io.github.restorenode.Pear2Pear.yml` | `localhost` placeholders                                                        |
| CLI on npm         | name `@restorenode/pear2pear`, `private: true` in `scripts/pack-cli.js`              | packed and tested, not published                                                |

`pear.json` is the production identity: **any edit to it is a different production
key**, so fill it in once, with the final signers.

## The links

- Production is the multisig link derived from `pear.json` (`pear multisig link`):
  `pear://hpaqq6r6rdbrn13bkqm51o3jyygyt3kmosyzy63j3i86ad3wkppo`. It holds nothing until the first release is
  committed to it, and every release needs signatures from two of the three keys.
- `package.json#upgrade` is the link the app checks for updates, and it is set to the
  production link, so every packaged build follows production. Test builds point
  elsewhere with `UPGRADE_KEY=<a pear touch link>`, without editing the file.
- Stage and provision links come from `pear touch`. They are writable by whoever
  holds them and are used to check a build before it is signed.

## Signing keys

`pear.json` lists three public keys (`pear2pear-signer1` to `-signer3`) with a
quorum of 2. **All three private keys are on one device**, with offline backups.

- Losing that device does not lose the release line, as long as the backups
  survive: two restored keys can still sign.
- The quorum does **not** protect against that device being compromised. Anyone
  who controls it holds all three keys and can sign and push an update to every
  installed copy. In practice this is single-person, single-device control, and
  the multisig adds no independent check.
- For production, move each private key to a separate device or person. Moving a
  private key file keeps its public key, so the production link stays the same.
  Replacing a key, or changing the quorum or namespace, gives a new link.

## License

Pear2Pear's own contributions are licensed under Apache-2.0 (`LICENSE`). `NOTICE`
credits Holepunch and lists the files that began in the
[hello-pear-electron](https://github.com/holepunchto/hello-pear-electron) template.
That template is published without a license (no LICENSE file, empty
`package.json#license`), so its code is not relicensed and its terms are unresolved
until Holepunch clarifies them. The worker body from hello-pear-worker is
Apache-2.0. Package metadata reflects this: `package.json` says
`SEE LICENSE IN NOTICE`; the Snap, Flatpak and CLI packages, which need a single
SPDX value, say `Apache-2.0`. The CLI package contains only Pear2Pear's own code.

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
5. **Rehearse on the staging link.** Build the release twice with
   `UPGRADE_KEY=<staging link>` (this version and a higher one), install the first
   with `pear install` in a clean macOS environment, and update it to the second:
   [Staged release rehearsal](testing.md#staged-release-rehearsal-on-one-mac).
   Sign production only after it passes.
6. **Provision and sign** for production: `pear provision`, then
   `pear multisig` request → sign (quorum of signers) → verify → commit. The README
   and the [Pear deployment docs](https://docs.pears.com/pear/how-to/operate-an-app/manual-deployment/deployment/)
   give the commands.
7. **Keep it seeded.** Updates spread peer to peer, but at least one seeder must be
   reachable when a release goes out. Seeders behind a strict firewall report
   `firewalled: true` and may not be reachable. Don't run `pear info` or
   `pear dump` on the link from the account that is seeding it: when that command
   ends, the shared Pear sidecar stops announcing the link, and the seeder doesn't
   notice. If it happened, restart `pear seed`.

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
- [x] Apache-2.0 for Pear2Pear's own code, with template attribution in `NOTICE`.
- [ ] Hear back from Holepunch on the hello-pear-electron template's license.
- [x] `pear.json` signers (three keys, quorum 2) and the production link are set.
      All three keys are on one device; see [Signing keys](#signing-keys).
- [ ] Finalize the macOS signing identity,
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

To publish it, once approved: remove `private: true` in `scripts/pack-cli.js`,
pack again, and run `npm publish --access public` on the
tarball. Users then install it with `npm install --global bare <package name>`
([cli.md](cli.md)).
