# Installing Pear2Pear

Pear2Pear is a desktop app for macOS, Windows and Linux. There is nothing to sign up
for and no server to set up: the app connects directly to the other people in your
channels.

> **Not released yet.** No public builds exist yet. Until they do, build the app from
> source (see the last section). The steps below describe the installers the
> release builds produce.

## Requirements

- macOS 13 (Ventura) or later, on Apple silicon or Intel
- Windows 10 or later, 64-bit (x64 or Arm)
- Linux, 64-bit (x64 or arm64)

The app needs an internet connection to find peers. Some guest, hotel and campus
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

Pear2Pear updates itself peer to peer. When a new version has downloaded, a banner
says _An update is available_. Choose **Apply update** when you're ready: the app
restarts into the new version. Nothing changes until you do.

## Getting started

- **To share files:** choose **Create channel**, add files, then **Copy invite link**
  and send the link to your subscribers.
- **To receive files:** open an invite link (`pear2pear://…`), or choose **Join
  channel** and paste it. Files download automatically, and your copy helps pass
  them on to others.
- **Files stay on your device** until you leave the channel, which deletes them.
  Keep Pear2Pear open to help others download. Subscribers can still get files
  while the publisher is offline, as long as someone who has them is online.

## Build from source

You need [Node.js](https://nodejs.org) 22.13 or later and git.

```sh
git clone https://github.com/restorenode/pear2pear
cd pear2pear
npm install
npm start
```

`npm run make` builds an installer for your platform into `out/make/`. Builds made
this way are not signed. They run on the machine that built them, but other
computers will warn about them or refuse them (Windows won't install an unsigned
MSIX). [releasing.md](releasing.md) covers signed builds.
