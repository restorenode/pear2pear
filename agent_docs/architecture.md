# Architecture notes (`electron/`, `renderer/`, `workers/`)

> Read before editing `electron/`, `renderer/`, or `workers/`, or when debugging
> worker spawn, IPC, or startup crashes. Only non-obvious, code-verified facts —
> the code is the reference for everything else. Index: [AGENTS.md](../AGENTS.md).

Renderer (sandboxed) ↔ `window.bridge` (Electron IPC) ↔ main (broker only) ↔ fd-3
FramedStream pipe ↔ in-project Bare worker (based on `hello-pear-worker`: swarm + corestore + updater).
The code is small — read it for the wiring; below are only the non-obvious facts.

- The paparam parse at the top of `electron/main.js` throws on **any** unknown flag
  or positional → packaged app crashes at startup. The one positional is `[link]`,
  the invitation link Windows and Linux pass on launch.
- Invitation links `pear2pear://<64 hex>` arrive four ways: argv at launch,
  `second-instance` argv (Windows/Linux, app running), `open-url` (macOS, also
  before `ready` on a cold start). Main validates them and holds one in
  `pendingLink` until the renderer calls `app:takeLink` (then pushes
  `app:openLink`). The renderer waits for the first library state, opens the
  channel if known, else the Join dialog prefilled; it never joins by itself.
  Registration: macOS `CFBundleURLTypes` and the Linux `.desktop` `MimeType` come
  from `packagerConfig.protocols`; MSIX needs the `windows.protocol` extension in
  `AppxManifest.xml`; `setAsDefaultProtocolClient` runs only when packaged (in dev
  it would register bare Electron). The AppImage maker's `.desktop` has no `%U`,
  so on AppImage a link starts the app without the key.
- The worker specifier `'/workers/main.js'` is the worker's **identity** — embedded
  in every IPC channel name; must start with `/`; `pear:startWorker` refuses any
  other specifier, and the window refuses navigation and new windows (a dropped
  file would otherwise replace the app and inherit the bridge).
- The preload is sandboxed: since Electron 45 it has no `Buffer`, `setImmediate` or
  `require('events')`. Worker bytes reach the renderer as `Uint8Array`; using
  `Buffer` there throws on every worker message and the UI never hears the worker.
- Six-arg spawn order (`getWorker()` → worker argv): `updates`, `version`,
  `upgrade`, bundle name (`productName`+ext), storage dir, installed app path.
  Cross-package contract with `hello-pear-worker` — wrong-but-parseable orders fail
  silently. (Worker reads at offset +2 on desktop, 0 on mobile/BareKit; the package
  is shared with `pear-mobile` hosts.)
- The worker began as a copy of `hello-pear-worker/index.js` and now lives in
  `workers/main.js`. Its runtime arguments preserve the desktop/mobile contract;
  the shared channel backend itself lives in `lib/` and is also used by the CLI.
- Once the worker is in-project it resolves against **this** `package.json`, not the
  package's — so Node builtins it uses need an `imports` entry (see AGENTS.md
  contracts). A missing entry only fails in a packaged build.
- Pipe protocol = plain UTF-8 strings in FramedStream frames, matched by exact
  equality. Unknown →worker strings get `console.log`ged; unknown worker→ strings
  are forwarded to the renderer. Pear2Pear adds one prefix, `pear2pear:` + JSON, in
  both directions; main forwards it untouched like any other string.
- File bytes never cross the renderer. Main shows the native pickers (`app:pickFiles`,
  `app:chooseSavePath`) and hands absolute paths to the renderer, which passes them
  to the worker (`publishFiles`, `saveFile`); the worker streams with `bare-fs`
  between disk and the Hyperdrive. `bare-fs` must stay a **direct** dependency: it is
  otherwise only transitive and the packaged app's prune can drop it. `lib/` stays
  builtin-free (it takes streams), so fs lives in `workers/main.js` only.
- Download progress (`lib/progress.js`) counts a file's stored blocks with Hypercore's
  **internal** `core.core.bitfield.countSet()` (not public API), guarded the way
  `core.has()` guards it (`core.state.isDefault()`), with a public `core.has()`
  fallback that is correct but slower. To keep that safe:
  - Hypercore is pinned exactly in `package.json#overrides` (one copy for corestore
    and hyperdrive). `test/progress.js` fails if the installed version differs, if
    the internal path is gone, or if it disagrees with `core.has()`.
  - `npm run test:hypercore -- 11.40.4 11.42.3` reinstalls each version in a temp dir
    and runs the progress test. Verified 2026-12-18: 11.37.1, 11.38.0, 11.39.6,
    11.40.4 (pinned), 11.41.4, 11.42.3.
