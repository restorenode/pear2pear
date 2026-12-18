# Testing Pear2Pear

How to check that Pear2Pear works, from automated checks on one machine to a manual
run across devices and networks, plus an over-the-air (OTA) update test. Follow the
steps in order; each one says what you should see.

- [Automated checks](#automated-checks)
- [Platform evidence](#platform-evidence)
- [Cross-device test](#cross-device-test)
- [OTA update test](#ota-update-test)
- [Staged release rehearsal on one Mac](#staged-release-rehearsal-on-one-mac)
- [Results log](#results-log)

## Automated checks

Run these on every change. They need `bare` on your PATH (`npm i -g bare`).

| Command         | What it proves                                                                                                                                                                                                                                                      | Time     |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------- |
| `npm run lint`  | Formatting and lint rules (the same check as CI)                                                                                                                                                                                                                    | seconds  |
| `npm test`      | Backend create, publish, subscribe, empty channels, restart and re-seeding; progress; readiness consent and proofs; leaving and storage recovery; CLI commands; Pear OTA eligibility by installation type; Apply update settling on reply, failure, exit or timeout | ~45 s    |
| `npm run spike` | Three peers: a second subscriber gets the file from the first after the publisher leaves                                                                                                                                                                            | ~10 s    |
| `npm run e2e`   | Reliability across real processes, see below                                                                                                                                                                                                                        | ~1–2 min |

`npm run e2e` runs each peer in its own Bare process on a local test network and kills
them with `SIGKILL`, like a crash or power loss. It uses a 1 GiB file by default
(`E2E_SIZE_MB=4096 npm run e2e` for 4 GiB) and needs about four times the file size
in free disk. It checks:

1. **Large files stream.** The publisher adds the file from disk; peak memory stays
   under 256 MiB whatever the file size.
2. **Interrupted downloads resume.** A subscriber killed at 30% restarts with what it
   already stored and continues from there.
3. **Reconnection.** The publisher is killed mid-download. The subscriber shows
   _waiting_ with 0 peers, then finishes on its own once the publisher is back.
4. **Persistence and offline access.** With no network at all, the subscriber reopens,
   lists the channel and saves a byte-identical copy (SHA-256 checked).
5. **Re-seeding.** With the publisher offline, a second subscriber gets the whole file
   from the first one, byte-identical.
6. **Progress.** What the app shows stays within 1% of the blocks actually stored,
   never goes backwards, picks up where it was after the crash, ends at the exact file
   size, and its speed is within 2× of the measured transfer rate.

To pair a scripted peer with the desktop app on another machine, run a peer on the
public network:

```sh
bare test/e2e/peer.js subscribe /tmp/p2p-sub public <channel key>   # follow a channel
bare test/e2e/peer.js publish /tmp/p2p-pub public ./some-file.bin  # publish a file
```

Each prints one JSON line per event (`progress`, `peers`, `sync`).

## Platform evidence

Build configuration is broader than completed platform testing. Keep these apart
when describing compatibility:

| Target                                 | Evidence recorded in this repo                                                                                                                    | Still needed                                                              |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| macOS arm64                            | Local Bare testnet, packaged app with a public-DHT scripted peer, and a throwaway packaged OTA update on one Mac; current package build completed | Clean-machine signed install, cross-device networks, production Pear link |
| macOS x64                              | Packaged on an Apple Silicon Mac; the app booted under Rosetta and its worker answered                                                            | Signed install, P2P and OTA on Intel hardware                             |
| Windows x64/arm64 MSIX                 | Build workflow configured                                                                                                                         | Signed MSIX on clean devices, P2P, link handling and OTA                  |
| Linux x64/arm64 AppImage               | Build workflow configured                                                                                                                         | AppImage launch, cross-network P2P and OTA                                |
| Linux Snap/Flatpak and macOS App Store | Build configuration exists; Pear OTA is disabled by policy                                                                                        | Store installation, permissions, P2P and store-driven updates             |

`npm test`, `npm run spike` and `npm run e2e` use a local DHT. A public-DHT
test on one Mac does not prove reachability between different devices or NATs.
The manual stages below remain a procedure, not a recorded pass.

## Cross-device test

### What you need

- **Three devices:** A (publisher), B and C (subscribers). Use at least two
  operating systems if you can.
- **Two networks:** for example home Wi-Fi and a phone hotspot. Stage 4 needs B and
  C on different networks from A.
- The same Pear2Pear build on every device (`npm run package`, then copy
  `out/Pear2Pear-<platform>-<arch>/`). Unsigned local builds may be blocked on
  another Mac; a signed and notarized build is needed for a clean-machine test.
  Windows MSIX requires a certificate the test machine trusts; the SmartScreen
  "More info" prompt does not make an unsigned MSIX installable. Write down the
  version (macOS: Pear2Pear → About Pear2Pear).
- Test files: one small text file, one file over 1 GB, and one file with spaces and
  non-ASCII characters in its name (for example `Café notes.md`). To make a large
  file:

  ```sh
  head -c 1073741824 /dev/urandom > big.bin     # macOS / Linux
  shasum -a 256 big.bin                          # note the hash
  ```

Use a separate storage folder for a clean run, so your normal library isn't touched:

```sh
open -n Pear2Pear.app --args --storage ~/p2p-test     # macOS
./Pear2Pear --storage ~/p2p-test                      # Linux
Pear2Pear.exe --storage %USERPROFILE%\p2p-test        # Windows
```

### Stage 1: publish (device A)

| #   | Do                                                                                         | You should see                                                                                |
| --- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------- |
| 1.1 | Launch the app with an empty storage folder                                                | Welcome screen; "Sharing service: Connected" at the bottom                                    |
| 1.2 | Create channel → title "Field test", a two-line description, pick an icon → Create channel | "Your channel is ready" with the 64-character key; the description shows under the title      |
| 1.3 | Copy the invite link, send it to B and C (chat, email); on B, open the link                | "Copied" on the button; B opens Pear2Pear at Join with the key filled in (AppImage: paste it) |
| 1.4 | Open channel → Publish files → in the system picker select all three files                 | "Adding 3 files…" toast; the rows appear with their sizes, "On this device"                   |
| 1.5 | Make a file unreadable (`chmod 000 locked.txt`), then publish it with another              | "Couldn't publish 1 file" with Try again; the others are unaffected                           |

### Stage 2: subscribe on the same network (device B)

| #   | Do                                                      | You should see                                                                                                                                                                                                        |
| --- | ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2.1 | Join channel → Paste → Join channel                     | "Looking for the channel", then "You're subscribed" with the title, icon and "1 peer"                                                                                                                                 |
| 2.2 | View channel                                            | Status _Syncing_ with a progress panel (percent, MB of total, speed, time left) and a meter on the downloading file; then _Ready_, the panel goes away and all files are "On this device". A shows "1 peer connected" |
| 2.3 | Save a copy… on the large file, keep the suggested name | Save panel opens in Downloads; "Copy saved"; `shasum -a 256` matches the hash from A                                                                                                                                  |
| 2.4 | On A, publish one more file                             | B downloads it on its own within seconds                                                                                                                                                                              |
| 2.5 | On A, Edit description → change it → Save               | B shows the new description within seconds, without rejoining                                                                                                                                                         |

### Stage 3: interruptions (A and B)

| #   | Do                                                                                                       | You should see                                                                                                    |
| --- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| 3.1 | On A, publish another large file. When B shows _Syncing_, force-quit B (Activity Monitor / Task Manager) | —                                                                                                                 |
| 3.2 | Relaunch B                                                                                               | The channel is still there and the download continues instead of starting over                                    |
| 3.3 | While B is syncing, turn off A's Wi-Fi for 30 s                                                          | B shows _Waiting_, "No peers connected" and "Paused until a peer is reachable"; the percentage stays where it was |
| 3.4 | Turn A's Wi-Fi back on                                                                                   | Within about a minute B reconnects and finishes on its own, with no restart                                       |

### Stage 4: across networks and with the publisher gone (B, C)

| #   | Do                                                        | You should see                                                                         |
| --- | --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 4.1 | Move B to the second network (hotspot). Quit A completely | B: _Ready_, "No peers connected", files still "On this device"                         |
| 4.2 | On C (any network), join with the same key                | C finds B, gets the title, icon and every file. Nobody needs A                         |
| 4.3 | Compare hashes on C                                       | Same SHA-256 as on A                                                                   |
| 4.4 | Note how long 4.2 took and both network types             | Write it in the results log; symmetric NAT on both sides can block a direct connection |

### Stage 5: offline access and persistence (B)

| #   | Do                                                | You should see                                             |
| --- | ------------------------------------------------- | ---------------------------------------------------------- |
| 5.1 | Turn off all networking on B, quit and relaunch B | Library lists the channel; _Ready_; "No peers connected"   |
| 5.2 | Save a copy… of each file                         | Every save succeeds and hashes match                       |
| 5.3 | Turn networking back on                           | B reconnects to whoever is online and re-seeds the channel |

### Stage 6: readiness sharing (A, B, C)

| #   | Do                                                                       | You should see                                                                                                                  |
| --- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------- |
| 6.1 | On A, open the channel                                                   | "No subscribers are sharing readiness yet"; View subscribers lists nobody, and "2 other connected peers aren't sharing"         |
| 6.2 | On B, Share readiness… → name "B" → Start sharing                        | B: "Sharing readiness with the publisher as "B"" and "The publisher is connected". A: "1 subscriber shares readiness · 1 ready" |
| 6.3 | On A, View subscribers                                                   | B with _Ready_, "N of N files" under Reported and "All N files" under Confirmed. C is not listed                                |
| 6.4 | On A, publish a large file and reopen View subscribers while B downloads | B: _Syncing_ with a percentage under Reported; Confirmed lags (fewer files) until B finishes, then shows all files              |
| 6.5 | Quit B                                                                   | A: B is "Offline · last report …" with "Last reported: Ready" and "Not connected"                                               |
| 6.6 | Relaunch B, then Stop sharing                                            | A: B disappears from the list, and stays gone after A restarts                                                                  |

### Stage 7: leaving and storage (A, B)

| #   | Do                                                                   | You should see                                                                                                                     |
| --- | -------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| 7.1 | On B, open Library                                                   | "… of files on this device in N channels"                                                                                          |
| 7.2 | On B, open the channel → Leave channel → Leave and delete files      | B returns to the library with "Left …" and the size freed; A drops B's readiness row; B's other channels still work                |
| 7.3 | On B, join the same key again                                        | Everything downloads again from A or C                                                                                             |
| 7.4 | On A, Delete channel (with C still subscribed and sharing readiness) | The dialog warns it can't be undone and says whether a subscriber is confirmed to hold every file. After deleting, C keeps _Ready_ |

### If something fails

Write down the stage, the platforms, both network types and what the app showed. In
dev builds (`npm start`) the worker's errors print in the terminal. A channel stuck on
_Waiting_ means no peer was reachable: try a network without client isolation, which
some guest and campus Wi-Fi networks use.

## OTA update test

This test publishes a build to a **throwaway** link. It never touches the release
line in `package.json#upgrade` or `pear.json`. It still runs `pear stage` and
`pear seed`, so per AGENTS.md a maintainer must ask for it explicitly. Run it from a
folder outside the repository, so the deployment folder isn't packaged into the app.

Run `pear touch` and keep the link it prints as `L`:

```sh
pear touch
L=pear://<the link it printed>
```

1. **Build the old version.** From the repo, with `version` at, say, `1.0.0`:

   ```sh
   UPGRADE_KEY=$L npm run package
   ditto out/Pear2Pear-darwin-arm64/Pear2Pear.app ~/ota/v1/Pear2Pear.app
   ```

2. **Build the new version.** Set `version` to `1.0.1` in `package.json`, run the
   same `npm run package`, then copy the result to `~/ota/v2/`. Put `version` back
   afterwards; it is not part of the test.

3. **Build the deployment folder** from the new app's `package.json`:

   ```sh
   cp ~/ota/v2/Pear2Pear.app/Contents/Resources/app/package.json ~/ota/pkg/
   pear build --package ~/ota/pkg/package.json \
     --darwin-arm64-app ~/ota/v2/Pear2Pear.app --target ~/ota/deploy
   ```

4. **Stage and seed** (leave the seeder running):

   ```sh
   pear stage $L ~/ota/deploy
   pear seed --no-tty --json $L
   ```

   Check the seeder's `stats` line: `semver` is `1.0.1`. If it says
   `firewalled: true`, devices on other networks may not reach it. Seed from a host
   with a public address for cross-network tests.

5. **Update.** Launch `~/ota/v1/Pear2Pear.app` (optionally on another device). It
   checks for updates at launch. The seeder's `upload.totalBytes` grows, then the app
   shows "An update is available". Click Apply update.

6. **Check.** The app relaunches by itself, the banner is gone, and

   ```sh
   defaults read ~/ota/v1/Pear2Pear.app/Contents/Info.plist CFBundleShortVersionString
   ```

   prints `1.0.1`.

7. **Optional: update while running.** Leave the app open, stage `1.0.2` the same
   way. Within 60 s of launch the check is immediate; later, the updater waits a
   random delay of up to an hour (`update-scheduled` on the pipe).

Stop the seeder with Ctrl+C when you're done. Snap and Flatpak installs can't apply
OTA updates; they update through their stores.

## Staged release rehearsal on one Mac

Run this before signing a production release. It installs Pear2Pear with
`pear install` into a clean macOS environment from a **staging** link, then
updates it over the air from that same link. Production (`pear.json`, the multisig
link) is not involved: the staging builds follow the staging link, not
`package.json#upgrade`.

Staging, seeding and every later `pear stage` need the maintainer's go-ahead
(AGENTS.md).

### The staging release line

| What               | Where                                                          |
| ------------------ | -------------------------------------------------------------- |
| Staging link `S`   | `pear://ksoqobmweq1i8884oup3gd1wt5jepx3hmheej3repytzy5xue8ny`  |
| Staging builds     | `../pear2pear-release/staging/apps/1.0.0` and `apps/1.0.1`     |
| Deployment folders | `../pear2pear-release/staging/deploy-1.0.0` and `deploy-1.0.1` |

The folder sits next to the repository, outside it. The builds are macOS arm64
only. They were made like this, without committing the version change:

```sh
S=pear://ksoqobmweq1i8884oup3gd1wt5jepx3hmheej3repytzy5xue8ny
UPGRADE_KEY=$S npm run package                         # 1.0.0, copy the app to apps/1.0.0
npm pkg set version=1.0.1
UPGRADE_KEY=$S npm run package                         # 1.0.1, copy the app to apps/1.0.1
npm pkg set version=1.0.0                              # back to the committed version
pear build --package apps/<v>/Pear2Pear.app/Contents/Resources/app/package.json \
  --darwin-arm64-app apps/<v>/Pear2Pear.app --target deploy-<v>
```

Check that each deployment's root `package.json` has no `bin` field and that
`by-arch/darwin-arm64/app/Pear2Pear.app` exists. A `bin` field makes `pear install`
require a separate executable in that directory; the CLI is distributed through
its own npm package, not this desktop deployment.

Only this Mac can write to `S`: `pear touch` keeps its key in this account's Pear
storage.

### Choose a clean environment

Pear keeps its own data per macOS user (`~/Library/Application Support/pear`), and
`pear install` puts apps in that user's Applications folder, so either option below
starts with no Pear, no Pear2Pear and no app data.

- **A macOS virtual machine (recommended).** On Apple Silicon, a free tool such as
  UTM can install macOS from Apple's restore image (IPSW). It is the closest thing
  to a second Mac: Gatekeeper at its defaults, no developer tools, and its own
  address behind the host's network address translation. Allow about 60 GB of disk
  and a 15 GB download.
- **A second user account.** System Settings → Users & Groups → Add User, as a
  Standard user. Quicker, but it shares the Mac's security settings and network,
  so it says less about Gatekeeper and nothing about reaching peers on another
  network. Use fast user switching, so that your own account, which runs the
  seeder, stays logged in.

Neither option tests Intel Macs, Windows, Linux or a second network. The
[cross-device test](#cross-device-test) still covers those.

### Run it

| #   | Where | Do                                                                                                                                                                    | You should see                                                                                                          |
| --- | ----- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| R1  | Host  | `pear stage --dry-run $S deploy-1.0.0`, read the file list, then `pear stage $S deploy-1.0.0`                                                                         | The dry run lists `package.json` and `by-arch/darwin-arm64/app/Pear2Pear.app`; the stage prints a versioned link        |
| R2  | Host  | `pear seed --no-tty --json $S`; leave it running                                                                                                                      | A `stats` line with `semver` 1.0.0. Note `firewalled`                                                                   |
| R3  | Clean | Install the Pear CLI: `curl -fsSL https://install.pears.com/pear.sh \| sh`, then follow the PATH instructions it prints (no Node.js needed)                           | `pear help` works in a new terminal                                                                                     |
| R4  | Clean | `pear install pear://ksoqobmweq1i8884oup3gd1wt5jepx3hmheej3repytzy5xue8ny`                                                                                            | The app is installed. Write down where: the Pear docs give both `~/Applications` and `/Applications`                    |
| R5  | Clean | Before opening it: `xattr -l <app>`, `codesign -dv <app>` and `spctl -a -vv <app>`                                                                                    | Record whether `com.apple.quarantine` is set. `spctl` rejects the app: the build is only ad-hoc signed                  |
| R6  | Clean | Open Pear2Pear from Finder                                                                                                                                            | Record exactly what happens: it opens, or macOS blocks it (and which message)                                           |
| R7  | Clean | Only if it was blocked: System Settings → Privacy & Security → Open Anyway. Failing that, `xattr -dr com.apple.quarantine <app>`                                      | Record which step it took. Users without a signed build would need the same                                             |
| R8  | Clean | Pear2Pear → About Pear2Pear                                                                                                                                           | Version 1.0.0; "Sharing service: Connected" at the bottom of the window                                                 |
| R9  | Both  | On the host, open `apps/1.0.0/Pear2Pear.app` with `--storage ~/p2p-host`; create a channel and publish a file; copy the invite link; join it in the clean environment | The file downloads and its SHA-256 matches. Optionally, turn on readiness sharing and check the host's View subscribers |
| R10 | Host  | Quit the clean app. `pear stage --dry-run $S deploy-1.0.1`, then `pear stage $S deploy-1.0.1`. Keep the seeder running                                                | The seeder's `semver` becomes 1.0.1                                                                                     |
| R11 | Clean | Open Pear2Pear again                                                                                                                                                  | Within about a minute: "An update is available". The seeder's `upload.totalBytes` grows                                 |
| R12 | Clean | Click Apply update                                                                                                                                                    | The app quits and reopens by itself; the banner is gone                                                                 |
| R13 | Clean | About Pear2Pear, `defaults read <app>/Contents/Info.plist CFBundleShortVersionString`, and `xattr -l <app>` again                                                     | 1.0.1 in both; record whether the updated app opened without a prompt                                                   |
| R14 | Clean | Open the channel from R9                                                                                                                                              | Still subscribed, files still "On this device": the update kept the app's data                                          |

The app checks for updates right after it starts. After its first minute it waits
a random delay of up to an hour, so in R11 open the app after staging 1.0.1, not
before.

While the seeder runs, don't run `pear info` or `pear dump` on `S` in the host
account. Every `pear` command in an account shares one Pear sidecar, and when one
of those commands ends, the sidecar stops announcing `S` for the seeder too. The
seeder's `stats` still look healthy, but nobody can find it: `pear install` and the
update check end in `ERR_NETWORK_TIMEOUT`, however long the timeout. Restart
`pear seed` to announce again. `pear stage` and `pear build` are safe. This
happened on 2026-12-18 (Pear CLI 3.8.1); see `agent_docs/releases.md`.

### Clean up

Stop the seeder with Ctrl+C. In the clean environment, quit Pear2Pear and delete
the app (there is no `pear uninstall`). Delete the VM or the test account when the
rehearsal is no longer needed. Copy the R1–R14 results into the
[results log](#results-log) and keep the staging link for the next rehearsal.

## Results log

Add a row per run. Note the build, the platforms, the network types and anything
unexpected.

| Date       | Build                                            | Setup                                                                                                    | Result                                                                                                                                                                                                                                                                          |
| ---------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 2026-12-18 | 1.0.0, macOS arm64 Bare peers                    | `npm run e2e`, 1 GiB, local test network                                                                 | All 6 checks pass. Publish 1 GiB in 2.8 s, peak RSS 210 MiB; subscriber resumed from 31% after SIGKILL; re-seed 1 GiB at 36 MiB/s, peak RSS 241 MiB                                                                                                                             |
| 2026-12-18 | 1.0.0, packaged, macOS arm64                     | One Mac: app + scripted peer on the public DHT                                                           | Native picker published 2 files (315 MB); peer got them in 11.3 s; Save panel copy hash matched; with the app quit, a fresh app subscribed from the peer; after a relaunch with no peers the channel listed 2 of 2 files, _Ready_                                               |
| 2026-12-18 | 1.0.0 → 1.0.1, packaged, macOS arm64             | One Mac, throwaway link, `pear seed` on the same Mac                                                     | Update found at launch, 366 MB downloaded, banner shown, Apply swapped the bundle and relaunched as 1.0.1. Seeder reported `firewalled: true`                                                                                                                                   |
| 2026-12-18 | 1.0.0 + download progress, packaged, macOS arm64 | `npm run e2e` 1 GiB; app + scripted publisher on the public DHT, 2 GiB file                              | Progress within 0.00% of stored blocks over 78 samples, never backwards, resumed at 31% after SIGKILL, exact size at the end; shown speed 37.4 vs measured 37.2 MiB/s. In the app: 302 MB → 784 MB in about 10 s with 49–50 MB/s shown, "less than a minute left", then _Ready_ |
| 2026-12-18 | 1.0.0, macOS arm64 Bare peers                    | Independent audit run: `npm run e2e`, 1 GiB, local test network                                          | All 6 checks pass; publisher peak RSS 201 MiB, subscriber peak RSS 235 MiB; resumed at 31%; hashes matched offline and after re-seeding                                                                                                                                         |
| 2026-12-18 | 1.0.0, macOS arm64 Bare peers                    | Post-fix regression: `npm run e2e`, 1 GiB, local test network                                            | All 6 checks pass; publisher peak RSS 226 MiB, subscriber peak RSS 240 MiB; resumed at 30%; offline and re-seeded hashes matched; progress max block gap 0.00%                                                                                                                  |
| 2026-12-18 | 1.0.0 release candidate, macOS arm64 and x64     | Production update link; `npm test`, 1 GiB `npm run e2e`, packaged checks; `pear build` output not staged | All pass. arm64: 17/17 packaged worker checks, boot from the `pear build` copy. x64: boot under Rosetta with the worker answering                                                                                                                                               |
| —          | —                                                | Staged release rehearsal R1–R14 (`pear://ksoqobmwe…`)                                                    | Not run yet; builds and deployment folders prepared                                                                                                                                                                                                                             |
| —          | —                                                | Cross-device stages 1–5                                                                                  | Not run yet                                                                                                                                                                                                                                                                     |
