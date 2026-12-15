<div align="center">

<img src="assets/icon512.png" alt="LIK app icon" width="88" height="88" />

# LIK – Peer-to-Peer Scoreboard

**Shared scoreboards with no backend.**<br />
End-to-end encrypted, offline-first, synced between devices over public Nostr relays.

[![License: MIT](https://img.shields.io/github/license/devforth/lik)](LICENSE)

<a href="https://play.google.com/store/apps/details?id=io.devforth.lik"><img src="https://play.google.com/intl/en_us/badges/static/images/badges/en_badge_web_generic.png" alt="Get it on Google Play" height="72" /></a>

<p>
  <img src="docs/screenshots/board.png" width="23%" alt="A board with two categories and a coloured score tile for each participant" />
  <img src="docs/screenshots/live-update.png" width="23%" alt="A toast at the bottom of the board reports a score change made on another phone" />
  <img src="docs/screenshots/invite-qr.png" width="23%" alt="Invite drawer with a QR code and a share code" />
  <img src="docs/screenshots/key-backup.png" width="23%" alt="Profile screen with the drawer for backing up the private key" />
</p>

</div>

LIK is a score keeper for anything you count with other people: game nights, bets, chores, daily challenges. Create a board, add categories and participants, tap up or down. Everyone you invite sees the same numbers, live. There is nothing to sign up for.

There is also nothing behind it: no accounts, no database, no API server. Each device keeps its boards in IndexedDB, encrypts them with a per-board AES-GCM key and syncs them as CRDT snapshots through public [Nostr](https://github.com/nostr-protocol/nips) relays. Your account is a key pair generated on the device.

Open source under the MIT license, made by [DevForth](https://devforth.io).

## Why look at the code

| If you are looking for | LIK shows |
| --- | --- |
| A Nostr app that is not a social client | Application data in addressable events (kind 30078, [NIP-78](https://github.com/nostr-protocol/nips/blob/master/78.md)) and profiles in kind 0, with the `SimplePool` of [nostr-tools](https://github.com/nbd-wtf/nostr-tools). |
| A local-first, offline-first app | All state lives in IndexedDB. A change is saved on the device first and published when relays are reachable. The app shows delivery per relay. |
| A CRDT example without a library | `src/crdt.ts`, about 200 lines: per-editor counters merged by maximum, last-writer-wins fields, a capped activity log. |
| End-to-end encrypted collaboration | One AES-256-GCM key per board, through Web Crypto. Relays store ciphertext. An invite opens one board and nothing else. |
| Accounts without email or password | A Nostr key pair made on the device is the account. Back it up as an `nsec`, restore it on another device. |
| A Capacitor + Vue 3 app on Google Play | One Vue 3, TypeScript and Vite codebase, packaged for Android with [Capacitor](https://capacitorjs.com/) 8, with a Docker build of the release bundle. |

## Try it

### Android

[Get LIK on Google Play](https://play.google.com/store/apps/details?id=io.devforth.lik). It runs on Android 7.0 and newer.

### Browser, from source

The same app runs in a browser. You need Node.js 24.

```bash
git clone https://github.com/devforth/lik.git
cd lik
corepack enable   # takes the pnpm version from package.json
pnpm install
pnpm dev          # Vite prints the URL, http://localhost:5173 by default
```

### Share a board

1. On the first device, name a board and tap **Create**. It starts with two sample participants, Bob and Alice. Add a category with **+** and tap the arrows on a tile.
2. Open the board menu (three dots, top right) and choose **Invite to board**. It shows a QR code and a share code.
3. On the second device, open the sidebar, tap **Join the board** and scan the QR code, or tap **Enter manually** and paste the share code. The board opens read-only.
4. On the first device, **Requests to edit scoreboard** appears at the bottom of the board. Tap **Approve**. Now both devices can change scores, and each sees the other's changes.

To try this on one computer, open the dev server in two browser profiles: each profile has its own storage, so each gets its own key. QR scanning uses the browser's `BarcodeDetector` API. Where a browser does not have it, paste the share code.

## What the app does

- Boards with any number of categories and participants. Scores go up and down one tap at a time.
- A star marks one participant in a category. The dice button picks a participant at random, with equal odds for everyone.
- An activity log of the last 100 changes, and a toast when someone else changes the board.
- Three levels of access. The owner manages participants and approves editors. Editors change scores, stars and categories. Anyone else with the share code can read.
- A sync indicator shows whether your latest changes reached the relays, marks the tiles that have not been sent and retries on its own.
- Offline use: changes are stored on the device and sent when the connection is back.
- Private key backup with reminders, and restore from the key on another device.
- Light and dark theme.

<details>
<summary>More screenshots</summary>
<br />
<p>
  <img src="docs/screenshots/random-pick.png" width="23%" alt="The result of a random pick shown over the board" />
  <img src="docs/screenshots/approve-editor.png" width="23%" alt="The owner sees requests to edit, with Approve and Reject buttons" />
  <img src="docs/screenshots/boards-list.png" width="23%" alt="Sidebar with the list of boards" />
</p>
</details>

## How it works

```mermaid
flowchart LR
    A["Device A<br/>board state in IndexedDB"] <-->|"AES-GCM ciphertext"| R(("Public<br/>Nostr relays"))
    R <-->|"AES-GCM ciphertext"| B["Device B<br/>board state in IndexedDB"]
```

Every device holds the full state of its boards and can work alone. Relays are the transport and the mailbox: they keep the latest encrypted snapshot from each editor and push new ones to whoever is subscribed. No relay is special, and no server decides whose data is right. That is what "peer-to-peer" in the name means. The devices do not open direct connections to each other.

### Identity

On first launch the app generates a Nostr key pair with nostr-tools, a random nickname and an avatar drawn on the device from a seed. The key is the account. The profile is published as a kind 0 event.

**My Profile → Backup private key** shows the key as an `nsec1…` string ([NIP-19](https://github.com/nostr-protocol/nips/blob/master/19.md)). **Restore from private key** on another device erases local data, switches the app to that key and its kind 0 profile at once, and asks the relays for the kind 30078 events signed by that key:

- **Boards you own.** The board ids come from the `d` tags, and each board key is derived again from the private key.
- **Boards you joined.** Their keys come from share codes, so they cannot be derived. The app keeps a list of them, `[boardId, secret]` pairs, in one kind 30078 event with `d` = `lik::joined`, encrypted with AES-GCM under `SHA-512(privateKeyHex + "::lik::joined")`. It republishes the list when you join or delete a joined board, and at start when you have joined boards. Restore decrypts the list and opens those boards.

For each board, restore takes the latest snapshot on the relays and merges in your own latest snapshot, so the counts your key made are not lost.

> Use a key that LIK generated. If you paste the `nsec` of a Nostr identity you use elsewhere, LIK publishes its own kind 0 profile for that key and replaces your profile metadata on the relays it uses.

### Board key and share code

Each board has one symmetric secret:

```text
secret     = hex( SHA-512( ownerPrivateKeyHex + "::" + boardId ) )
AES key    = SHA-256( secret bytes )      -> AES-256-GCM, random 12-byte IV
payload    = base64( IV || ciphertext )
share code = lik::<boardId>::<secret>     <- this is what the QR code holds
```

The secret is never published to a relay. It leaves the device only inside the share code that you hand to someone. Because it is derived from the owner's private key and the board id, the owner can rebuild it from the `nsec` alone. That is why restore needs no server-side index.

LIK does not use NIP-04 or NIP-44 here. A board is a group, so its members share one key.

### Events

| Purpose | Kind | Tag | Signed by | Content |
| --- | --- | --- | --- | --- |
| Profile | 0 | none | each user | Plain JSON: `name`, `picture` (the generated avatar), `about`, `avatarSeed` |
| Board metadata | 30078 | `d` = `lik::brd::<boardId>` | the owner | Encrypted JSON: `id`, `name`, `owner`, `editors`, `participants` |
| Board state | 30078 | `d` = `lik::crdt::<boardId>` | the owner and each editor | Encrypted CRDT snapshot: categories, counters, activity log |
| Joined boards | 30078 | `d` = `lik::joined` | each user | `[boardId, secret]` pairs, encrypted with a key derived from the user's private key |
| Join request | 1 | `t` = `lik::sb-join-req::<boardId>` | the person joining | Encrypted JSON: `{ "t": "join-request", "id": "<boardId>" }` |

Kind 30078 is the addressable "application data" kind from NIP-78. A relay keeps one such event per author and `d` tag, so each editor's new snapshot replaces the previous one and storage does not grow with the number of taps.

### Sync and merge

A change is applied to the local state, saved to IndexedDB, encrypted and published as that editor's snapshot. Publishes are debounced by 0.5 s, so a burst of taps becomes one event. Other devices subscribe to the snapshots of every editor of the board and merge each one they receive. A device also republishes its snapshot when a board is opened and when the app returns to the foreground, so the others catch up.

The merge is in `src/crdt.ts`:

- **Scores.** For each category, participant and editor there are two counts that only grow: ups (`P`) and downs (`N`). An editor's counts are stored under `<participantId>:<editor>`, where `<editor>` is the first 8 hex characters of the editor's public key, and only that editor's device increments them. Merging takes the larger value of each editor's count, so taps made at the same moment on different phones all count.
- **Totals and boards from older versions.** Next to the editor counts, `P[participantId]` and `N[participantId]` hold the totals, the only numbers the UI reads. A total is a legacy part plus the sum of the editor counts. The legacy part is what a board counted before per-editor counters: in a snapshot from an older version it is the whole total, so every existing board shows the same scores after the update. Merging takes the larger legacy part, never the sum, and then sets total = legacy part + editor counts. Devices reach the same scores whatever order the snapshots arrive in.
- **Mixed versions.** Older versions read and write only the totals, merge every key by the larger value and keep the editor counts they receive, so they show the newest total they have seen. A tap on an older version raises the total, and newer versions count it as legacy part. While one board has both versions, an older version can show a lower score for a few seconds after taps made at the same moment on two newer phones, until one of them publishes the merged state; a tap made on the older version in that moment can be lost.
- **Category name, visibility and order.** Last writer wins, by timestamp. Deleting a category hides it.
- **Stars.** A hidden twin of the category (`<categoryKey>::prio`) with the same counters. Starring taps the twin's counters until the starred participant has 1 and everyone else 0.
- **Activity log.** Union by entry id, with the newest 100 entries kept. Fast taps are logged as one `+N` entry.
- **Clock.** Last-writer-wins needs comparable clocks, so the app measures its offset from worldtimeapi.org and falls back to the device clock when that request fails.

### Access control

- **Reading** takes the share code.
- **Writing** takes the owner's approval. The owner's app adds your public key to `editors` in the board metadata. After joining, a client follows board metadata only from the owner's key and merges snapshots only from keys on that list, so a snapshot from anyone else is ignored.
- **Participants** are part of the board metadata, so only the owner changes them.

Joining goes like this:

1. The owner passes the share code to someone, as a QR code or as text.
2. The joining app publishes an encrypted join request, downloads the board metadata and the latest snapshots and decrypts them. The board is now readable and updates live.
3. The owner's app decrypts the request, which shows that the sender holds the share code, and displays the sender's nickname and avatar. **Approve** adds the sender's key to `editors` and republishes the metadata.
4. The other clients receive the new metadata and start merging snapshots signed by the new editor.

Relays enforce none of this. The apps do.

### Delivery

Some relays answer OK and store nothing, so LIK does not trust the answer. After publishing, the app reads the event back from each relay and counts a change as sent once two relays return it. Until then the indicator says "Sending" and then "Not sent", unsent tiles get a dot, and the app republishes every 10 seconds. **Send again** in the sync sheet opens fresh connections and republishes at once.

Subscriptions are opened per relay and reopen with a backoff from 0.5 to 60 seconds. Sockets are replaced when the app has spent more than 15 seconds in the background or the network has changed.

### Relays

The default list is `RELAYS` in `src/nostr.ts`: six public relays that accept kinds 0, 1 and 30078 from new keys, survive bursts of publishes and return the latest event on a fresh connection. To use other relays, edit that array and rebuild. `node e2e_test/probe.mjs wss://your.relay` checks whether a relay accepts and keeps the events LIK needs.

### What relays can see

| Visible to relays, and to anyone who queries them | Encrypted |
| --- | --- |
| Public keys of owners, editors and people who asked to join | Board name |
| Nickname and avatar from the kind 0 profile | Participants |
| Board ids in the `d` and `t` tags, which keys publish to which board, and when | Categories, scores and stars |
| Size of the encrypted snapshots | Activity log |

Apart from the relay connections, the app makes one other request: every five minutes it asks worldtimeapi.org for the time. The code has no analytics or advertising SDK.

### Known limitations

- A share code is permanent. It holds the board key, the key does not rotate, and the code does not name the owner. Anyone you give it to can read the board from then on and has to be trusted. Approved editors cannot be removed.
- Deleting a board removes it from your device. The encrypted events stay on the relays.
- The private key is stored in IndexedDB on the device with no extra encryption.
- Use one key on one device at a time. Two devices with the same key increment the same editor counts, so taps made on both before they sync count once. The joined boards list is also whole per device: the device that publishes last replaces it.
- Restore brings back a board only when the relays still have both its metadata and a snapshot.
- The relay list is compiled in. There is no relay setting in the app.
- The web build has no service worker, so it is not an installable PWA yet.
- There is no iOS project in the repo. Capacitor can build the same code for iOS.

## Project layout

| Path | What is there |
| --- | --- |
| `src/crdt.ts` | The board CRDT and its merge |
| `src/__tests__/` | Unit tests of the merge (`pnpm test`), with the previous release's `crdt.ts` for compatibility checks |
| `src/nostr.ts` | Relay list and pool, live subscriptions with reconnect, debounced publish, kind 30078 helpers |
| `src/nostrToCRDT.ts` | The glue: board actions, CRDT, encrypted snapshot, relays, and back |
| `src/stores/` | Pinia stores: `user` (key and profile), `scoreboards` (boards, invites, approval), `sync` (delivery status), `profiles`, `backupReminder`, `logNotify` |
| `src/lib/utils.ts` | SHA-256 and SHA-512, canonical JSON, AES-GCM, fair random index |
| `src/lib/idb.ts` | IndexedDB wrapper |
| `src/time-sync.ts` | Clock offset |
| `src/views/`, `src/drawers/`, `src/components/` | Screens and UI. `components/ui` is shadcn-vue |
| `android/` | Capacitor Android project, app id `io.devforth.lik` |
| `build/` | Docker build of the Android release bundle |
| `e2e_test/` | Playwright and relay probe scripts |

Stack: Vue 3, TypeScript, Vite, Pinia, Tailwind CSS, Reka UI, Vaul, nostr-tools, Capacitor 8, Web Crypto, IndexedDB.

## Build from source

Requirements:

- Node.js 24. `nvm use` reads `.nvmrc`, and `package.json` enforces the version.
- pnpm through Corepack. `corepack enable` takes the version from `package.json`.

### Web

```bash
pnpm install
pnpm dev       # dev server, http://localhost:5173 by default
pnpm build     # type check, then production build into dist/
pnpm preview   # serve the production build locally
```

`VITE_RELAY_DEBOUNCE_SEC` changes the publish debounce (default `0.5`).

### Android

The Android project targets SDK 36 (Android 16) and runs on Android 7.0 and newer (min SDK 24).

Option A, Android Studio:

```bash
pnpm build
pnpm exec cap sync android
```

Then open `android/` in Android Studio with JDK 21 and run the app on a device or an emulator.

Option B, release bundle in Docker:

```bash
build/build.sh                    # unsigned .aab in dist-android/
AAB_PASS=xxxxxx build/build.sh    # also signs it with build/my-release-key.jks
```

This needs Docker with BuildKit. Signing also needs a JDK on the host for `keytool` and `jarsigner`. An `.aab` is what Play Console takes. To run the app on a device, use option A.

Notes for a release:

- `build/my-release-key.jks` is your upload keystore. It is git-ignored: keep a backup of the file and of the password. The store password and the key password must be the same.
- Play Console rejects an unsigned bundle ("All uploaded bundles must be signed").
- If the keystore or its password is lost: Play Console → App integrity → request an upload key reset.
- `versionName` and `versionCode` come from `version` in `package.json`.
- `pnpm gen-icon` regenerates the launcher icons from `assets/icon.png`.
- To publish a fork, set your own app id: `appId` in `capacitor.config.ts` and `applicationId` in `android/app/build.gradle`.

### Scripts for checking sync

`pnpm test` runs the unit tests of the CRDT merge in `src/__tests__/`, including how the previous release merges new snapshots. `e2e_test/` has Playwright scripts that run the real flows against a served build (two devices, offline taps, unreachable relays, slow network) and scripts that probe relays. See [`e2e_test/README.md`](e2e_test/README.md).

## Contributing

Issues and pull requests are welcome: [github.com/devforth/lik/issues](https://github.com/devforth/lik/issues). Keep a pull request to one change, and say why you made it and how you tested it.

[`AGENTS.md`](AGENTS.md) has the rules for anyone, human or coding agent, who changes the code: fix the reproduced root cause only, no premature optimization, keep the codebase small.

Good places to start are the items under [Known limitations](#known-limitations).

If LIK is useful to you, as an app or as a reference, a star helps other people find it.

## License

MIT. Copyright (c) 2025 Devforth.io. See [`LICENSE`](LICENSE).

Google Play and the Google Play logo are trademarks of Google LLC.
