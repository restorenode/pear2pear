# Releasing Pear2Pear

How a Pear2Pear release goes out, and what has to be decided before the first one.
The general Pear deployment manual (stage → provision → multisig) is the second half
of the [README](../README.md#deployments). This page covers what is specific to this
repository.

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
   with the `release` environment's secrets (listed in the README's CI section).
   It builds installers only; staging is manual.
4. **Stage.** `pear build` the deployment folder, then `pear stage` it to the
   release line and `pear seed` it. Keep the deployment folder **outside** this
   repository, so the next package doesn't include it.
5. **Try the update** from the previous version to the new one, as in the OTA test.
6. **Provision and sign** for production: `pear provision`, then
   `pear multisig` request → sign (quorum of signers) → verify → commit. The README
   and the [Pear deployment docs](https://docs.pears.com/how-to/operate-an-app/manual-deployment/deployment)
   give the commands.
7. **Keep it seeded.** Updates spread peer to peer, but at least one seeder must be
   reachable when a release goes out. Seeders behind a strict firewall report
   `firewalled: true` and may not be reachable.

**Don't push `v*` tags yet.** `.github/workflows/publish.yml` comes from the template
and publishes the root package (the desktop app's source) to npm on any `v*` tag,
under the name `pear2pear`, which is already taken on npm. Decide what it should
publish (probably the CLI package, or nothing) before tagging releases.

## The command-line package

```sh
npm run pack:cli -- --test   # packs out/cli/*.tgz, installs it into a temporary prefix, tests it
```

To publish it, once approved: set the license and remove `private: true` in
`scripts/pack-cli.js`, pack again, and run `npm publish --access public` on the
tarball. Users then install it with `npm install --global bare <package name>`
([cli.md](cli.md)).
