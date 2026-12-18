# Code tour

A reading order for anyone who wants to understand how Pear2Pear works. It follows
one action, publishing a file, from the button to the peers that receive it, and
then lists where everything else lives. For the rules that keep the pieces
compatible, see [AGENTS.md](../AGENTS.md) ("Contracts"); for how it is tested, see
[testing.md](testing.md).

## The idea in one paragraph

A **channel** is a [Hyperdrive](https://github.com/holepunchto/hyperdrive): a
file system that only its creator can write to, identified by a 32-byte public key.
Everyone who has the key can find peers for it on the Hyperswarm DHT and download
it. Every subscriber also serves what it has, so once one subscriber has a file the
publisher can go offline and new subscribers still get it from the others. There is
no central application file server: the publisher and subscribers distribute the
files, while the DHT helps them discover each other. `npm run spike` shows this
with three peers in one script
([spike/three-peers.js](../spike/three-peers.js)).

## Three processes

```
Electron main (Node)        electron/main.js     window, native dialogs, links, updates pipe
  └─ renderer (Chromium)    renderer/            the UI, no Node access
  └─ worker (Bare)          workers/main.js      all P2P and disk work
```

- **Electron main** ([electron/main.js](../electron/main.js)) creates the window,
  answers `app:*` requests (file pickers, clipboard, invitation links) and starts
  the worker. It never touches Hypercore.
- **The renderer** ([renderer/](../renderer)) is sandboxed: it reaches the rest only
  through the `bridge` object that [electron/preload.js](../electron/preload.js)
  exposes.
- **The worker** ([workers/main.js](../workers/main.js)) runs in
  [Bare](https://github.com/holepunchto/bare), Holepunch's small JavaScript
  runtime. It owns the Corestore (all local data), the Hyperswarm (all
  connections), the over-the-air updater and the `Feed` (the channels).

Electron main only relays bytes between the renderer and the worker. Messages are
`pear2pear:` followed by JSON: a request `{id, cmd, args}`, its answer
`{id, ok, result | error}`, and `{event: 'state', channels}` pushed whenever
something changes.

## Following one publish

1. **Button.** The Publish files button (`publishButton()` in
   [renderer/views/channel.js](../renderer/views/channel.js)) runs `publishFiles()`.
   It asks `bridge.pickFiles()` for paths (a native dialog in Electron main), then
   sends `request('publishFiles', {key, paths})` through
   [renderer/lib/worker.js](../renderer/lib/worker.js).
2. **Worker.** The `commands` table in [workers/main.js](../workers/main.js) maps
   `publishFiles` to a function that opens each file with `bare-fs` and streams it
   into `feed.publishStream()`. It also notes names that were replaced or repeated,
   so the UI can say so.
3. **Backend.** `publishStream()` in [lib/feed.js](../lib/feed.js) writes the file
   to `/files/<name>` in the channel's Hyperdrive. That appends blocks to the
   drive's Hypercores, which are signed by the publisher's key.
4. **Peers.** Subscribers are connected through Hyperswarm and replicate the
   drive. Each subscriber's `Feed` listens for `append` and downloads the whole
   drive (`_sync`), then serves it to others: every peer joins the channel's topic
   as both client and server ([lib/channel.js](../lib/channel.js)).
5. **Back to the screen.** Every change calls `feed.onchange`. The worker then
   sends a fresh `state` event (batched, so a burst of changes is one event), `setChannels()` in the renderer stores it, and
   `render()` ([renderer/views/layout.js](../renderer/views/layout.js)) redraws what
   changed.

## The backend: `lib/`

Plain CommonJS with no Node or Bare built-ins. The worker and the CLI both use it.

| File                                  | What it does                                                                                                                                                  |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [channel.js](../lib/channel.js)       | Opens a channel's Hyperdrive, joins its swarm topic, reads and writes the `/channel.json` manifest (title, icon, description).                                |
| [feed.js](../lib/feed.js)             | The library of followed channels and everything you can do with one: create, subscribe, publish, read, describe, share readiness, leave. Computes each state. |
| [progress.js](../lib/progress.js)     | Download progress: blocks stored locally (exact) and bytes of partly downloaded files (estimated, and labelled so).                                           |
| [readiness.js](../lib/readiness.js)   | The opt-in readiness wire format: signed messages over a Hypercore extension, so a publisher can see which subscribers have everything.                       |
| [report-log.js](../lib/report-log.js) | The publisher's store of readiness reports, bounded however many peers report.                                                                                |

The library (which channels you follow) and the received reports are each a local
Hypercore that is never shared. The records in them are on users' disks, so new
code keeps reading old records.

## The interface: `renderer/`

ES modules loaded straight from disk, with no build step. `h()` in
[lib/dom.js](../renderer/lib/dom.js) builds elements; views are functions that
return elements from the current `state`.

- [app.js](../renderer/app.js): the entry point. It sets up keyboard shortcuts,
  starts the worker and asks for the library.
- `lib/`: [state.js](../renderer/lib/state.js) (the one `state` object and shared
  limits), [worker.js](../renderer/lib/worker.js) (requests and state events),
  [format.js](../renderer/lib/format.js) (sizes, times, progress),
  [ui.js](../renderer/lib/ui.js) (toasts and the dialog frame),
  [icons.js](../renderer/lib/icons.js) and [dom.js](../renderer/lib/dom.js).
- `views/`: the page frame (`layout.js`), `sidebar.js`, `welcome.js`, `library.js`,
  `channel.js`, `readiness.js` and `banners.js`, plus pieces they share
  (`common.js`).
- `dialogs/`: `create.js`, `join.js` (including invitation links), `describe.js`
  and `leave.js`.
- `styles/tokens.css` holds the design tokens; `styles/app.css` uses them.

## The CLI: `bin/pear2pear.js`

The same backend without Electron. It runs in Bare and keeps its own storage. It
also has commands the app doesn't need: `sync` downloads what's missing and exits,
and `seed` stays online serving every channel (for example, on a server that keeps
a channel available). Run `npm run cli -- --help`.

## Where to look when…

- **A file doesn't arrive:** `_sync` and `_state` in `lib/feed.js`, then
  `lib/progress.js`. `npm run e2e` exercises large files, restarts and reconnects.
- **The UI shows something odd:** start from the view in `renderer/views/` that draws
  it. Every number comes from the worker's state event.
- **The worker won't start:** [agent_docs/architecture.md](../agent_docs/architecture.md)
  covers spawning, IPC and the differences between dev and packaged builds.
- **Updates:** [agent_docs/updates.md](../agent_docs/updates.md).
- **Access and privacy:** [security.md](security.md).
