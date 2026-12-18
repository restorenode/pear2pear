# Installing Pear2Pear

Pear2Pear targets macOS, Windows and Linux. There is no account or central file
server. Peers use the DHT to find one another, and a peer holding the files must
be reachable. See [platform evidence](testing.md#platform-evidence) for which
installations have actually been verified.

> **Not released yet.** No public builds exist yet. Until they do, build the app from
> source (see the last section). The steps below describe the installers the
> release builds produce.

## Requirements

- macOS 13 (Ventura) or later, on Apple silicon or Intel
- Windows 10 or later, 64-bit (x64 or Arm)
- Linux, 64-bit (x64 or arm64)

The app needs an internet connection to find new peers. Files already downloaded
remain available offline. Some guest, hotel and campus
networks block direct connections between devices. If a channel stays on
_Waiting for peers_, try another network.

## macOS

Open the `.dmg` and drag **Pear2Pear** to Applications.

## Windows

Open the `.msix` installer and choose **Install**. Windows only installs MSIX
packages that are signed with a certificate it trusts, so use a signed release
build.

## Linux

Use whichever format suits your distribution:

- **AppImage:** make it executable (`chmod +x Pear2Pear-*.AppImage`) and run it.
  Invitation links don't carry the channel key into an AppImage; paste the link
  into **Join channel** instead.
- **Flatpak:** from Flathub, once it is listed there.
- **Snap:** `sudo snap install --dangerous pear2pear_*.snap` (`--dangerous` is
  needed only for snaps that don't come from the Snap Store)

## Updates

Packaged macOS `.app` outside the Mac App Store, Windows MSIX and Linux AppImage
can receive Pear OTA updates. When a new version downloads, the app shows
_An update is available_; **Apply update** replaces the app and restarts it.
Mac App Store, Snap and Flatpak installations update through their stores. A
plain Windows `.exe`, unpackaged Linux app and development run do not offer Pear
OTA. The first production Pear release has not been staged yet.

## Getting started

- **To share files:** choose **Create channel**, add files, then **Copy invite link**
  and send the link to your subscribers.
- **To receive files:** open an invite link (`pear2pear://…`), or choose **Join
  channel** and paste it. Files download automatically, and your copy helps pass
  them on to others.
- **Files stay on your device** until you leave the channel, which deletes them.
  Keep Pear2Pear open to help others download. Subscribers can still get files
  while the publisher is offline, as long as someone who has them is online.

Anyone with a channel key can download and re-share its files. Files are not
encrypted by Pear2Pear at rest or behind a channel password. Read the
[access and privacy guide](security.md) before sharing sensitive material.

## Build from source

You need [Node.js](https://nodejs.org) 22.13 or later and git.

```sh
git clone https://github.com/restorenode/pear2pear
cd pear2pear
npm run install:mac # macOS; use npm run install:all on Windows/Linux
npm start
```

`npm run make` builds an installer for your platform into `out/make/`. Builds made
this way are not signed. They run on the machine that built them, but other
computers will warn about them or refuse them (Windows won't install an unsigned
MSIX). [releasing.md](releasing.md) covers signed builds.
