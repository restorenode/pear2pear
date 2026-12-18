# Pear2Pear on the command line

**Sharing is pearing 🍐**

`pear2pear` publishes and subscribes to Pear2Pear channels from a terminal, with the
same backend as the desktop app. It suits servers that keep a channel online,
scripts, and machines without a desktop. Channels are interchangeable: a channel
created here can be joined in the app, and the other way round.

## Install

`pear2pear` runs on [Bare](https://github.com/holepunchto/bare), Holepunch's small
JavaScript runtime. Install both with npm (Node.js 20 or later):

```sh
npm install --global bare
npm install --global <the pear2pear CLI package>
pear2pear --help
```

To try it from a clone of the repository instead, run `npm install`, then use
`npm run cli -- <command>`.

## Publish a channel

```sh
pear2pear create "Field recordings" --description "Raw audio, weekly." --icon music
# prints the channel key: 64 hexadecimal characters
pear2pear publish <key> ~/Audio/*.wav
pear2pear seed                      # stay online and serve; Ctrl-C to stop
```

Subscribers can only download while at least one peer with the files is online.
Run `seed` on an always-on machine to keep a channel available. Once subscribers
have the files, they serve them too.

## Subscribe

```sh
pear2pear join <key>                # or the invite link: pear2pear://<key>
pear2pear list                      # channels, status and storage
pear2pear show <key>                # files, and how much of each is here
pear2pear save <key> lecture.mp4 ~/Downloads/
pear2pear sync                      # fetch what's missing in every channel, then exit
```

`join` downloads everything and waits until it's done. A subscriber also passes
files on to other subscribers while it runs (`seed` or `sync`).

## Readiness (optional)

A subscriber can let the publisher see whether they have everything:

```sh
pear2pear share <key> --name Robin  # opt in, under a name the publisher sees
pear2pear unshare <key>             # opt out; the publisher deletes what you shared
```

The publisher sees it in `pear2pear show <key>`. What a subscriber's app reports is
shown separately from what can be confirmed over the connection.

## Leave a channel

```sh
pear2pear leave <key>               # shows what will be deleted
pear2pear leave <key> --yes         # deletes the channel's files from this device
```

Leaving a channel you publish deletes it for good: it can't be published again,
although subscribers keep their copies.

## Storage

Each command takes `--storage <dir>` (`-s`). The default is a `pear2pear-cli` folder
in your user data directory, separate from the desktop app, so both can run on one
machine. Only one `pear2pear` process can use a storage folder at a time.