- Blocks are measured, bytes of a partly stored file are not: Hyperblobs stores each
  written chunk as one block (not fixed 64 KiB), so mid-file bytes are an estimate
  proportional to blocks, flagged `estimated: true`. Percentages use blocks; the UI
  prefixes estimated byte amounts with "About". Complete files report exact sizes.
  The worker pushes state every second while a channel downloads, every two otherwise.
- Readiness (`lib/readiness.js`) is opt-in per channel and off by default. Messages ride
  a Hypercore extension on the drive's metadata core, so they share the replication
  connection and peers without the extension drop them. Two proofs, both signatures
  over the connection's Noise handshake hash (`peer.stream.handshakeHash`):
  - The publisher signs with the drive's key pair. Subscribers verify against the
    single ed25519 signer in `core.manifest`, which can arrive after the hello, so
    unverified hellos wait in `entry.hellos` and are retried every tick. Reports go
    only to verified publisher peers, never to fellow subscribers.
  - Subscribers sign with `store.createKeyPair('pear2pear/readiness/<channel>')`,
    which is stable across restarts (the worker's swarm key is random per launch)
    and different per channel, so publishers can't link one subscriber across
    channels. Reports are stored under that key, so a forged or replayed report can't
    overwrite or withdraw someone else's.
  - "Confirmed" reads the subscriber's remote bitfield on the blob core (internal,
    guarded, and covered by `npm run test:hypercore`). Hypercore announces a peer's
    contiguous blocks on connect and the whole core once it's complete, not every
    block, so it is a lower bound that can trail the report.
  - The publisher appends a report to its local `pear2pear/readiness` core only when the
    name, sync state, version or file counts change, or at most once a minute, plus
    once when the subscriber disconnects or the publisher closes. Per reporter it
    drops reports less than 1 s apart and stores at most one every 10 s
    (`REPORT_GAP` in `lib/feed.js`, `STORE_EVERY` in `lib/report-log.js`), so a peer sending a different
    report in every message can't grow the log. Across identities: at most 1000
    reporters per channel (a new one replaces the offline reporter heard from least
    recently, stored as a `withdrawn` record so every version reads it), and the log
    is rewritten (truncate, then the current reports) once it reaches 5000 records
    with more than half outdated. Writes are queued (`ReportLog#writing`) so a compaction
    never races an append; a crash mid-compaction loses stored reports only, and
    sharing subscribers report again on their next connection.
    Withdrawals are appended too, and a
    subscriber that stops sharing while the publisher is away delivers the withdrawal
    on the next connection (library record `withdrawn`).
- Hyperdrive closes the Corestore it is given. `openChannel()` therefore passes
  `store.session()`, never the root store, or closing (or leaving) one channel would
  close the store every other channel and the updater share. `createChannel()` uses
  `store.namespace()`, which is already a session.
- Leaving (`Feed#leave`) leaves the swarm topic, closes the drive and calls
  `store.purge([metadata, blobs])` (public Corestore API since 7.16). Purge skips cores
  that still have a session, so the feed retries with `force: true`. Hypercore 11
  stores cores in RocksDB, so disk space comes back as the database compacts, not
  necessarily at once. A publisher's leave deletes its signing key, so the channel can
  never be written again; the dialog says so and shows whether readiness confirmed a
  subscriber with every file.
- The window draws its own 48 px top bar: macOS `hiddenInset` (traffic lights inset
  at 18,16), Windows `titleBarOverlay` (colors follow `nativeTheme`), Linux keeps the
  native frame. `renderer/index.html` sets a CSP allowing only local scripts, styles
  and fonts — no remote assets.
- `pear:applyUpdate` is hardwired to `'/workers/main.js'` and lazily respawns a dead
  worker. Main (`electron/apply-update.js`) rejects when the worker reports
  `pear:updateFailed`, the pipe closes, or no answer arrives within 5 minutes.
- `sendToAll` broadcasts every worker channel to **all** windows; nothing restarts
  a crashed worker.
- Per-platform storage dir is chosen in `getWorker()` (dev:
  `<tmpdir>/pear/Pear2Pear`). Inside: `pear-runtime/corestore`,
  `pear-runtime/next/<length>.<fork>/` for downloaded updates (cleared on each
  updates-enabled launch). The channel library, channel cores and readiness
  reports use the worker's Corestore; this app does not create `app-storage/`.
- **A stall is usually the network, not the code, and the two look identical.** An
  update that never arrives, or a peer that never connects, most often means this
  machine is unreachable: `pear seed <link> --json` prints `firewalled` and
  `natType`, and `natType: "Random"` is symmetric NAT, which defeats holepunching
  (`upload.totalBytes` then stays 0 however long it runs). Before debugging app
  logic, connect two bare Hyperswarm instances on a random topic with no app code —
  if that fails, nothing above it can work. Exercise real replication against a
  local `hyperdht/testnet` rather than the public DHT.
