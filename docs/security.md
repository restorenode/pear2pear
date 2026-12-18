# Channel access, integrity and privacy

Pear2Pear channels are for distributing files to people who have the channel key.
They are not private or access-controlled rooms.

## Who can read or write

- A channel key identifies its Hyperdrive. Anyone who receives the key or a
  `pear2pear://<key>` invitation can join, download the channel manifest and files,
  and serve the content to others. There is no account, membership list, password,
  revocation or per-subscriber permission check. Treat an invitation as a shareable
  location, not a secret that grants exclusive access.
- Only the publisher's writable Hyperdrive can add or replace files and edit the
  description. Subscribers keep verified copies and re-seed them while online.
  Removing a subscriber from your contacts cannot remove their copy. Deleting a
  channel on the publisher's device does not delete subscribers' copies.
- Hypercore verifies replicated blocks against the publisher's signed append-only
  history. This protects integrity in transit; it does not establish the real-world
  identity or trustworthiness of whoever gave you a channel key. A publisher can
  replace a file with a newer signed version.

## Confidentiality and network information

- Pear2Pear does not encrypt channel files or metadata at the application layer and
  does not encrypt its local Corestore at rest. The channel key is a public key,
  not a decryption password. Do not use Pear2Pear to distribute material that must
  remain confidential from anyone who gets the key or a copy of the files.
- Peers use Hyperswarm to discover and connect to one another. A connected peer can
  learn network information about the other peer, such as its IP address. The DHT
  and reachable seeders are discovery and availability infrastructure; Pear2Pear
  has no central application server that stores channel files.
- An invitation link may remain in chat history, the clipboard or other places
  where it is pasted. Share it with the same care as a link to downloadable files.

## Optional readiness sharing

Readiness sharing starts **off** for every subscriber and every channel. When a
subscriber turns it on, the publisher receives the name they choose, their
reported sync state, file and block counts, version and report time. Reports go
only to a peer that proves it can publish that channel. The publisher separately
shows what it can confirm from replication while the subscriber is connected;
reported and confirmed values are not the same claim. A subscriber's readiness
identity is stable across restarts but different for each channel.

The publisher stores recent reports locally, including the last report of a peer
that goes offline. Turning sharing off sends a withdrawal when the publisher is
connected; if it is offline, the publisher retains its last report until the two
connect again. Leaving a channel can have the same delay. A subscriber who never
opts in is absent from the named list, though connected peers still contribute to
the channel's peer count.

## Application updates

Pear OTA updates are fetched from peers on the link bundled with the installed
app. The committed `package.json#upgrade` is the production multisig link: a
release needs signatures from two of three keys. All three keys are currently on
one device, so whoever controls that device could sign an update alone; see
[Signing keys](releasing.md#signing-keys). A signed
production release and a reachable seeder are still required before describing
the app as publicly distributed or production-ready.
