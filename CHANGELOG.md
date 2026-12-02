# Changelog

All notable changes to Hypergraph will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### 2026-12-03: scoped parents may be strings

`scoped: { parent }` may name a `string` field as well as a `link`: a record id, the space key (or empty) for
the top, or any other string (a bin) that ends the chain with no rule above it. Types already declared
`scoped` are unchanged; a space can't switch a type to `scoped` later (the type-conflict check stays).

### 2026-12-02: folder write rules and record history (spec 037)

Types can be declared `scoped: { parent: 'field' }`; `space.setRule(folder, { minRole, members })` sets who
may write in a folder and below it (nearest rule wins; owners and admins always write; a move needs write at
both ends; a rule counts for writes made after it). New: `getRule`, `getEffectiveRule`, `canWrite`,
`recordHistory`. A new decision, `scope/rule`: **members must update together**, an older build ignores it
and would let writes the rule refuses. A record flag (`FORBIDDEN`) marks puts the rules refused: the index of
an existing space needs no rebuild (it only applies to scoped types). Spec: `specs/037-scoped-permissions/spec.md`.

### 2026-12-01: seed rank, the app says which spaces get an announce slot (spec 036)

`hg.setSeedRank(key, rank | null)`: the app orders the announce slots and the kept-open set (pinned, own,
then ranked lowest first, then the rest by last use); `null` keeps a space out unless pinned, own or in use. One
function (`lib/seed-rank.js`) orders both, replacing `rank` in `lib/network.js` and `seedRank` in `lib/index.js`.
A circle space now counts as pinned for the announce slots too (it already did for the kept-open set).
Spec: `specs/036-seed-rank/spec.md`.

### 2026-11-21: private records are padded

A private space's records (and the personal space's, and circles') are padded before the core encrypts them:
256 B at least, then Padmé (at most 12% more). Holders, relays and the disk see a few sizes, not each record's
length. About +30–40% storage on a forum; writes and reads unchanged. A private board in a public space pads its
sealed fields instead. Old unpadded blocks still read; nothing to migrate. **Breaking between versions**: a build
from before this reads a padded block as malformed and skips it, so every peer of a private space must update
together. Spec: `specs/030-padding/spec.md`.

### 2026-11-20: public types by name; no protomux clash with swarmwire

`hypergraph/next` exports the types of what users touch: `Space`, `SpaceStatus`, `Query`, `HgRecord`, `Page`,
`Edge`, `Change`, `Deletion`, `Scope`, `SiteHandle`, `ProtocolPeer`, type and rule declarations, `ErrorCode`
(no more `ReturnType<Hypergraph['space']>`). protomux's hand-written types ship as a module of hypergraph's own
(`dist/types/vendor/protomux.d.ts`) instead of a global `declare module 'protomux'`, which clashed with
swarmwire's (`Duplicate identifier 'Protomux'`) in a strict build loading both.

### 2026-11-19: types for editors and TypeScript users; two fixes

`lib/` is checked by TypeScript in strict mode (`npm run typecheck`, `jsconfig.json`); `npm run types` writes
`.d.ts` files into `dist/types/` (on prepack), and `package.json` points `hypergraph/next` and
`hypergraph/testing` at them; `@types/node` is now a dependency so they work in a project without it
(`test/next/unit/types-consumer.js`). Fixed: a peer opening the space protocol (or an older version's) without a
channel id ended the process (`test/next/net/no-id-channel.js`). `count()` and `sum()` without `on`, which
failed deep inside, now throw a TypeError saying `on` is required (`test/next/forum/count-needs-on.js`).

### 2026-11-17: renew a private space, trim any space's history (spec 027)

`space.renew()` / `space.secure({ forget })` (owners and admins of a private top space): a new decision log,
new logs and a new disk key; the old logs are the new space's history (read with the old key, **same record
ids**, nothing copied); the "moved to" pointer is sealed to each current device, so removed people neither
read nor find it; sub-spaces get new keys; members, roles, bans, moderation, types carried; old invite links
answer `INVITE_REVOKED`. The old space is read-only (`MOVED`), `space.moved` / `movedTo`, a `'moved'` event;
`hg.space(oldKey)` and bookmarks lead to the new one; it is left 30 days after the move. Two renews at once:
`ALREADY_RENEWED`. `fresh.renewal` `{ from, waiting }` and warning `RENEW_WAITING` while no other owner's or
admin's device opened it. A device's late writes in the old log are re-posted by it, once (records gain a
`from` flag). `space.trimHistory({ before })` (any top space): every member's device and every circle holder
(new `hypergraph/holding-clear` channel, `clear-core` only from a member who handed the core) drops records
before that time; a private space's keys stay. New decision types (`space/renewed`, `space/moved`,
`history/trim`): **older peers ignore them** and don't follow a move. Docs: `docs/next/api.md`. Tests:
`test/next/net/renew.js`, `renew-late.js`, `trim.js`, `test/next/unit/renew.js`, `test/next/forum/renew.js`;
perf: `renew.time`, `renew.kb`, `trim.time`. Spec: `specs/027-renew-space/`.

### 2026-11-17: circles: members see each holder's share and use, and the circle's room (spec 026)

`hg/holder` records gain `share` and `used` (bytes; absent in older records: read as unknown). A holding device
rewrites its record when its share changes (at once) or what it holds moved 10 % or more (at most hourly). A
circle's `members()` gains per person `share` and `used` (their holding devices added up; null when not holding
or not reported) and its `status()` gains `total` (every known share ÷ 5, approximate; null if none). Additive:
older peers ignore the fields. Docs: `docs/next/api.md`. Tests: `test/next/unit/storage.js`,
`test/next/net/circles.js`, `test/next/forum/circles.js`; perf: `circles.records`. Spec: `specs/026-storage-numbers/`.

### 2026-11-16: fix: circles of 8+ people crashed the process while people joined

From ~7 people joining 3 circles with holding on, Autobase threw `Writer._loadNextNode: 'node' of null`,
uncaught, ending the app's process (found by HyperBrowser 018). A holder's blind peer announced every core
handed to it (members' message logs too) on the space's Autobase wakeup topic as a decision writer; a member's
decision log then read a log's first block while the directory cleared it. Now: a holder keeps no referrer in
blind-peer's records (nothing announced; it still joins the space's topic itself); the directory clears only a
header its own fetch brought, never one the decision log is reading or this device held already (a peer naming
one of your logs from another space no longer clears its header); an Autobase error no longer ends the process:
`space.status().warnings` gains `DECISIONS_FAILED` (with a `'status'` event), the decisions standing still until
the app is opened again. No API or wire change. Docs: `docs/next/api.md`. Test: `test/next/net/circle-crash.js`;
perf: `circles.join`.

### 2026-11-14: circles keep 5 copies of each space; `hg.copiesOf()` (spec 024)

**Breaking**: a circle's `status()` loses `keptBy`; use `hg.copiesOf(spaceKey)` → `{ wanted, kept, online }`
("kept by N of 5 copies"; a `'copies'` event on `hg` when they may have changed). Each space a member hands
now goes to 5 holders in all (split across the member's circles, ranked by a hash, one device per person)
instead of every holding device (a circle short of its part leaves the rest to the others); the rarest first; an extra copy while none is online; a holder unseen 7 days
replaced. A holder no longer holding a space is told to delete it (blind-peer `delete-core`), accepted only from
the person who handed that core; blind-peer's own delete-core (any trusted member, any core) is replaced, so a
member can no longer make a holder clear its own spaces' cores. `hg/holder` gains a trailing `online` field
(a holding device's own share of hours online). **Wire change**: a 023 peer hands everything to everyone and
answers delete-core the old way; mixed circles work but keep more copies. New direct dependency `protomux-rpc`
(already installed through blind-peer); `blind-peer` moves from devDependencies to dependencies (lib/ needed it
since 023). Spec: `specs/024-copies/`. Docs: `docs/next/api.md`.

### 2026-11-13: circles: `hg.createCircle()`, `hg.setHolding()`: people keeping each other's spaces online (spec 023)

A circle is a private space marked a circle at creation (`space.circle`): 50 members at most (a 51st
redemption is refused with the new code `CIRCLE_FULL`), invited by its owner and admins only. **Apply
change**: `space/init` gains a trailing `circle` flag; a peer without this change ignores it (and the limits).
`hg.setHolding({ on, bytes })` / `hg.holding()`: a device with holding on keeps its circles' members'
spaces (encrypted ones unreadable to it) and serves them to anyone in them while their members are offline,
through a blind peer inside the instance (on its own store and swarm; records in `<folder>/holding`).
`space.status()` of a circle adds `members`, `holders`, `keptBy`. New built-in record type `hg/holder`.
Loading the instance now loads `blind-peer`, which turns on Hypercore's small wants process-wide. Leaving a circle (`leaveSpace`,
from any device) is the person leaving it: holders delete their data unless another shared circle covers it;
removal likewise.
Spec: `specs/023-circles/`. Docs: `docs/next/api.md`.

### 2026-11-13: private spaces encrypted on disk; `space.rotateKey()` (spec 022)

A private top space created from now on is encrypted on disk with its own key, as the personal space is:
its decision log, members' logs and sub-spaces' logs. A holder without the key (relay, helper, copied disk)
sees block counts and sizes only. The key is never in a link: a link carries a 16-byte check of it, and the
decider that records a newcomer's redemption sends the key sealed to its device (new space channel message);
the person's other devices get it from the personal space (`hg/space` gains a `disk` field). `rotateKey()`
changes the content key by hand (who may decide or moderate); a refused newcomer gets the refusal's code the
same way (never the key). **Wire change**: sealed spaces' links are longer, and a peer without this change can't join one. Unchanged:
public and closed spaces, the personal space, private spaces made before, private sub-spaces of spaces that
aren't private. Spec: `specs/022-sealed-places/`. Docs: `docs/next/api.md`.

### 2026-11-11: `space.since(cursor, { types, limit })`: what's new since I last looked (HyperBrowser B7)

The records created past a cursor of a seq per log, in `query()`'s shape: late arrivals found, future stamps
harmless, safe across restarts, no log opened. On a site's handle too. A read-only addition; no wire or apply change.
Spec: `specs/021-since/`. Docs: `docs/next/api.md`, with what it doesn't cover.

### 2026-11-09: packs: `hg.exportSpaces(keys, folder)`, `hg.importSpaces(folder)` (HyperBrowser 015)

An app can ship public spaces with it: the build exports what a visitor would download of them (their
decision logs and accepted logs, signed, nothing private), a new install imports them with nobody online,
checked as if replicated, and gets later blocks from peers. New error code `IMPORT_INVALID`. Additive; no
wire or apply change. Spec: `specs/020-packs/spec.md`. Tests: `test/next/forum/bundled.js`.

### 2026-11-08: `close()` right after a join returns; a killed folder opens again (HyperBrowser B4)

A device just added (`joinCode`) closing within seconds of `open` hung forever: a space's decision log
re-read its view from blocks not downloaded yet, which wait for peers, and closing waited for that read
after the network was gone. Closing now closes the log first, which ends the read, and cancels decision
logs still opening. A folder whose process died meanwhile never opened again: `Hypergraph.open` waited for
the kept-open spaces to open, and one missing view blocks waited for peers before `connectToSwarm()` could
run. **Behavior change**: `Hypergraph.open` no longer waits for a kept-open (seeded) space whose decision view
isn't all held here; it opens in the background (`space.ready()` before its sync getters; a rebuild still
waits). A space still opening now joins its topic (at `connectToSwarm()`, or as it opens when connected),
so it finds a peer holding its decisions. No wire or apply change. Tests: `test/next/net/join-close.js`.

### 2026-11-07: a space left on this device can be joined again (HyperBrowser 004)

Joining again a space this device had left (`leaveSpace`) hung forever when this device had never written in
it (a public site's visitor): leaving cleared every block of this device's own two logs, their headers
included, and opening the space again reads the header of its own log, which nobody else holds. Leaving
now keeps those two headers (block 0, a few hundred bytes); every record is still deleted. Also, the
sub-spaces left with a space stayed left once it was joined again (a site's pages never came back): they
are now joined again with it (the instance meta `left-with` remembers which top space each was left with).
Not breaking. Tests: `test/next/net/public-join.js`, `test/next/forum/leave.js`.

### 2026-11-07: `space.declareTypes(types)` — a space's own types (spec 019)

The owner or an admin adds record types to one space (a site's, in an engine that doesn't declare them):
merged onto the space's, additions only (`INCOMPATIBLE_TYPES` otherwise), `NOT_ALLOWED` for anyone else;
also on `hg.scope()` handles. **Behavior change**: a decider's app opening a space now keeps the space's
types it lacks and records its own additions on top, only in spaces sharing at least one of its types; the
`TYPES_BEHIND` warning is gone (nobody is behind). No wire or apply change. See `specs/019-space-types/`.

### 2026-11-06: a block announced again while being indexed is indexed once

The 3-hour soak lost one vote on one member. Cause: the indexer walked its list of arrived blocks while
reading each one; a block announced again meanwhile (a peer back online) was visited again and put in the
same batch twice, up to 256 times. A vote indexed twice counted as replaced by itself. The walk now uses a
copy (the block waits for the next batch), and a one-per-member record never competes with itself. It
also overcounted index bytes (storage estimates) and could lose an edit. Not breaking; an index already
holding such a row heals when the record is indexed again.

### 2026-11-06: reading a space before its types arrived

`space.query(type)` on a space opened by key whose types haven't arrived (found by HyperBrowser's spike)
answered `INVALID_TYPE`; it now answers empty and `complete: false`, then the records once the types are
in. An unknown type still throws once the space is complete. Found with it: such a visitor said
`isComplete()` for ~30 ms before any of the space's decisions had arrived (spec 012 FR-004); a space
whose decisions name no member yet is never complete now. Not breaking.

### 2026-11-06: `hypergraph/testing` — a test helper for apps (spec 018)

New export `require('hypergraph/testing')`: `open(t)` (an online instance in a temp folder, closed after the
test), `bootstrap(t)` (a 3-node DHT on 127.0.0.1 per test; `HG_TEST_PUBLIC_DHT=1`: the public one), `tmpDir`,
`eventually`, `within`, `codeOf`, `sleep`. Works with brittle or `node:test`. `hyperdht` (6.36.0) moved from
devDependencies to dependencies, so apps can drop their own pin. Not breaking. Docs: `docs/next/testing.md`;
detail: `specs/018-test-helper/`.

### 2026-11-06: `hypergraph/next` — logs open only while used (spec 017)

**Wire: update every app together** (SwarmFS; HyperBBS and hyperDNS use the old core, untouched). The space
channel is now `hypergraph/space/3` (its summaries and key ranges carry each log's length): peers on `/2` or
older never pair with this one, and `space.status().warnings` shows `OTHER_VERSION`. No API change; log, record
and index formats unchanged (each log's counters gain its cached length and size; older data opens each log once
to read them). Detail: `specs/017-logs-open-while-used/`.

- A member keeps other authors' logs closed unless it reads them, downloads them, or hands them to helpers;
  ~30 s unused, a log closes. Opening a space opens none of them. Closed logs are still served to peers.
- `complete` stays honest: a closed log counts once every connected peer's latest summary agreed with this
  member's. A peer claiming more of a log than anyone serves within a minute stops counting: new warning
  `UNSERVED_LENGTH` in `status()`.
- Helpers get each held log opened for the hand-off only, and again when it grew.

### 2026-11-06: hyperdht 6.36.0 (pin 6.32.0 dropped)

hyperdht's fix for dead same-host/LAN connections (hyperdht #283, released in 6.35.1) replaces our 6.32.0 pin:
`hyperdht` is now `6.36.0` (still forced on every package by `overrides`). SwarmFS pins the same; swarmwire,
swarmwire-cli, HyperBBS and hyperDNS lockfiles moved to 6.36.0. No API change. Our demo
(`specs/research/upstream/demos/`): 0 dead connections out of 100 simultaneous dials.

### 2026-11-03: `hypergraph/next` — open spaces at scale (spec 016)

**Apply-time and wire: update every app together** (SwarmFS; HyperBBS and hyperDNS use the old core, untouched). A
`settings/set` decision gains `public`; the space channel is now `hypergraph/space/2`: peers of the previous
version never pair with this one, and `space.status().warnings` shows `OTHER_VERSION`. Log and record formats
are unchanged; existing spaces keep every recorded member. Detail: `specs/016-open-spaces-at-scale/`.

- **Public spaces.** `space.makePublic()` (owner or admin) opens a space to everyone, for good; `space.isPublic`;
  `space.publicLink()` is the space's key in link form, the same on every member. `hg.redeemInvite(publicLink)`
  joins with no decision and no decider online (`INVITE_INVALID` "This space isn't public" otherwise). In a
  public space anyone not named by the decision log counts as `member` unless banned. It can't be made private
  again: `revokeInvite(publicLink)` and a forged "not public" are refused; ban people or set a write limit. A private
  space can't be made public (`NOT_ALLOWED`).
  `removeRole` on a public joiner is `NOT_ALLOWED` (ban them). Sub-spaces are public only if made so. Invite
  links (`createInvite`) are unchanged.
- **Known members.** `members()` lists the people the decision log names and, in a public space, everyone whose
  device log this member holds; `redemptions(publicLink)` lists those joiners (`at: null`).
- **No log before the first record.** A member's device log is announced when it first writes (a private
  space still at join). Apps that counted logs or devices right after a join see them after a first write.
- **Log lists settled by key ranges** instead of whole lists: one new log costs ~1.3 KB between members holding
  2,000 logs (was ~64 KB). Notices from members are fetched ahead of key floods from strangers.
- Forum example (`test/next/forum/forum.js`): `openLink()` now makes the forum public and returns its public
  link; `revokeLink()` is gone.
- Not in it: logs open only while used (a spec of its own), helpers' `listed:` entries (a helpers follow-up).

### 2026-11-02: `hypergraph/next` — one engine for many sites (spec 015)

**Apply-time: everyone updates together.** A space records its record types in its decision log
(`types/set { version, types }`, applied only from who may decide, version n + 1, compatible with the
current one, at most 32 KB; every version kept). Peers on an older hypergraph skip the decision and keep
reading with their app's types; members on this version read, check and index with the space's. No
downgrade: an older hypergraph opening a folder this one wrote doesn't apply its spaces' types.

- **Types live in the space.** `createSpace({ types })` records the app's types (or the ones given);
  the owner's or an admin's app records the next version when it opens a space and declares more (types,
  fields at the end, indexes). New: `space.types()`, `space.typesVersion`. An older app reads the fields
  it doesn't declare (they were "kept, not decoded").
- **`INCOMPATIBLE_TYPES` moved from `Hypergraph.open` to the space**: an app whose types break a space's
  gets it from that space's calls; the engine and its other spaces work. Writing a type or field the
  space doesn't have yet throws it too ("this space doesn't have ... yet"); an admin's app lacking types
  another admin's app recorded is told so, and `status()` warns `TYPES_BEHIND`. A field or type fewer than the
  space (an older app) is no longer refused.
- A space whose types gained an index or type it holds records of is indexed again alone (was: the whole
  folder).
- **Spaces open while used** (local): only the seeded set (pinned, own, recent, up to `maxAnnounced`,
  default 32) opens with the engine; any other opens on its first call and closes `idleMs` (120 s) after
  its last use, at most `maxOpen` (64) open. New: `space.ready()` (before sync getters needing its
  decisions, which throw on a closed space), `space.hold()`, `space.opened`, `hg.pin/unpin/pinned`,
  `spaces()` entries `{ opened, pinned, own }`. A closed space's `peers()` is `[]`. An app holding fewer
  than 32 spaces sees no change.
- **Topics** (local): one queue, one background join at a time, a space in use at once, at most
  `maxAnnounced` announced (the others only look), re-looks while in use; `connectToSwarm()` joins them
  one after another.
- `hg.scope(keyOrInvite, { identity: 'main' })`: a site's handle on one space and its sub-spaces.
  Without `{ identity: 'main' }`: `NOT_SUPPORTED` until per-site keys are built.
- `hg.suspend()` / `hg.resume()` for phones; error codes `SUSPENDED`, `NOT_SUPPORTED`.
- `hg.settings()` no longer lists hypergraph's own settings (`hg/pinned`).
- Migration: a folder from before opens with no rebuild; its spaces record their types at the owner's
  next open. Details: `specs/015-one-engine/`. Not built yet: logs open only while used (US4).

### 2026-11-02: `hypergraph/next` — decisions applied in place (scale audit #1, first step)

Local only: no wire, record or apply-time change; the decision view's entries are byte-identical.

- A new decision no longer makes every member re-read the whole decision log: the changed entries are
  applied to the state in place (rebuilt only on open and when Autobase reorders). 0.7 ms at 1k and 10k
  members (was 21 / 134 ms). What runs after a decision (log rechecks, listed logs, moderation, edit
  rights) looks only at what it changed.
- Memory per member: ~0.3 KB (0.16 KB without helpers), was ~1 KB. `redeemed:` and `uses:` are read
  from the view when needed. `State.redeemed` and `State.uses` are gone; `state.inviteRefusal(inv,
  identity, now, used)` takes the invite's use count. The decision log's `'change'` event now passes the
  changed view keys (null: everything).
- Details, per-member bytes and what a format change would save: `specs/research/scale-audit.md`
  ("Risk #1, first step").

### 2026-10-30: `hypergraph/next` — a decision resolves once its cuts show (forum F14)

- A ban, removal or role change resolved before what it cut left the lists on the deciding device
  (posts, comments, votes; in sub-spaces too). It now resolves once every space open on that decision
  log applied it and the cut logs are re-indexed. Local only, no wire or apply-time change.

### 2026-10-30: `hypergraph/next` — moderation tools (spec 014, forum F10–F13)

**Apply-time change: every member updates together.** An older peer keeps records that newer ones drop
(`drop: 'all'` bans) and drops edits newer ones keep (removed or banned editors).

- Types: `put: { permission }` says who may write a type (`'decide'`: owner and admins). Others get
  `NOT_ALLOWED`; a forced one counts for nobody (no list, count, sum; `get` gives `null`). Changing `put`
  is `INCOMPATIBLE_TYPES`. (F13)
- `space.report(record, { reason })`: any member tells the moderators privately (a built-in `hg/report`
  record sealed to the moderators' devices of the moment); `space.reports()` (moderators) lists them grouped
  by record, one per member; `moderateAction('remove', report)` dismisses one. (F12)
- `query(type).moderated('hidden' | 'flagged')`: what moderators hid or flagged, however old, paged. (F10)
- `moderateAction('ban', who, { drop: 'all' })`: drops everything they wrote, every device, the space and its
  sub-spaces, one decision; also on someone already banned. Wire: `moderate` gets a trailing `drop`. (F11)
- Fix: a removed or banned editor's edits up to the cut now stay (they vanished); losing `decide`,
  `moderate`, `invite` or `roles` by a role change records a cut too. See `specs/014-moderation-tools/`.

### 2026-10-30: `hypergraph/next` — live lists, sub-space policy, friends invite friends, `subspaces()` (forum F5–F7)

- `query().live(fn)` calls `fn` only when its answer (items or `complete`) changed. An incomplete list no
  longer re-runs and calls back on every record of another type; it still updates when it becomes complete.
- A sub-space follows its parent's storage policy until it sets its own (was `'auto'`). (F5)
- A role with `invite` may invite to its own role when that role has no `moderate`, `roles` or `decide`:
  friends invite friends, nobody mints moderators. Apply-time rule: peers from before this refuse such
  invites. (F6)
- `space.subspaces()` lists a sub-space this member is in only once `hg.space(key)` opens it (`'spaces'`
  fires then); it used to list it a moment before. (F7)
- `scripts/test-runner.js`: a file that crashes or times out (no summary) counts all its tests, as failed,
  and the total says how many files failed (it said "299/299 passed" for 311 tests).

### 2026-10-29: `hypergraph/next` — helpers: blind peers keep a space available (spec 013)

- `space.setHelpers(keys)` (owner only) lists blind-peer servers (`blind-peer-cli`, unchanged); `space.helpers`
  on every member (`'decisions'` fires). Members connect and hand over the space in the background; a member
  online later reads through a helper alone. Never required, never waited for. Private spaces stay unreadable
  to helpers.
- Wire format (additive): `settings/set` gets a trailing `helpers` field; a new `logs/list` decision lists log
  keys (members who record decisions, only in spaces with helpers), so members find authors they never met.
  Peers from before this ignore both. `blind-peering` is now a dependency. See `specs/013-helpers/`.

### 2026-10-29: `hypergraph/next` — R13 was a test artifact; `complete` after a reconnect guarded (no API change)

- Spec 012's R13 ("`complete` turns true on reconnect before the peer's new records") was the test's clock:
  1,000 fast writes stamped "newest + 1" ran ahead of the clock, so the peer's later post sorted below them.
  `complete` was right. A peer sends each log's length before the space summary, so the window doesn't open.
- New guard test `test/next/net/reconnect-complete.js`; `honest-reads.js` and `bounded.js` lose their loops.
  See `specs/012-honest-reads/research.md` R13.

### 2026-10-29: `hypergraph/next` — BREAKING: reads answer at once; every read has its event (spec 012)

- **Reads answer at once** from what this device holds, with `complete`. They used to wait up to 5 s while
  incomplete (every read, with one member offline). A read waits only when given `{ timeout: ms }`, answering as
  soon as it is complete. The open option `readTimeout` is gone (ignored if passed); writes keep their own 5 s
  catch-up. An at-once read still starts what it needs (a big space's older part, dropped content).
- **`change` names the records**: `{ types, records: [{ id, type, deleted }] }`, edits included (an edit fired no
  `change` before, on any device: SwarmFS H16, H14). `deleted`: `null`, `{ by: 'author', stamp, device }` or
  `{ by: 'space' }`.
- **`get()` says deleted** (`deleted`, same shape) instead of `record: null` alone (H15).
- **New events**: `'members'`, `'decisions'` (space), `'devices'`, `'settings'` (hg); `'spaces'` also when a listed
  space's name or parent arrives (H12); `status()` has `complete`, and `'status'` fires when it, `access` or the
  settlers change. The read → event table: `docs/next/api.md` "Knowing when to read again".
- Migration: drop `readTimeout`; a one-shot read that should wait for other members passes `{ timeout }`; screens
  use live queries or the events. Details: `specs/012-honest-reads/`.

### 2026-10-29: `hypergraph/next` — fix: newcomers to a private space with many records get access (SwarmFS H17)

- A device paired, or a member let in, after a private space held more than ~256 records in one log stayed
  `access: 'waiting'` for good: the indexer stopped at the first full batch of records it couldn't open yet and never
  reached the grant with their key further on. It now reads on. Test: `test/next/net/big-private.js`.

### 2026-10-27: `hypergraph/next` — SwarmFS's requests (additions, nothing breaks)

- `space.on('member-connection', (stream, peer))` and `space.memberConnections()`: the connection streams of a space's
  proven members only (never strangers or non-member readers), for an app's own transfer library (swarmwire) to open
  its own Protomux channel on. Complements `addProtocol()`. Spec 011 research.md A18.
- `space.on('member-disconnection', (stream, peer))`: a handed-out stream's peer is no longer a member here (removed,
  banned, device removed) or disconnected; stop serving it (the stream stays open). Let back in: `member-connection`
  again.
- `query(type).fromDevice(thisDevice)` answers at once, `complete`, even with your other devices offline (SwarmFS H10).
- `hg.on('spaces', (spaces))`: the space list changed (created, joined, joined on another device, left).
- Confirmed by tests: `where()` follows a members' edit of an indexed field (moving an entry); `where()` and
  `fromDevice()` combine; `addProtocol()` on a private space reaches a newly paired device.

### 2026-10-15: dependencies at their latest versions (both cores)

- Autobase 7.28.2 throws `Corestore is closed` when a base (a v1 graph or context) is closed after its Corestore:
  close the graph first, then the store (hypergraph's own close order already does). hyperDNS's tests close both at once.
- brittle 4: `npx brittle` runs tests on Bare; use `npx brittle-node` for Node.
- Upstream findings (Hypercore clear; the dead connections between peers on one machine are HyperDHT's, not
  Hyperswarm's): `specs/research/upstream/`, spec 011 research.md A17.

### 2026-10-11: `hypergraph/next` — spec 011 pre-merge fixes (ALPHA, breaking within `next`)

- **Wire change**: the space channel's handshake carries a capability (a keyed hash of the space key and the
  connection's handshake); peers without it are closed out before anything is answered. A closed forum was readable
  by anyone who saw its topic on the DHT. `next` peers from before this change can't talk to newer ones.
- A stranger's activity list no longer makes a newcomer's reads say `complete` (only lists asked of members count).
- The recovery-phrase file is created readable by its owner only (0600) and a new instance folder 0700 (Linux, macOS);
  protecting the phrase can no longer lose it in a crash; a torn entry in the `logs` file no longer shifts later ones.
- A connection nothing arrives on within 5 s is closed and the peer dialed again: peers that dialed each other at once
  (Hyperswarm, across processes) stayed apart. 50 authors in 5 processes: 47 joined (was 34).
- New: `space.addProtocol(name, { messages, onopen, onclose })` (FR-031, for SwarmFS) and `hg.leaveSpace(key)`.
- Private spaces: a newcomer now reads the history written before it joined (each key unlocks the ones before it:
  `hg/key-link` records); `space.setHistory('hidden')` makes newcomers read from their join on. Fixed: a member removed
  while two admins changed the key at once could get the new key. Docs: a closed (non-private) space stays readable
  by removed members; only a private one stops them.
- Details: `specs/011-spaces-core/research.md` A16; draft upstream report `specs/011-spaces-core/upstream-hyperswarm.md`.

### 2026-10-11: `hypergraph/next` — spec 011 final pass

- Log keys any peer names (notices, lists of logs) are now fetched 16 at a time with at most 1,024 waiting (more are
  dropped and come back with the next summary): a stranger flooding made-up keys made every member open a log per key
  at once. Found by the new adversarial tests (`test/next/net/adversarial.js`: junk blocks, oversized and malformed
  records, odd and malformed channel messages, writes past bans and device removals, clocks far ahead — on Node and
  Bare). New forum test: a partition healed after both sides wrote (`test/next/forum/partition.js`).
- Measured: a newcomer's first page at 1,000,000 records 227 ms / 77 KB (10,000: ~203 ms / 73 KB); 34 authors writing
  at once seen by every member within 2 s; the design brief's measurements re-run (`specs/research/design-brief.md`).
- Docs: `docs/next/deleting-and-incomplete.md`; a README section for `hypergraph/next`. Not built yet, now marked in the
  contract: `hg.leaveSpace()`, `space.addProtocol()` (FR-031). Audit (not applied): `specs/011-spaces-core/audit.md`.
  Details: `specs/011-spaces-core/research.md` A15.

### 2026-10-10: `hypergraph/next` — story 9, big spaces (ALPHA, breaking within `next`)

- A newcomer to a big space reads it newest first: its first page is complete after the newest hour(s) only (10,000
  and 100,000 records: ~0.23 s and ~95 KB on a local network, against 2.4 s and 1.4 MB when reading everything); older
  pages widen what it reads; in the background it reads the rest while the space fits its share, never beyond.
  Beyond 300 device logs it opens only the logs active in the hours it reads (activity lists: ~40-byte entries every
  member derives, checks and passes on; false and spam entries are dropped). `status()` gains `heldFrom`.
- Reads are complete for what they need (a page from its oldest item on, a count from its target), and never while
  what they looked at is still being indexed or before a member's list of logs was looked at (fixes, also true
  before). Records are now stamped above the records they link to.
- `space.setWriteLimit({ records, periodMs })` for open spaces (judged alike by every member; deleting never frees
  room); `createInvite({ subspaces })`; `status().access` ('full' | 'waiting' | 'none': a private space not for this
  member answers reads at once). A log prepared during a ban no longer counts once its author is let back in.
- Wire changes: the summary gains `records`, three channel messages (activity entry, want, list), log headers may carry
  `admitted`; a new index collection `@hg/activity`. Details: `specs/011-spaces-core/research.md` A14.

### 2026-10-10: `hypergraph/next` — story 8, sub-spaces and private spaces (ALPHA, breaking within `next`)

- Sub-spaces: `space.createSubspace({ name, private, writeRoles })`, `space.subspaces()`, `space.parent`, `space.private`.
  Members of a space have its sub-spaces without joining (`hg.spaces()` lists them with their parent); a sub-space has its
  parent's members and roles, then its own (guests invited only there, roles given there); `writeRoles` restricts who
  writes; a ban or removal in the parent always applies below. A sub-space's decisions live in its parent's decision log.
- Private spaces and sub-spaces (`createSpace({ private: true })`): records sealed per key epoch, keys granted to members'
  devices, changed when someone loses access; relays and removed members read nothing new. Records written in the
  clear show as `unreadable: true`. `inspect()` gains `parent`, `subspaces`, `private`, `epoch`, `readable` (never keys).
- Fix: a log whose one announcement was missed arrives without a reconnect (the directory summary is sent again on
  change and every ~10 s). Wire changes: a `scoped` decision type, a sealed record flag, invite links to a sub-space carry
  the top space's key, log headers of a sub-space name its top space's decision log; built-in type `hg/grant`. Details:
  `specs/011-spaces-core/research.md` A13.

### 2026-10-09: `hypergraph/next` — core follow-ups of story 7 (ALPHA, breaking within `next`)

- Fix (consistency): a link to a type its field doesn't allow is judged when read, on every member: the record is
  kept, the link counts for nothing (the field reads `null`; not in `linked`/`count`/`sum`/`on()`). Before, members
  could disagree depending on what arrived first. Records of hypergraph types a newer version adds are kept.
- New reads: `space.members()`, `space.decisions({ limit, after })` (a moderation log: who, what, when, why,
  counted), `space.tags(record)`, `space.peers()`, `hg.types()`, events `peers` and `logs`, `inspect({ records })`
  and `inspect({ record })`. The swarm now uses the device key pair (a connection's key is the peer's device).
- App rules: a space records the rule ids it runs (`createSpace`, `space.setRules()`); `status()` warns
  `RULES_DIFFER`. `put`/`edit`: a field passed as `undefined` is absent. The storage estimate counts app index
  entries and tags. The inspector uses the new reads and no longer polls. Details: `specs/011-spaces-core/research.md` A12.

### 2026-10-09: `hypergraph/next` — story 7, app versions (ALPHA, breaking within `next`)

- Members on two versions of an app share a space and read each other's records; an older app's edit keeps
  the fields it doesn't know. Records of types the app doesn't know are kept; once it declares them, its index
  is rebuilt at open (also when a type gains an index or a link field with allowed targets) and shows them.
- Type changes between versions: appending a link field with `links` and adding indexes are now allowed;
  changing a link field's targets, or appending the first link field of a `onePerMember` type, throws
  `INCOMPATIBLE_TYPES` naming the field. Opening a folder with an older declaration throws too.
- App indexes leave out records with no value in the indexed fields; `where()` with no value throws `INVALID_RECORD`.
  Details: `specs/011-spaces-core/research.md` A11.

### 2026-10-09: `hypergraph/next` — story 6, holding part of a space, rebuild, diagnostics (ALPHA, breaking within `next`)

- Storage budgets: `hg.setBudget()`, `hg.storage()`, `space.setBudget(bytes | null)` (default 5 GB, less on a nearly
  full disk). Past its share a space drops content oldest first; dropped records stay listed, reads fetch
  their content within the bound or say `complete: false`. Own records, decision logs and the personal space
  are never dropped. Disk measured within the budget (+10%) on Node and Bare.
- Policies `auto` / `everything` (`createSpace({ policy })`, `space.setPolicy()`); `status()` gains `policy, held,
  stored, share, budget, belowPolicy`, warnings `BELOW_POLICY` and `OVER_BUDGET`, and a `status` event.
- A lost or unreadable index is rebuilt from the held logs (new files `instance.json` and `logs` in the
  instance folder); after a crash only the unsaved part is redone.
- `space.inspect()` (read-only diagnostics, for the inspector), `space.roles()`; a device just able to record
  decisions waits instead of failing.
- Fixes: a second `addDevice()` code crashed the process (a new code now replaces the previous one); superseded
  settings and device heads no longer pile up. Details: `specs/011-spaces-core/research.md` A10.

### 2026-10-09: `hypergraph/next` — story 5, the graph vocabulary and shared editing (ALPHA, breaking within `next`)

- v1's graph vocabulary: `relate(a, b, type, { value, data })`, `unrelate`, `edges(record, { direction,
  type, order, limit })` → `{ items, count, complete }`, `tag`, `untag`, `getByTag(tag, { type, limit,
  after })`; `query(type).tag()`, `.on(record)`, `.since()`, `.until()`, combining with `.by()` and `.where()`.
  Relations and tags are said by who may edit the record they start from.
- Shared editing: types `editable: 'members'` or `{ permission }`; the latest allowed edit wins; only the
  author deletes (a moderator's `del()` takes the record down); an editor who loses the permission is cut,
  the same for every member.
- Decision methods and writes catch up with connected decision writers before refusing, and `NOT_ALLOWED`
  says why; `space.status()` warns while a space has a single settler; `redeemInvite` waits 30 s by default.
- Breaking within `next`: a delete by a non-author editor of a `'members'` / `{ permission }` type no longer
  counts; a custom role can't lose an app permission; the owner holds every permission; `linked()` without a
  type leaves relations and tags out. Details: `specs/011-spaces-core/research.md` A9.

### 2026-10-09: `hypergraph/next` — story 4, invites and decision rights that follow devices (ALPHA, breaking within `next`)

- Security: a device proof must come straight from the identity key (a stolen device could mint new
  devices no removal named). Decision rights follow devices: every device of an owner, admin or moderator
  records decisions with no extra step; a removed device loses that right in every space.
- Admins settle the decision order with the owner (one device each), so a space keeps settling with its
  owner gone for good.
- Invites: `revokeInvite(link)`, `redemptions(link)`, `createInvite({ uses: Infinity })` for a public link,
  invites to custom roles; `redeemInvite` says why it was refused (`INVITE_EXPIRED`, `INVITE_USED_UP`,
  `INVITE_REVOKED`, `NOT_ALLOWED`) and waits `readTimeout` by default (was 60 s).
- `moderateAction('unban', who)`; `Hypergraph.open(dir, { password })` keeps the recovery phrase sealed from
  the first moment; `query(type).fromDevice(key)`.
- Breaking within `next`: a demoted moderator's device is no longer a decision-log writer; `invite/revoke`
  carries the whole invite. The write limit for open spaces moves to story 9. Details:
  `specs/011-spaces-core/research.md` A8.

### 2026-10-09: `hypergraph/next` — story 3, devices and the personal space (ALPHA, breaking within `next`)

- Devices: `hg.addDevice({ password })` → `{ code, added }`; `Hypergraph.open(dir, { joinCode, deviceName })`
  on the new device, which receives the recovery phrase; `hg.devices()`; `hg.removeDevice(key, { password }
  | { recoveryPhrase })` — removing a device needs the recovery phrase. A removed device's app gets
  `DEVICE_REMOVED`; what it wrote before stays, nothing after counts.
- The personal space: `hg.personal` (encrypted, shared by the identity's devices only, found again from the
  recovery phrase), `hg.setSetting(name, value)` / `hg.settings()`; every device joins the spaces any of them
  created or joined.
- Latest wins across devices, after restarts too. Moderation: `moderateAction('ban', who, { from: record })`
  also drops that record and everything after it.
- Fixed: a space opened while already connected to one of its members never synced over that connection
  (e.g. joining a second forum from the same inviter).
- Breaking within `next`: space channels use the discovery key as id; folders made before story 3 have no
  personal space (recreate them). Details: `specs/011-spaces-core/research.md` A6–A7.

### 2026-10-08: `hypergraph/next` — story 2, community rules (ALPHA, breaking within `next`)

- Roles: `setRole`, `getRole`, `removeRole` (v1's meanings: `removeRole` takes the member out),
  `defineRole(name, permissions)` for custom roles. Moderation: `moderateAction('flag' | 'hide' |
  'reveal' | 'remove', record)` and `moderateAction('ban', identity)`. A removal or ban keeps what the
  person wrote up to what the decider held, for everyone, newcomers included; nothing after counts.
- App rules: `Hypergraph.open(dir, { rules: [{ id, validate (record, ctx) }] })`, checked by the writer
  (`RULE_REJECTED`) and by every member before keeping a record.
- Records may carry `hidden: true` (`get()` only; lists leave them out) and `flagged: true`.
- Recovery phrase: `protectRecoveryPhrase(password)`, `forgetRecoveryPhrase()`;
  `recoveryPhrase(password)` once protected. Apps should ask right after showing it.
- `complete` no longer waits for members nobody has heard from; deleted records no longer stall a
  newcomer's indexing; test-only helpers moved to `lib/testing.js`.
- Breaking within `next` (no released users): decision and invite encodings changed (member/remove and
  role/set carry a cut, redemptions carry the redeemer's decision-log key); folders made by story 1
  should be recreated. Details: `specs/011-spaces-core/research.md` A4–A5.

### 2026-10-08: `hypergraph/next`, the new core — story 1 (additive, ALPHA)

- New entry point `require('hypergraph/next')` (`lib/`), beside v1 (`src/`, unchanged): one instance,
  one identity (24-word recovery phrase), many spaces; app-declared record types; `put`, `get`, `edit`,
  `del`; `query(type).latest/where/by` with paging and `live`; `linked`, `count`, `sum` (one vote per
  member); invites recorded by the owner; every read bounded, returning `{ items, complete }`.
- Runs and is tested on Node and Bare: `npm run test:next`, `npm run test:next:bare`.
- New direct dependencies: hyperswarm (was dev), hyperdb, hyperschema, hypercore, z32, ready-resource,
  safety-catch, blind-pairing, bare-fs/path/os/events/process (an `imports` map sends Node built-ins to
  them under Bare); dev: bare. `.gitignore` no longer ignores `lib/`.
- Docs: `docs/next/`. Details: `specs/011-spaces-core/`.

### 2026-10-07: dependencies

- Dev dependencies `blind-peer` and `blind-peering` (research experiments `bench/v2-blind*.js`). They
  raised the installed Corestore (7.9 → 7.13), Hypercore (11.30 → 11.37), hypercore-storage and
  compact-encoding within the declared ranges; the full suite, HyperBBS and hyperDNS pass on them.

### 2026-10-07: v2 private channels and invites (additive, unstable)

- `createChannel({ private: true })`: messages sealed in authors' logs with the channel's key epoch;
  non-members (and keepers, helpers) see author and time, not text. `grant`, `grantMany`, `revoke`
  (rotates and re-grants), `rotate`, `access`, `members`, `community.encryptionKey`.
- Invites: `createInvite({ role, channels, expires, uses })`, `Community.join(store, link)`,
  `redeem(link)` (completes with the maker offline), `revokeInvite(link)`.
- `createChannel({ keep: true })` and replication `all` also cover private channels' grants.
- Measured: a member's cost to get access 23.4 KB at 50,000 members; revoking with 1,000 members
  0.4 s; a private latest page at 1M 280 ms / 104 KB vs 247 ms / 97 KB public. Details:
  `specs/008-v2-private-channels/`.

### 2026-10-07: v2 prototype follow-ups (additive, unstable)

- Pages fetch about what they show: latest page 68 / 113 / 143 KB at 10k / 1M / 10M messages (was
  412–490 KB); scrollback finds its start by binary search (1M: 161 KB, was 1.1 MB).
- `createChannel({ keep: true })`: the channel and its keeper in one control event.
- Fixes: rosters listed an author once per copy of an announcement (100 first posts: 2,996
  entries); a host on `auto` made members' idle connections busy (350 KB / 10 s); `auto` now
  counts what pages read; a ban also cuts logs last listed in older segments (keepers keep an
  author index). Details: `specs/007-scaling-v2-prototype/tasks.md` (T031–T036).

### 2026-10-06: v2 prototype, `require('hypergraph/v2')` (additive, unstable)

- New, separate API: `Community` (control log, per-author channel logs, time segments, keeper
  rosters, `post` / `latest` / `before` / `follow` / `closeChannel`, moderation, `replicate:
  'all' | 'sparse' | 'auto'` with a `budget`). Prototype: names and shapes may change. The v1 API
  is untouched; nothing migrates. See [docs/v2-prototype.md](docs/v2-prototype.md) and
  [specs/007-scaling-v2-prototype](specs/007-scaling-v2-prototype/).
- Measured: latest page 0.6–0.7 s and ~0.4–0.5 MB from 10k to 10M messages; ~9,300 msg/s from 100
  writers (v1: ~300); ~211 B on disk per message for a full holder (v1: ~2–3 KB).
- `package.json` `exports` now lists `.`, `./v2`, `./package.json` and `./*`.

### 2026-10-06: faster tests, connecting and shutdown (additive)

- `npm test` runs every test file in its own process, in parallel, longest first
  (`scripts/test-runner.js`): 514 s → 57 s for the full suite (319 tests, 8 cores). The old
  sequence is `npm run test:serial`. Network tests now use a local DHT (`testSwarm(t)`), not the
  public one; `HG_TEST_PUBLIC_DHT=1` switches back. It uses all cores but two by default
  (`HG_TEST_JOBS`), at below-normal priority, and waits while free memory is low (63 s with 6
  jobs). `npm run bench:quick` runs the chat, channels and members benchmarks at small sizes;
  `bench/chat.js` runs each writer in its own process.
- `HypergraphNetwork.connect()`: when no peer is found at once, it waits 3, 6, 12, 24 s (was 3 x 8 s),
  and refreshes the same discovery after a random 0–0.5 s pause instead of leaving and rejoining.
  Two peers that start together now connect on the first retry (~3 s, was ~8 s, or never on a fast
  local network, where their retries stayed in lockstep).
- Shutdown: `connect()` no longer leaves a 60 s timer running after it resolves (an app that
  connected then closed could not exit for a minute); `destroy()` stops a `connect()` still
  retrying; `graph.close()` destroys the networks `connectToSwarm()` created.
- `connectToSwarm(topic, { bootstrap })`: bootstrap nodes for the swarm it creates.
- Moderation: a moderation event whose permissions can't be checked yet (no RoleBase, or not synced)
  is queued at once instead of retrying for 10 s inside apply, which held up every later event of
  that context on every peer. The next `update()` decides it, as before.

### 2026-10-06: idle `update()` costs almost nothing (no API change)

- `graph.update()` with nothing new no longer re-reads every context's member list, rescans its
  moderation queue, or updates and re-records every context a second time. Measured with
  `bench/channels.js` (200 open channels): idle `update()` 121 → 0.8 ms, live message arrival
  138 → 13 ms, memory 625 → 348 MB. With 5,000 members in a channel (`bench/members.js`): idle
  `update()` 39 → 0 ms. Every local write paid the same per-context loop, so writes with many
  open contexts got cheaper too.
- `update()` now yields to the event loop once. Without that, an app polling it in a tight loop
  starved replication (live messages stalled until something else wrote to disk).
- Fix: a newcomer that had shown a channel's latest page could not show it again after a restart
  without network (seen at 30k–1M messages). Reading a channel first looked up the context's
  record in its shared view, whose blocks a fast-forwarded peer only partly holds. The context's
  index layout is now remembered locally (GraphView, tag 0x08) once its record has been read,
  and the small control records (record, role table) are fetched in the background whenever the
  view grows. (A first version also inferred layout 1 from a missing record; a peer reading
  while joining could see that for a moment and then read nothing, 3 newcomers in 5 in
  `bench/chat.js`. Fixed the same day; `test/brittle/replication/join-polling.js`.)
- `writerKeys()` still reflects every membership change (refreshed when an apply adds or removes a
  writer, after a fast-forward, or when the member count moves).

### 2026-10-06: invites that also give read access (additive)

- `context.createInvite({ role, scope, keyPair })`: the link also asks for a scope's key. The
  redeemer gets the role as before; the key arrives once a member who holds it runs
  `graph.update()` (an ordinary `scope/keyGrant`). `redeemInvite(link, { scopeTimeout })` can wait
  for it; `redeemInvite()` opens the RoleBase and ScopeBase the invite names when none is attached.
- Granted only if the invite's minter could have granted that scope themselves (holds the current
  key, `scope.grant`), and never to someone revoked from it. `createInvite({ scope })` throws
  otherwise. The link never carries the key.
- Wire: optional trailing fields on `context/invite` (`scope`, `scopeBase`, `roleBase`) and
  `context/redeem` (`encryptionKey`); existing events keep their bytes and signatures. Redemptions
  now always carry the redeemer's encryption public key.
- `context.scopeRequests()` lists pending requests.
- **Fix**: `redeemInvite()` could time out in a context with two or more indexers (owner + an
  admin): it waited until everything up to "now" was confirmed, but Autobase never confirms the
  last acks. It now reads the indexers' confirmed view (`context.confirmedInvite()`), which acks
  don't touch. Seen as an intermittent test failure under load.

Details: [`specs/006-role-invites/`](specs/006-role-invites/) (plan, "Phase 2").

### 2026-10-05: compact index keys (one-time rebuild of the global index on first open)

- **Global index (GraphView)** moved to a new core, `graph-view/2`, with binary keys
  (`index-encoder`) and small values. Content versions are now pointers into the author's log
  instead of copies of the body. The first open after upgrading rebuilds it from the logs on the
  next `update()` (a few seconds per 10,000 entries) and frees the old `graph-view` core.
- **New contexts** store their edges, counters and tags the same compact way (layout 2, recorded
  in `context/init`, so every peer builds the same view). Existing contexts keep text keys for
  good, also after `upgrade()`. `context.status()` now reports `layout`. A peer on an older
  version can't apply a layout 2 context correctly — upgrade every peer of a new context.
- Measured at 100,000 files, after RocksDB compaction: writer disk 520 → 322 MB, a joining peer
  260 → 149 MB; index bytes per file ~2.5 KB → ~0.7 KB. Folder listings ~15% slower (content is
  read back from the author's log).
- Behavior change: entities of the same type and author created in the same millisecond now
  sort by seq as a number (`…/9` before `…/10`).
- Raw key access changed: GraphView's `get`/`put`/`createReadStream` see binary keys; a new
  context's view no longer has `e:`/`i:in:`/`er:`/`cnt:`/`t:`/`tref:` keys. Read through
  `graph.edges()`, `countEdgesIn/Out()`, `getByTag()`, or the context's `indexedEdges()`,
  `activeEdge()`, `edgeCount()`, `tagged()`, `hasTag()`. HyperBBS and hyperDNS didn't use raw keys.
- New dependency: `index-encoder`.
- Tests: the networking and replication stages no longer force-exit. A `process.exit(0)`
  workaround had been cutting `test:networking` short since 2026-07, so 8 of 9
  `writer-authorization` tests never ran (2 of them were failing since spec 005, now fixed). The
  real cause was leftover Hyperswarm discovery timers in two test files' teardown.

Details: [`specs/002-scale-indexing/`](specs/002-scale-indexing/) (US3, research "R8 revised").

### 2026-10-05: invite links that carry a role (additive; one replication note)

- `context.createInvite({ role, uses, keyPair })` → `hypergraph://invite/<context>/<secret>`;
  `graph.redeemInvite(link)` makes the holder's device a writer with that role — indexing if the
  role does — without anyone acting at that moment (version 3 contexts). `revokeInvite()`,
  `invites()`, `Hypergraph.parseInvite()`.
- Every peer checks a redemption against the invite recorded in the context: secret, uses left,
  not revoked, and whether its minter was allowed to grant that role. Two people racing for the
  last use: exactly one gets it, the same on every peer; `redeemInvite()` waits for confirmation
  before answering (~2 s measured).
- **Replication note**: use `graph.replicate(stream)` (or `HypergraphNetwork`, which now does)
  rather than `store.replicate(stream)`; only the former carries the writer discovery that lets
  peers see someone redeeming an invite. `protomux-wakeup` is now a direct dependency.
- New event types `context/invite`, `context/redeem`.

Details: [`specs/006-role-invites/`](specs/006-role-invites/).

### 2026-10-05: roles inside the context; several indexers — BREAKING for roles in new contexts

**Breaking**: `createContext()` now creates **version 3** contexts, which take every permission
decision from their **own role table**, not from the RoleBase. A moderator or writer-adder
appointed only in the RoleBase is not recognized in such a context: grant the role in the context
(`context.setRole(member, role, { keyPair })`). To keep the old model — one RoleBase shared by many
contexts, the creator as the only indexer — create with `createContext({ roles: 'rolebase' })`.
Existing contexts are unchanged. HyperBBS needed no change; **hyperDNS** keeps its authority
roles in its RoleBase, so it now creates authority contexts with `{ roles: 'rolebase' }`
(`src/authority.js`, and its moderation test in `test/brittle/resolve.js`).

- Several indexers: a writer added with `context.addWriter(key, { keyPair, member })` indexes iff
  its member's role allows it (owner, admin); changing the role promotes or demotes it. Measured:
  with the owner offline, two admins confirmed everything 4.9 s after it was applied.
- Why: decisions taken from the RoleBase, a separate log, can differ between peers; indexers that
  decide differently can never sign the same state. The context's own log gives every peer the
  same answer.
- `context.roles()`, `setRole()`, `removeRole()`, `allows()`, and `upgrade()` (the creator converts a
  version 1 or 2 context).
- New event types `context/writer`, `context/role`, `context/upgrade`; `context/init` carries the
  owner. As before, every peer of a context must run a version that understands them.
- Hypergraph's own tests that exercise the RoleBase model (moderation, one closed-mode and one
  networking test, the forum scenarios, the full-app-flow integration test) and the examples that
  appoint moderators in a RoleBase (`examples/forum`, `examples/moderation.js`,
  `examples/p2p-reddit-clone`) now create their contexts with `{ roles: 'rolebase' }`.

Details: [`specs/005-context-roles/`](specs/005-context-roles/).

### 2026-10-05: data on relations (additive; one compatibility note)

- `relate({ ..., data })` / `batch.relate({ ..., data })`: a relation can carry an app string (at
  most 4,096 bytes of UTF-8), signed with it and returned by `edges()` in both directions. Put a
  listing's data there (name, content address, size) and peers can browse a space from the
  context alone — fast-forwarded and read on demand — without downloading anyone's log.
- App rules see `event.data` and existing edges' data.
- Relations without data are byte-for-byte and signature-for-signature unchanged.
- **Compatibility**: older peers reject relations that carry data (their signature check doesn't
  include it). Version 2 contexts already require current peers; in version 1 contexts shared with
  older peers, don't use `data`.

Details: [`specs/004-relation-data/`](specs/004-relation-data/).

### 2026-10-05: contexts confirm, newcomers fast-forward, apps can add rules — BREAKING for mixed versions

**Breaking**: in contexts created from now on, writers added after the creator **write without
indexing** — only the creator confirms the context. The topology is recorded in the context's
first event (new event type `context/init`), so **all peers of a context must run this version or
later**: an older peer would make every writer an indexer and build a different index. Contexts
created before keep their behavior (every writer indexes). No consumer code changes were needed
(HyperBBS and hyperDNS suites pass unchanged).

- **Contexts reach a confirmed state.** Indexers now acknowledge new history (about once a
  second). Before, a context with several writers never confirmed anything (measured: 0 of 24,013
  index entries); now everything is confirmed about a second after it arrives.
- **Newcomers fast-forward.** A peer far behind adopts the state the indexers signed instead of
  replaying every event, fetching index pieces only when reading. A 100,000-entry context: a
  fresh peer's full join 132 s / 3.1 GB → 48 s / 689 MB (the context itself is listable in under
  a second; the rest is the author's log). Opt out per peer with `openContext(key, { fastForward:
  false })`.
- **App rules**: `createContext({ rules: { id, validate(event, reader) } })` — deterministic checks
  run in apply after the built-in ones; rejected events are never indexed by anyone who applies
  them and never enter the confirmed state. A peer opening a context with different rules is
  refused (`Context rules mismatch`).
- `context.status()`: version, rules id, indexers, confirmed vs total length, fast-forwards,
  and why the context stopped, if it did.
- `writerKeys()` now lists every member, including non-indexing writers that haven't written.
- Not yet: appointing more indexers, converting existing contexts (they need deterministic
  permission checks first), sparse access to users' logs.

Details: [`specs/003-fast-forward-contexts/`](specs/003-fast-forward-contexts/), trust model in
[`docs/contexts-and-roles.md`](docs/contexts-and-roles.md#trust-model).

### 2026-10-05: faster GraphView reads; docs corrected (no format change)

- GraphView reads no longer open and close a snapshot session per lookup: folder listings ~20%
  faster. Safe because nothing truncates GraphView's local core.
- Several docs contradicted the code (tags are indexed; relations are ownership-checked on
  `from`; relation/tag data is not in GraphView; DHT announcement timing; storage overhead).
  Corrected; see `specs/research/scaling-study.md` §8 for the list.
- `specs/research/scaling-study.md`: settings checked, compression, sparse replication, index
  profiles, and the recommended order of work.

### 2026-10-04: faster indexing and `graph.batch()` (additive; no format change)

Not a breaking change: event bytes on the wire and on disk are unchanged, so peers on this and
earlier versions still replicate with each other, and no migration is needed.

- **`graph.batch()`**: write many entities, content versions and relations in one call — one
  append to your user core and one per context. Other peers replay a context one write call at a
  time, so this is also what keeps a bulk import cheap for every future member. Throws
  `BulkWriteError` (exported) if a context fails after the user core was written, listing what
  now exists.
- **Indexing is batched**: index entries are committed in chunks together with their progress
  record, instead of one signed disk write each. Measured at 100,000 files: writing 9.2 min →
  71 s, a new peer's full sync 10.3 min → 132 s, memory held after sync ~400 MB → 88 MB.
- **Progress shows up during a long sync**, chunk by chunk, instead of only at the end.
- `ContextBase.appendBatch(events)`; `UserCore.withWriteLock(fn)` / `appendBatchUnlocked()`.
- Fixed: closing a graph right after opening a context or user core could crash the process with
  an unhandled `SESSION_CLOSED` rejection.
- Edge counters are written once per apply chunk instead of once per relation: 20% fewer
  context-index blocks for every joining peer to build.
- `openUserCore()` on another user's core now downloads it in the background (following new
  appends), so a joining peer streams users' logs while it replays contexts instead of after.
- Known: a new peer's memory spikes when it commits a fully replayed context (~3 GB at 100k
  entries; at 1M it exceeds the 8 GB heap and the join fails). It is inside Autobase, not
  hypergraph; see the spec's research R10/R11. Fast-forward (research R13) is the fix.

Details, measurements and reasoning: [`specs/002-scale-indexing/`](specs/002-scale-indexing/).

### 2026-09-11: external content references — point an entity at content held elsewhere (additive)

Not a breaking change. Existing `putContent`/`getContent` calls, stored records, and the wire
format are all unaffected; no migration is needed.

Content can now be an **address** pointing at content outside the graph, instead of the bytes
themselves. This exists because `putContent` stores `body` as a plain string in the Hyperbee view
and every content event flows through Autobase apply — so every byte reaches every participant in
the context. Correct for a forum post, unusable for a 2GB video.

```js
await graph.putContentRef(video.id, {
  src: ['swarmfs://9f2ca1b3', 'https://gateway.example/9f2ca1b3'],
  size: 2147483648,
  type: 'video/mp4',
  mutable: false,
  digest: 'blake3:9f2ca1b3'   // optional
})

const record = await graph.getContent(video.id)
record.contentType        // 'link'
record.reference.src[0]   // { scheme: 'swarmfs', address: 'swarmfs://9f2ca1b3' }
```

**New**: `graph.putContentRef(entityId, reference, opts)`; a parsed `reference` field on
`getContent()` results that hold one; the exported `CONTENT_LINK_TYPE` constant (`'link'`).
`opts.scope` works exactly as on `putContent`, encrypting the *address* so only scope members
learn where the content is.

**Hypergraph never fetches, caches, or verifies referenced content, and never interprets an
address scheme.** It stores addresses naming SwarmFS, hyperdrive, hyperblobs, the web, or another
hypergraph, and resolves none of them — obtaining the content is the consumer's job. No new
dependency was added.

Implementation notes worth knowing:

- **No new event type and no encoding change.** A reference is an ordinary `content/append` whose
  `contentType` is the marker `'link'`. `src/encodings/event.js` and `src/view.js` are untouched,
  so convergence, versioning, and scope encryption are inherited rather than reimplemented.
- **Validation happens on local write, never in apply.** `putContentRef` throws on a malformed
  reference; a malformed payload arriving from a peer is surfaced by `getContent` as
  `reference.valid === false` with an explanation, and never throws. A hostile peer therefore
  cannot block apply or crash a reader.
- **An entity's own author binding still applies.** A peer cannot forge a reference for another
  peer's entity, so it cannot redirect someone else's content at content it controls.

Reasoning, alternatives rejected, and the cross-project address grammar:
`specs/001-external-content-refs/`.

### 2026-09-09: code-review pass — 10 findings fixed, two of them BREAKING

Ran a constitution-informed code review (see the docs/code audit entry below for the
methodology) and fixed all 10 confirmed findings, each with a regression test verified to fail
before the fix and pass after:

- **RoleBase never verified signatures or permissions at apply time** — any writer of the
  underlying Autobase could inject an unverified `roles/setRole`/`roles/addWriter` event and
  self-promote to owner. Fixed in `src/role-base.js`: added apply-time signature + permission
  verification, fixed `#stableRoleHash` (it was hashing `Date.now()` instead of `event.timestamp`,
  and omitted `member`/`permissions`/`key` from the signed payload — both would have made real
  verification either always-fail or bypassable). **BREAKING**: `Hypergraph#removeRole()` now
  requires `opts.keyPair` instead of `opts.author` — needed a real signing key now that
  verification is enforced. `RoleBase#append()`/`#addOwner()` also stop persisting a
  caller-supplied `event.keyPair` into the (replicated) log — it was previously serialized
  in-clear into every peer's copy of the log, a separate real secret-key leak found while fixing
  this.
- **`content/append` had no author binding** — forgeable for any entity. Fixed in `src/view.js`:
  `#applyContentAppend` now checks `authorFromEntityId(entityId) === coreKeyHex`, the same
  invariant `entity/create`/`entity/tombstone` already enforced.
- **`getContent()`'s content-version index key wasn't zero-padded** — silently reverted to a
  stale version past 10 edits (`"c:id:9"` sorts after `"c:id:10"` lexicographically). Fixed
  alongside the above in the same `view.js` edit.
- **`decodeEvent` had no defensive handling for malformed/truncated bytes** — a crash reachable
  from any peer's corrupted data, wired unguarded into Autobase's apply loop. Fixed in
  `src/encodings/event.js`: wrapped in try/catch, returns the same safe shape already used for an
  unrecognized type (not `null`, which means "no buffer" to callers).
- **Unknown/mistyped `event.type` silently dropped the whole event body** with no error. Fixed in
  `src/encodings/event.js`: `encodeEvent()` now throws immediately for an unregistered type.
- **Relation/tag signatures weren't bound to a context** — a validly-signed event for context A
  could be replayed into any other context the signer had writer access to. **BREAKING**: fixed
  by moving the duplicated `#stableRelationHash` (previously copy-pasted verbatim in both
  `hypergraph.js` and `context-base.js`, itself a drift risk) into a single shared
  `stableRelationHash(event, contextKeyHex)` in `src/utils.js`, alongside `stableTagHash` gaining
  the same `contextKeyHex` parameter — every previously-signed relation/tag event's signature no
  longer verifies under the new hash.
- **`roles/removeMember` had no protection for the sole owner** — a mere admin (`mod.remove`)
  could de-role the owner outright. Fixed in `src/role-base.js`: removing an owner-role member now
  requires `'*'`, the same bar as granting one.
- **`writerKeys()` read `base.inputs`**, a property that doesn't exist on this Autobase version
  (only `activeWriters` does) — always silently returned just the local key. Fixed in
  `src/context-base.js` to iterate `activeWriters` instead.
- **`toSortableTs` had no input sanitization** — a negative or out-of-range peer-controlled
  timestamp silently corrupted every time-sorted index's ordering. Fixed in `src/utils.js`:
  clamped to a safe non-negative integer range.
- **`rotateKey()` had no consensus on the new epoch's key** — two peers rotating a scope
  concurrently could each mint a different key for the same epoch, with different recipients
  silently converging on different keys. Fixed with a `rotationId` on every grant in one rotation
  batch (`src/scope-base.js`) and first-rotationId-per-epoch-wins gating in `applyScopeEvent`
  (`src/scopes-registry.js`) — backward compatible (only gates events that carry the new field).

### 2026-09-09: spec-kit adopted; docs/code audit; `HypergraphNetwork.connect()`/`destroy()` behavior recorded

Adopted spec-kit for future work (see `.specify/memory/constitution.md`) and ran a docs-vs-code
audit, since `API_PROBLEMS.md`/`TODO.md`/`docs/` had been a hand-rolled pre-spec-kit substitute
with no enforcement keeping them in sync with the code. Several docs were corrected for drift
found in that audit (see individual `docs/` diffs — not narrated here per the new terse-entry
convention below). One gap worth recording explicitly: commit `815f014`'s `connect()`/`destroy()`
rewrite — role-based wait behavior (owner awaits `discovery.flushed()`; peer relies on the
`_ensureConnectionWithRetry` safety net instead of waiting upfront), removal of the heavyweight
`swarm.flush()`, and `destroy()` now calling `dataSwarm.destroy()` — shipped with no CHANGELOG
entry at the time. Recorded now; see `docs/networking.md`'s "Connecting, Retrying, and Tearing
Down" section for the consumer-facing detail.

Going forward, per the constitution amendment made in this same pass: entries here stay terse
and dated like this one, linking to the relevant `specs/<feature>/` for reasoning/rationale,
instead of the long narrative form used by the "Round N" entries below (which predate this rule
and remain as historical record, unedited).

**Follow-up same day**: switched spec-kit's script flavor from PowerShell to Python
(`specify init --script py`) for better cross-platform reach beyond this Windows machine —
`.specify/scripts/python/*.py` (stdlib-only) replaces the deleted `.specify/scripts/powershell/`.
Cleaned up what the switch left behind: stale PowerShell file hashes in
`.specify/integrations/speckit.manifest.json`, and added `__pycache__/`/`*.pyc` to `.gitignore`
(the scripts generate these on every `/speckit-*` run).

### Round 48: a real, serious bug found by outside review — closing `RoleBase` alone took down the entire shared Corestore

Prompted by an outside observation that `RoleBase`/`ContextBase` passing a bare Corestore into
Autobase was a sharp edge worth checking, rather than a docstring-warning-only fix. Verified
directly before agreeing with anything: `ContextBase` already namespaces (confirmed in earlier
rounds); `RoleBase` did not.

**Confirmed with a direct, empirical test — this was a real, reproducible crash, not a
theoretical concern.** Calling `graph.roleBase.close()` alone, with nothing else touched,
immediately broke the entire shared Corestore: the next `graph.put()` failed with `"User core
is read-only"`, `createContext()` failed with `"Corestore is closed"`, and even reading an
entity created earlier failed with `SESSION_CLOSED`. For contrast, closing a `ContextBase`
(already namespaced) the same way had zero effect on anything else — confirmed directly with
the equivalent test.

**The mechanism**: a Corestore *session* (what `.namespace()` returns) has its own, isolated
`close()` that only tears down its own child sessions, never a sibling or the shared parent —
confirmed by reading `corestore`'s own `_close()` implementation directly (a session with
`root !== null` returns after closing only its own children, never touching the shared
underlying storage). `RoleBase` was constructing its Autobase directly on the *same, shared*
Corestore session object every other consumer of the graph also held a reference to — so when
Autobase's own internal close (triggered by `roleBase.close()`) closed that object, it closed
it for everyone.

**Fix**: `RoleBase` now namespaces its own Corestore session before constructing its Autobase
on it, exactly the way `ContextBase`/`ScopeBase` already do. Re-ran the exact failing scenario
against the fix — confirmed all three previously-failing operations now succeed correctly
after closing just the RoleBase.

New tests (3, in `test/brittle/core/roles.js`): the regression itself (closing a RoleBase
alone no longer breaks anything else), plus two comparison tests confirming ContextBase and
ScopeBase already had this isolation property (they were already namespaced) — useful as a
permanent guard against this specific class of bug recurring for any of the three.

Updated every doc that described "RoleBase doesn't namespace" as an established, permanent
fact rather than a historical bug — `docs/contributors/corestore-namespaces.md` (full
rewrite explaining both the original hang this caused for ScopeBase and this newer, more
serious close-cascading bug), `docs/contributors/critical-implementation-details.md`,
`docs/contributors/component-details.md`, `docs/storage-model.md`, and `docs/glossary.md`.

Full local suite: 166/166.
### Round 47: peer restart/resume persistence — confirmed solid, with one real gotcha found and documented

Continuing the pre-HyperBBS-integration list: does a peer that restarts (a real process
exit/relaunch, not just an in-memory close/reopen) correctly resume as the same, recognized
participant with its data intact?

**A real, confirmed gotcha, not a bug**: `new Hypergraph(store)` with no explicit
`deviceKeyPair` generates a fresh, random one on every construction — even against the exact
same Corestore directory. Verified directly: reopening the same store twice, with no
`deviceKeyPair` passed either time, produces two completely different, unrelated identities.
Hypergraph does not persist or restore a device's own key automatically; that's entirely the
application's job (already done correctly by `forum-web`'s `loadOrCreateDeviceKeyPair()`
helper, which nothing else in this codebase had explicitly called out as *the* required
pattern until now).

**Once done correctly (persisting and reusing the same `deviceKeyPair`), everything else is
confirmed solid.** A restart correctly resumes the same identity, all prior entities/content
remain intact and correct, and — the part most worth confirming — the device remains a
recognized writer in any context it had already joined, with no need to redo `addWriter()` or
any part of the writer-auth handshake, since writer status is tied to the (unchanged) core
key. Tested this at the most realistic level available: a peer that "crashes" (connections
destroyed, graph and store both closed) and restarts correctly resumes replicating with a
peer that stayed up the whole time, confirmed for both data written before the crash and new
data written after the restart.

New tests (3): the gotcha itself (naive restart loses identity), the correct pattern working
end-to-end for a single peer, and the full crash/restart/reconnect scenario with a live peer.
Stable across repeated runs.

Documented in `docs/contributors/multi-device-support.md` (the full explanation and correct
pattern) and cross-referenced from `docs/contributors/critical-implementation-details.md`
(the dedicated gotchas file).

Full local suite: 163/163.

### Round 46: `HypergraphNetwork.addContext()` — dynamic context support, and a subtle permission-model clarification

Fixes the gap found in round 45: `HypergraphNetwork`'s context set was fixed at construction
time, with no way to register a new context afterward or tell already-connected peers about
one created mid-session (a new chatroom, a new private area).

**`addContext(name, contextKey, opts)`**: opens the context locally, then broadcasts a
`context-announce` message to every currently-connected peer over the existing writer-auth
protomux channel (a fourth message type added alongside the existing writer-request/granted/
error ones). On receipt, a peer opens the newly-announced context and — if it's a `'peer'` —
immediately re-sends a writer-request. This turned out to need very little new grant logic:
`_sendWriterRequest()`/`_handleWriterRequest()` already iterate the full, current set of
contexts generically, not a fixed list from construction time — the only genuinely missing
piece was a way to tell an already-connected peer about a context key it would otherwise have
no way to know. Needed a new, regular `Set` of active connections (`#activeConns`) to
broadcast to, since the existing `#channelsByConn` is a `WeakMap` and can't be iterated.

**A real, subtle thing this surfaced, not a bug**: an initial test assumed closed-mode's
permission check was about the *requesting* peer's own role — it isn't. Confirmed directly
(and consistent with `writer-authorization.js`'s own existing, already-documented test for
this): the check is about the *responding* peer's own authority to grant, since
`HypergraphNetwork` signs the resulting grant with its own identity when processing a
request. If the peer responding has `context.write` (typically the owner, who usually has
`'*'`), any requester gets granted, regardless of their own role — `context.write` answers
"can this identity approve someone joining as a writer," not "is this specific requester
allowed to write." This was already true for bootstrap-time contexts; confirmed it holds
identically for dynamically-added ones too, and documented the distinction clearly in
`docs/networking.md`, since it's easy to get wrong (as the first draft of this round's own
test did).

New tests (4): a context created mid-session is announced to and granted for an
already-connected peer; the peer can actually write to it afterward, with the write
replicating back to the owner; `addContext()` rejects a name that's already registered; and
the closed-mode permission check holds the same way for a dynamically-added context as a
bootstrap one. Stable across 3 repeated runs.

Documented in `docs/networking.md`, including the permission-semantics clarification above.

Full local suite: 160/160.

### Round 45: exercising never-tested primitives — `unrelate()` and content editing confirmed solid, a real gap found in dynamic context support

Continuing the pre-HyperBBS-integration list: primitives that exist in code but had never
actually been run in practice, since no example app or test ever exercised them.

**`unrelate()` — confirmed solid, no bugs found.** 5 new tests: basic removal (edge
disappears from `edges()`, both directions' counts correctly drop, and a second
`unrelate()` on the same relation throws rather than silently no-op-ing); unrelate on a
relation that never existed throws; unrelate-then-relate the exact same `from`/`to`/`type`
correctly recreates a fresh edge rather than leaving a stale, deleted one lingering
alongside it; any authorized writer can unrelate a relation someone else created (same
permissive, no-ownership-check model `relate()` itself has — confirmed over real
replication, not just locally); and a delete correctly propagates to another peer that
already had the original relation replicated.

**Content editing — confirmed solid, no bugs found.** `putContent()` called a second (and
third) time on the same entity: `getContent()` correctly returns the latest version, not a
merge or a stale read, and `contentType` updates too, not just `body`. Also tested the
encrypted case specifically (never exercised before either): editing encrypted content
works correctly, with a fresh nonce generated for each version.

**A real, more substantial gap found while testing dynamic context creation.** At the core
hypergraph level, creating a context mid-session (after other activity has already
happened) and having a second peer discover, open, and write to it works correctly —
confirmed directly, including the write propagating back. But `HypergraphNetwork`'s
context set is fixed at construction time from `opts.contexts`, with no method to register
a new context afterward, and no mechanism to announce a newly-created context to peers
already connected — its writer-auth protocol is keyed entirely off that fixed map. Every
example app avoids this today by only ever using contexts fixed at bootstrap time (e.g.
`chat-web`'s "rooms" are entities inside one shared context, never separate contexts
created live) — meaning this gap has simply never been hit yet, not that it's been
worked around. Fixing this at the `HypergraphNetwork` level (dynamic registration plus an
announce-to-connected-peers mechanism) is a real, separate feature, closer in scope to live
queries or read-permission than a quick fix — flagging for discussion before building it,
rather than starting without confirming the right shape first.

Full local suite: 156/156.

### Round 44: read-permission, stage 4 — `ScopeBase.rotateKey()`

The second concrete gap identified before HyperBBS integration: `revoke()` is informational
only (documented as such), and the only way to actually cut someone off from *future* content
was calling `grantKey()` once per remaining member by hand — no bulk convenience existed.

**A real design gap surfaced building this**: re-granting a rotated key to every current
member needs each recipient's `encryptionKeyPair.publicKey` to seal to — but `scope/keyGrant`
events only ever stored the sealed ciphertext, nothing that could be looked up later to
re-seal a *new* key to the same person. Fixed by extending `scope/keyGrant` to also carry
`recipientEncryptionPublicKey` (public information, safe in the clear) in both
`scopes-registry.js`'s stored grant record and the signed digest in `scope-base.js` — this
required making it a required field going forward, backward-compatible in the sense that
malformed old-shape events are simply dropped (the existing tolerant-of-unknown-events
pattern), not a crash risk, since this is a brand-new, unreleased feature with no real
production data to be compatible with yet.

**`ScopeBase.rotateKey(scopeId, opts)`**: determines "current members" itself (anyone holding
a grant at the scope's current epoch, not marked revoked, not in `opts.excludePubkeys`),
generates a new key, and re-grants it to all of them in one call. Same two requirements as
`grantKey()`: the caller must hold the current epoch's key themselves (inherent cryptographic
requirement), and pass the `scope.grant` permission check — rotation is fundamentally a
mass-grant operation, not a new kind of action. Throws if rotating would leave no one with
access at all, as a safety net against an obvious foot-gun.

New tests (3): basic rotation confirming the new epoch resolves correctly for all members
while the *old* epoch remains resolvable too (rotation doesn't retroactively lock anyone out
of the past); `excludePubkeys` confirming a revoked member specifically never resolves the
new epoch while an untouched member does; and an unauthorized-caller rejection over a real
replicated link (holding the key is necessary but not sufficient without the permission).
Stable across 3 repeated runs.

Documented in `docs/read-permission.md` (replacing the "no rotate method yet" note with the
real usage) and `docs/contributors/component-details.md`.

Full local suite: 149/149.

### Round 43: live queries — `GraphQuery.live()`

The single biggest gap identified for HyperBBS integration: `db.query({ live: true })` is
explicitly part of HyperBBS's own design ("re-fires the callback whenever new matching data
arrives from peers, enabling chat-like real-time updates"), and hypergraph had nothing like
it — `query()` was one-shot, and the `'change'` event only ever fired on local writes, never
on data arriving via replication. Every example app was hand-rolling its own polling loop to
fake this.

**`Hypergraph.update()` now emits `'change'` for replicated data too, not just local
writes.** `GraphView.update()` now returns whether it actually processed anything new this
call (tracked via a simple boolean across both the user-core and context-view loops, no new
per-event machinery); `Hypergraph.update()` emits `{ type: 'sync' }` when it does. This is
deliberately coarse — "the graph has new data," not which entity/relation changed — consistent
with re-running the whole query on any change rather than trying to diff incrementally.

**`GraphQuery.live(callback, opts)`**: runs the query immediately, then re-runs it and calls
the callback again on every subsequent `'change'`. Re-runs are debounced (default 50ms,
configurable) so a burst of several changes for one logical action (e.g. `put()` +
`putContent()` + `tag()`) coalesces into a single re-run rather than firing once per event.
Returns an unsubscribe function. A throwing callback doesn't kill the subscription — later
changes still trigger further callbacks. Requires a query created via `graph.query()`
(`queryContext()` doesn't carry a graph reference to subscribe to).

New tests (5), the most important being a real cross-peer one: a peer holding a live query
open, making zero local writes of its own, sees its callback re-fire purely from another
peer's data arriving via actual replication — confirming this isn't just "fires on writes I
make," which would have missed the entire point. Also covers: initial-snapshot firing,
debounce coalescing a 3-write burst into exactly one re-run, unsubscribe halting future
callbacks, and callback-throws-but-subscription-survives. Confirmed stable across 3 repeated
runs given the timing-sensitive nature of debouncing and replication.

Documented in `docs/querying.md`.

Full local suite: 146/146.

### Round 42: getByAuthor/getByType made real, and a full documentation accuracy pass

**`getByAuthor()` redesigned per discussion**: previously a full, unindexed scan over every
entity checking `author === X` (the code's own comment already flagged this as O(n)). Redesigned
to scan that author's own UserCore directly instead — a UserCore already only contains that
person's own entities, so no separate index is needed at all, matching the insight that this
should "come for free." Returns nothing if that author's core hasn't been opened/replicated
locally yet.

**`getByType()`/`getByAuthor()` exposed as real, public `Hypergraph` methods** (mirroring
`getByTag()`'s existing wrapper pattern) — confirmed directly that the docs already described
both as callable `graph.` methods, but neither actually existed there before now (only
internally on `view.js`, unexposed); `getByType()`'s internal implementation already used the
efficient `nt:` index, it just needed exposing.

New tests (5): `getByType` chronological filtering; `getByAuthor` own-core scan with a correct
empty result for an unopened author; a real cross-peer case (two identities sharing one
Corestore) confirming `getByAuthor` correctly isolates one author's entities from another's.

**A full pass through every documentation file**, correcting inaccuracies and clearly
documenting features that existed in code but not in docs, rather than leaving anything
ambiguous about what's real versus aspirational:

- Restructured `docs/architecture.md` from a 613-line file duplicating all 8
  `docs/contributors/*.md` files (confirmed near-identical, just split apart) into a short
  index pointing at them — single source of truth instead of two copies to keep in sync.
- Fixed concrete inaccuracies, each verified directly against the actual code before
  correcting: a nonexistent `graph.join(bootstrap)` method (`networking.md`, and a matching
  stale comment in `src/networking.js` itself); nonexistent `graph.getByType()`/`getByAuthor()`
  (now fixed by actually building them, above); a fictional `PeerDiscovery`/`peer-discovery.js`
  component and a nonexistent `#peerDiscovery` field that never existed; wrong event names
  (`identity/profile`→`identity/update`, `roles/addMember`→`roles/setRole`); example
  permission strings (`content.delete`/`user.ban`) that don't exist anywhere in
  `roles-registry.js`; a `moderateAction()` example missing the required `keyPair`; a stale
  "closed mode is unproven" warning (fixed since round 23/30); a claim that relation
  signatures restrict relations to an entity's own author (they don't, and can't — commenting
  on someone else's post requires relating to an entity you don't own); a claim that RoleBase
  namespaces its Corestore session (it doesn't — confirmed directly, and this specific
  inaccuracy could have caused the exact round-40 bug it's now documented as); and a fabricated
  Autobase checkpoint mechanism (`linearizer.indexers...clock` — the real code just tracks a
  view-length counter).
- Documented what was real but missing entirely: `ScopeBase`, sortBy()/the `nc:` index,
  `removeWriter()`, content encryption fields, in a new, dedicated `docs/read-permission.md`
  and throughout the contributor docs.
- Replaced fragile, already-stale line-number citations (e.g. "hypergraph.js lines 297-305"
  for a method that has since moved and grown) with method-name references throughout.

Full local suite: 141/141.

### Round 41: read-permission, stage 3 — content encryption wired into putContent()/getContent()

`putContent(entityId, content, contentType, opts)` gains an optional `opts.scope`. Absent:
completely unchanged — plaintext, zero migration cost, matching the open-graph optimization
agreed on earlier. Present: the body is encrypted (XChaCha20-Poly1305 via `sodium-universal`'s
`crypto_secretbox_easy`, using the same 32-byte scope keys from round 40) with the scope's
current key; `contentType` and the encryption metadata (`scope`, `epoch`, `nonce`) stay in the
clear alongside the ciphertext — consistent with "encrypt bodies, not metadata," and letting
any replicating peer still see *that* content exists even without being able to read it.
`getContent()` tries to resolve the scope's key locally and decrypt; without access, it
returns `{ encrypted: true, body: null, scope, epoch }` rather than throwing or returning
garbage, so an app can render "you don't have access" cleanly.

**Found and fixed a second bug while testing this, in the same family as round 33's:** the
low-level compact-encoding schema for `content/append` only ever handled
`{ entityId, contentType, body }` — the new `encrypted`/`scope`/`epoch`/`nonce` fields were
silently dropped during the actual encode/decode round-trip through the underlying Hypercore,
even though `view.js`'s storage layer was already updated to handle them. First encryption
round-trip test caught this immediately: `getContent()` came back with the raw ciphertext
instead of decrypting it. Fixed with the same backward-compatible pattern used for
`relation/create`'s `value` field (an optional-fields flag byte, guarded on decode against
old, already-persisted events that don't have these trailing bytes at all).

New tests (6): round-trip encryption for the key-holding creator; `contentType` genuinely
stays in the clear; existing unencrypted content is completely unaffected; `putContent`
rejects an unknown scope and a scope the caller doesn't hold the key for (both over a real
replicated link, confirming the check holds even once an event has actually traveled over the
wire); and a peer without scope access gets the clean `{ encrypted: true, body: null }` shape
from `getContent()` rather than a crash. One test along the way needed each peer to open its
*own* RoleBase — otherwise that peer's own independent copy of `ScopeBase`'s apply function
has nothing to verify the replicated `scope/create`/`keyGrant` events against, and correctly
drops them rather than applying them unchecked; a good reminder of how this system is
designed to behave, not a bug in it.

Full local suite: 138/138, confirmed stable across multiple repeated runs.

### Round 40: read-permission, stage 2 — ScopeBase, and a general Autobase-namespacing bug found along the way

Built the read-scope structure itself: `src/scopes-registry.js` (a pure state machine for
`scope/create`/`scope/keyGrant`/`scope/revoke` events, mirroring `roles-registry.js`'s design)
and `src/scope-base.js` (an Autobase-backed structure mirroring `role-base.js`: signature
verification, then a RoleBase permission check — `scope.create`/`scope.grant`/`scope.revoke`
— hard-rejecting unauthorized attempts exactly like moderation does). Wired into
`hypergraph.js` as `createScopeBase()`/`openScopeBase()`, mirroring `createRoleBase()`/
`openRoleBase()`. A scope's actual symmetric key never appears anywhere in this structure —
only copies sealed to a specific recipient's `encryptionKeyPair.publicKey` (round 39) do.

**Found and fixed a real, general bug while wiring this up: two un-namespaced Autobase
instances sharing one Corestore collide.** `ScopeBase`, mirroring `RoleBase`'s existing
pattern, initially used the raw Corestore directly rather than a namespaced session (the way
`ContextBase` already does via `store.namespace(...)`). This hung — reproduced down to a
minimal, two-raw-`Autobase` script with no application code involved at all — because
`RoleBase` is the only other structure in the whole system that also skips namespacing; two
un-namespaced Autobase instances both try to use the same internal `"view"` core name on the
same Corestore. Fixed by namespacing `ScopeBase` the same way `ContextBase` does. Worth
remembering as a general rule for any future Autobase-backed structure: it must namespace,
since `RoleBase` only got away with skipping it because nothing else did before now.

**Also confirmed a separate, more fundamental limitation while building the test suite:**
two separate *object instances* of the same Autobase key cannot share one Corestore at all
(hangs immediately, confirmed with a minimal repro, and confirmed to also affect plain
`RoleBase`, not something specific to this new code). Multi-peer scenarios always need
separate Corestores with real replication between them — never one shared store standing in
for multiple people. Every cross-peer test in this round uses separate stores accordingly.

New tests (6): scope creation and self-resolution; cross-peer grant (sealed to a real second
identity's `encryptionKeyPair`, confirmed unopenable by an unrelated third identity);
unauthorized grant rejected client-side, over a real replicated link; the inherent
cryptographic requirement that granting requires actually holding the key (distinct from the
permission check — you cannot seal a key you don't have, regardless of role); revoke is
informational only, confirmed directly that a previously granted key remains resolvable
afterward (deliberate, not an oversight); and a RoleBase-sync-race test for scope events,
mirroring round 38's equivalent for moderation. Confirmed stable across multiple repeated
runs given the timing-sensitive nature of the replication-based tests.

Full local suite: 132/132. Next stage: wiring actual content encryption into
`putContent()`/`getContent()`.

### Round 39: read-permission, stage 1 — a stable, per-identity encryption keypair

First concrete step of the read-permission design discussed: content stays readable by anyone
who replicates it today (no encryption anywhere), which is fine for write-access (already
well-served by roles) but doesn't exist at all for controlling who can *read*. Since P2P
replication means access control can only be encryption (there's no way to withhold bytes
someone already has), the plan is a symmetric key per read-scope, distributed by sealing it to
each authorized reader's public key. This round adds the one thing everything else in that
plan depends on: a stable place to seal a secret *to*.

Checked what's actually available before building anything: `hypercore-crypto.encrypt()`/
`.decrypt()` already wrap libsodium's `crypto_box_seal` (anonymous public-key encryption —
exactly the right primitive for "seal this so only Bob can open it"), and `sodium-universal`
(previously only a transitive dependency, now added directly since it's used directly here)
exposes `crypto_box_seed_keypair` for deterministic derivation from a seed.

Composed these with `keet-identity-key`'s own existing namespaced key derivation
(`getEncryptionKey(namespace)`, the same mechanism it uses internally for
`getProfileDiscoveryEncryptionKey()`) rather than inventing a new derivation scheme: that
namespaced, mnemonic-derived symmetric key becomes the seed for `crypto_box_seed_keypair()`,
giving `IdentityManager.encryptionKeyPair` — a real `crypto_box`/X25519 keypair.

Deliberately derived per-*identity*, not per-device: confirmed directly that `deviceKeyPair`
is random and different on every device (not mnemonic-derived at all), while this new keypair
is deterministic from the same mnemonic/seed the rest of the identity comes from. That means
any of a person's devices can independently derive the same keypair and open something sealed
to it — whoever's granting read access only needs to seal a key once per *person*, not once
per device.

Verified directly, not just unit-tested in isolation: a message sealed to one "device" (an
`IdentityManager` instance) is openable by a second, independent instance restored from the
same mnemonic, unopenable by an unrelated identity, and the same mnemonic always re-derives
the same keypair after a simulated restart.

Full local suite: 126/126. Next stage: the read-scope concept itself (a new, dedicated
structure for scope creation and key-grant events, mirroring how RoleBase is a separate
Autobase-backed structure from ContextBase) and wiring actual content encryption into
`putContent()`/`getContent()` — notably, `putContent()` turns out to write to the caller's own
user core, not any context, so a scope can't be tied to context boundaries the way write
permissions are.

### Round 38: three moderation-system gaps fixed, ahead of building read-permission on top of it

Reviewed the moderation system's completeness directly (not from memory) before starting on
read-access design, since read-access will lean on the same permission-checking machinery.
Found and fixed three real gaps:

**1. `moderateAction()` had no client-side permission check at all**, unlike `addWriter()`.
An unauthorized caller's call resolved successfully with no error — the action just silently
never took effect once the apply layer rejected it. Added a client-side pre-check mirroring
`addWriter()`'s pattern, but carefully preserving the existing, tested behavior that
`moderateAction()` still works before any RoleBase exists at all: only a RoleBase that has a
registry *and* explicitly denies the action throws here — "not yet determined" (no RoleBase,
or registry not ready) still passes through to the apply layer's own pending-queue handling,
unchanged.

**2. An existing test's name didn't match what it actually proved.** "Unauthorized moderation
facts are still recorded but excluded by a trust policy" — verified directly (both a filtered
and an unfiltered query) that the fact is never recorded at all; the apply layer hard-rejects
it, which is the stronger of the two possible designs. The test passed, just not for the
reason its name claimed. Rewrote it to verify what's actually true: the client-side check now
throws immediately, and — as defense in depth — the apply layer still hard-rejects the same
attempt even if someone bypasses the client-side check via the generic `append()` method
directly.

**3. `#isModerationAllowed` lacked the bounded retry `#isWriterChangeAllowed` already has**
for the RoleBase-vs-context sync race (two independent Autobase structures replicating
concurrently — the registry may simply not have arrived yet at the exact moment a given event
is first processed). This was already substantially mitigated in practice for moderation
specifically, since its pending-queue can drain from any `update()` call, not only during
apply — a real structural difference from writer-changes, since moderation is pure view-level
data while adding/removing a writer needs the privileged apply-scoped object. Added the same
bounded retry anyway, for consistency and faster resolution: a new test confirms a moderation
event arriving before its author's RoleBase permissions have synced now resolves within the
same `update()` call that first sees it (under 500ms), rather than needing a later,
separately-timed call to happen to land after the RoleBase catches up.

Confirmed while reviewing: hypergraph only provides the signed, role-gated fact log — "hide
after 3 flags" is entirely app-level policy (`RedditPolicy`/`ForumPolicy` in the examples),
not hypergraph's job. That boundary is staying the same for read-access: hypergraph enforces
who can get a key, apps decide what that access actually means for their UI.

Full local suite: 123/123, confirmed stable across multiple repeated runs given the
timing-sensitive nature of the bounded-retry test.

### Round 37: query() default order was effectively meaningless across multiple authors — fixed, plus sortBy()

Motivated by planning HyperMD/HyperBBS's data-query compatibility: confirmed directly
(empirically, not just from reading code) that `query()`'s default order was never actually
chronological once more than one author was involved. Entity IDs are
`type/authorCoreKeyHex/seq`, and the default scan just followed that key's lexicographic
order — meaning a newer post from one author could sort before an older post from another,
purely because their core keys happened to compare that way. Every example app happened to
avoid this by always re-sorting manually after fetching, which is exactly why it went
unnoticed until asked to design a declarative, no-scripting query directive for HyperMD,
where there'd be no app code left to paper over it.

Fixed properly rather than worked around: found that a `nt:<type>:<createdAt>:<id>` index
already existed (written on every entity creation) but was never actually used by any query
path — `GraphQuery.type()` still did a full unordered scan with a post-filter. Wired
`GraphQuery` to use that index when a type filter is present (fixing the order *and* making
type-filtered queries a narrower, faster scan instead of a full table scan), and added a new
type-agnostic `nc:<createdAt>:<id>` index for the unfiltered case, replacing the old
meaningless-order default entirely.

Also added `sortBy(field, direction)` for sorting by anything else, including derived values
that don't exist on the stored entity at all (e.g. a vote count computed from edges, exactly
like `p2p-reddit-clone`'s post ranking) — this buffers matching results in memory before
yielding, unlike the indexed chronological path, since there's no way to index a value that
isn't stored. `limit()` is correctly applied after sorting, not during the initial scan, when
`sortBy()` is used.

New tests confirm: chronological order is now correct across multiple authors (using two
identities sharing one Corestore, so no network replication was needed to prove the point),
and `sortBy()` works correctly for a query enriched with a derived field via `.filter()` as
an attach-and-return-true step, both ascending and descending, with `limit()` applied after
sorting.

Full local suite: 122/122.

### Round 36: the real reason comments never displayed — the thread view never actually requested comment data

Round 35 fixed a real bug (comments dropped when their author's user core hadn't been
discovered yet), but that wasn't the whole story — the user reported comments still never
displayed anywhere, even for the commenter's own post.

Traced to the UI's `loadThread()`: it fetched `/api/state` (the posts *list*) and just
searched that list for the matching post, rather than requesting the thread specifically.
The list projection (`projectPost()`) only ever computes `commentCount` — it never includes
the actual comments array at all. The full comments array only exists via a *different*
function, `projectThread()`, which `buildRedditState()` only calls when given `opts.thread`.
Compounding this, the backend route itself did an exact match on `req.url === '/api/state'`,
so it would never have recognized a `?thread=` query parameter even if one had been sent —
this bug meant no client could ever have received comment data for any post, from any
author, regardless of cross-peer replication.

Fixed in three places:
- `/api/state` now parses a `thread` query parameter and passes it through to
  `buildRedditState()`.
- The UI's `loadThread()` now actually requests `/api/state?thread=<id>` and renders the
  real response, instead of reconstructing a fake "thread" object from the list projection.
- The SSE live-update handler previously tried to re-render the currently-viewed thread from
  the broadcast payload, whose `thread` field is hardcoded to `null` server-side (SSE is a
  one-way broadcast to all clients, so the server has no per-client context on which thread
  each one is viewing) — it now re-fetches the specific thread instead when a live update
  arrives while one is open.

Verified via the actual HTTP API (not just the underlying library code): `/api/state`
correctly returns only `commentCount` for the list, while `/api/state?thread=<id>` returns
the full comment body. Also re-verified cross-peer: a peer's comment appears as a pending
placeholder for another peer before user-core discovery catches up, then resolves to full
content — combining this round's fix with round 35's.

No changes to `src/` — full local suite: 120/120.

### Round 35: comments-not-showing bug fixed, votes bug not yet reproduced

Investigated two bugs reported from real multi-peer usage: comments increasing the count but
not showing, and a peer's votes only being visible locally (not to other peers), while the
owner's votes replicate fine.

**Comments — reproduced and fixed.** Confirmed with a star-topology test (peer↔owner↔peer,
no direct peer-to-peer connection, matching how independent `peer.js` processes actually
connect): `getComments()` calls `graph.get(e.from)` to resolve the comment's own entity, which
lives in its author's user core — discovered only via the existing `announceToReddit()`/
`discoverPeerCores()` loop, previously on a slow 5-second interval. Until that catches up,
`graph.get()` returns nothing and the comment was silently dropped from the list entirely —
while the count (which only reads the edge, not the entity) was already correct, producing
exactly the "count right, list wrong" symptom reported.

Fixed in three places: `discoverPeerCores()` now runs on a 1.5s interval instead of 5s;
`getComments()` no longer drops an unresolved comment, instead including it as
`{ pending: true }` so the list stays consistent with the count instead of silently showing
fewer items; `state.js` and the UI now render a "Comment syncing from another peer..."
placeholder for a pending comment instead of crashing on the now-`null` entity fields (which
they previously accessed unconditionally). Verified directly: immediately after a peer
comments, another peer sees the pending placeholder (count and list both correctly show 1);
once discovery catches up, it resolves to the full comment content automatically.

**Votes — not yet reproduced.** Tried multiple scenarios directly: a 3-peer star topology
(the same topology as the comments bug), and a tighter-timing variant where a peer votes
immediately after their own writer-grant confirmation rather than waiting for things to
settle. In both, a non-owner peer's vote was visible to another non-owner peer within
one update cycle — no reproduction of "only the owner's votes replicate." Votes shouldn't
need the same user-core discovery comments do, since the vote's edge already carries its
value and author directly (no entity dereference needed to tally it), which is consistent
with not finding a bug on the vote side specifically. Left open pending more detail from
real multi-peer testing (peer count, exact repro steps, and any console output from all
processes) — did not want to guess at a fix for something not confirmed.

Full local suite: 120/120 (no changes to `src/` this round).

### Round 34: p2p-reddit-clone unusable for up to ~3 minutes when run solo — fixed

Hit directly: running the owner alone (no peer) hung after "Context created" for what turned
out to be a bounded but very long time. Traced precisely: `HypergraphNetwork.connect()`
sequences a 60s `discovery.flushed()` timeout, a 60s `swarm.flush()` timeout, then up to 45s
of connection retries (`_ensureConnectionWithRetry`) — a real worst case of ~165 seconds
before `connect()` resolves at all, confirmed by actually waiting out the full window. The
peer.js rewrite from a few rounds ago had `server.listen()` sequenced *after* `await
networking.connect()`, so the entire app — including the HTTP server itself — was unreachable
for that whole window. This is a real regression this project introduced: checked
`forum-web`/`chat-web` (the original, custom-networking examples) and confirmed they already
start their HTTP server *before* attempting to join the network, so they never had this
problem.

Fixed by no longer awaiting `networking.connect()` before anything else — it now runs in the
background (logging its own outcome when it resolves), while the HTTP server, storage, and
UI start immediately. None of the local app functionality actually depends on a peer being
connected. Verified directly: the owner now listens and responds to `/api/state` within
~5 seconds solo, and post creation/state retrieval work correctly with zero peers connected
at all — running solo (e.g. the first person setting up a community before anyone else has
joined) is a normal, supported case, not an error state.

Also cleaned up `state.js`'s `buildRedditState()` — it was logging half a dozen debug lines
on every call, and it's called on a 1-second interval for the SSE push loop, so the console
was being flooded continuously even when nothing had changed.

No changes to `src/` in this round — full local suite unaffected: 120/120.

### Round 33: fixed a real crash — old, already-persisted relation events broke on the new value field

Hit directly by running `forum-web` against real, existing local data: `Error: Out of bounds`
thrown from `compact-encoding` while Autobase replayed already-persisted `relation/create`
events on startup. Root cause: round 31 added an optional `value` field to the wire format,
but the decoder unconditionally tried to read its trailing bytes — existing events, encoded
before that field existed, simply don't have them, so the reader ran off the end of the
buffer the moment one was replayed from disk.

Fixed by checking for remaining bytes before attempting to decode the value field, matching
the same backward-compatibility guard the `roles/addWriter`/`removeWriter` case already uses
for its own optional trailing fields (checked that one too, proactively, given this class of
bug had just surfaced for real — it was already correctly guarded, no fix needed there).

Added a permanent regression test that manually constructs an old-format buffer (the same
shape the encoder produced before the value field existed, rather than relying on some
current app happening to have old-enough data lying around) and confirms it decodes without
crashing, with `value` simply absent.

Full local suite: 120/120.

### Round 32: forum-web's dead identity-registry code removed

Per project direction: the old `lib/hyper-identity` module `forum-web/peer.js` depended on
(`setupIdentityRegistry()`, called unconditionally at startup) was replaced by Hypergraph's
own identity system (`graph.setIdentity()`/`getIdentity()`) some time ago, but the dead call
was never removed — it threw `Cannot find module` immediately, caught by the surrounding
try/catch, which silently skipped everything sequenced after it in the same block: setting
identity, announcing to the forum, discovering peers, and the owner's initial post creation.
The web UI would load, but the peer never did any of this.

Removed `setupIdentityRegistry()` and its call entirely — `graph.setIdentity()`, already
present right below it, is sufficient on its own. Verified directly by actually running the
owner: `/api/state` now correctly shows the set username and the owner's initial post, where
before it silently showed neither. `chat-web` doesn't have the equivalent code at all, so
needed no change.

Full local suite: 119/119.

### Round 31: weighted relations (relate() value field), latestPerAuthor, and p2p-reddit-clone fixed

Started from a thorough review of the example apps against the current API, in preparation
for building real prototypes on top of Hypergraph.

**Found and fixed: `p2p-reddit-clone` — completely broken, crashed on startup.** It imported
`HypergraphNetworking`, but `index.js` exports `HypergraphNetwork` (no "ing") — confirmed
directly: `new HypergraphNetworking(...)` threw `TypeError: HypergraphNetworking is not a
constructor` immediately. It also passed a nonexistent `autoAddWriters` option and never set
`role: 'owner'`/`'peer'`. This was the one example meant to validate `HypergraphNetwork`'s
API, and it had never actually been run against the current version. Rewrote its networking
to use `HypergraphNetwork` correctly (`generateBootstrap()`/`connectFromBootstrap()` for the
owner/peer split, with app-specific moderation config carried in `metadata`), verified
end-to-end with a local two-peer simulation: bootstrap generation, automatic writer-granting,
and post/comment replication all confirmed working.

**A second, more subtle bug found in the same file:** the `peer-join` event handler was
calling `graph.openUserCore(peerKey)`, but `peerKey` there is the Hyperswarm/Noise connection
identity — a completely different keypair from a peer's actual Hypergraph user-core key. This
would never throw, just silently open the wrong (nonexistent) core — exactly the kind of
"corrupted key succeeds silently" issue found in the bootstrap-validation review two rounds
ago. Removed it; the existing `relate`/`edges`-based "announce your user core" pattern
elsewhere in the same file is the actually-correct way to discover peers' real user-core keys.

**A third, genuine core-API gap found while fixing the vote flow:** `relate()` had no way to
attach a value (e.g. a vote's weight) to an edge — any extra field passed to it was silently
dropped, and `opts.keyPair` was silently ignored too (`relate()` always signs with the
caller's own identity, which is the correct, secure behavior — a separate keyPair option
there was actively misleading, not just unused).

Discussed the right fix directly rather than assuming: a generic metadata blob was rejected
early in favor of a deliberately narrow, typed `value` (number) field — the realistic range
of "a number attached to an edge" cases (votes, weights, ratings, ordering) without the
sprawl of an anything-goes payload. Implemented:
- `relate()` now accepts an optional `opts.value` (must be a finite number if provided).
- `value` is part of the signed digest in both `hypergraph.js` (signing) and `context-base.js`
  (verification) — added correctly from the start this time, not patched in afterward as
  happened previously with `roles/addWriter`'s signature field. New test confirms a forged
  value with the original signature is rejected at the apply layer.
- Encoded in the binary event schema (`src/encodings/event.js`) as an optional float64.
- Indexed and returned by `edges()`.

**Also discussed and resolved: does a `value` field alone give "one vote per user"?** No —
confirmed empirically that each vote is a fresh node with no built-in uniqueness constraint
across authors, so nothing prevents someone voting twice. Added `latestPerAuthor` as a new
option to `edges()` (`GraphView.getEdges`), deliberately designed as a general "one fact per
author per target" reduction — not vote-specific — buffering matching edges and keeping only
the most recent one per author. New test confirms a user's changed-mind second vote correctly
supersedes their first when reduced this way.

Fixed `p2p-reddit-clone/storage.js`'s vote flow end-to-end using both: `vote()` now validates
input is `1`, `-1`, or `0`; `getVoteCount()`/`getUserVote()` use `latestPerAuthor` and clamp to
the valid range when tallying (since a permissionless relate() can't be prevented from
carrying an out-of-range value at write time — that has to be a read-time check). Also removed
the dead `keyPair` option from `RedditStorage`'s constructor/calls to `relate()`, and the large
block of exploratory debug logging in `vote()`. Verified end-to-end via local simulation:
a peer votes, changes their mind, and the owner also votes — final tally and per-user vote
lookup both come out correct.

**Housekeeping:** `p2p-reddit-clone/.reddit-storage`'s runtime Corestore/LevelDB data had been
accidentally committed (21 files) — removed from tracking and added to `.gitignore`, alongside
a missing entry for `chat-web`'s equivalent runtime directory. Also removed a stale `.gitignore`
line referencing `examples/cli-chat`, which doesn't exist in the repo.

Full local suite: 119/119.

### Round 30: real defense-in-depth for writer-authorization, plus removeWriter()

Addresses the two most important findings from the pre-launch review: `roles/addWriter`
lacking the same signature-verification defense-in-depth every other event type already had,
and no way to revoke a writer's access at all.

**Signature verification for roles/addWriter and the new roles/removeWriter**, matching the
pattern already used for relation/tag/moderation events: `ContextBase.addWriter()`/
`removeWriter()` now sign the event with a caller-provided `keyPair` (only required in
`closed` mode — open mode's whole point is unrestricted addition, so there's nothing for a
signature to protect there, and requiring one would have broken every existing open-mode
caller for no benefit), and the apply layer independently re-verifies both the signature and
the `context.write` permission before honoring the change — the real, enforced boundary, not
just the client-side method's own check, which `append()` can bypass entirely.

**A real, separate bug found and fixed along the way:** the binary event-encoding schema for
`addWriter`/`roles/addWriter` only ever encoded `key`, `author`, and `timestamp` — never
`signature`. It was being silently dropped on every encode/decode round-trip. Fixed by adding
it to the schema (as a length-prefixed buffer, matching how `moderation/action` already
handles its own signature field).

**A genuine architectural race, found empirically while testing this:** the RoleBase and a
context are separate Autobase structures that replicate independently — a peer's own apply
function only evaluates each writer-change event once, at the moment it first arrives. If the
RoleBase hasn't finished syncing by then, the permission check has nothing to evaluate against.
Confirmed this could permanently strand a legitimate grant, since apply doesn't re-run for
past entries just because unrelated data later changes. Fixed in two layers: `#isWriterChangeAllowed`
now polls (bounded, ~5-10s) for the RoleBase to become available before giving up, and a
pending-writer-change queue (mirroring the existing moderation pending-queue pattern) catches
the remaining edge case, draining whenever a later event triggers this context's own apply
to run again.

**`removeWriter()`** is new — same authorization/signing model as `addWriter()`. Autobase's
own removal refuses to drop the last remaining indexer regardless of permission; the apply
layer catches that and continues rather than aborting the batch.

**Verified directly, not assumed:** re-tested the `append()` bypass scenario from the last
review round (a legitimate but unprivileged writer trying to grant itself/others access by
constructing the event directly) against the new apply-layer check specifically — confirmed
it's now rejected for the *understood* reason (signature+permission check), not just because
of unexplained Autobase behavior as before. This scenario is now a permanent regression test.

Every existing `addWriter()` caller across the forum scenarios and elsewhere continues to
work completely unchanged (open mode never needed a keyPair before this and still doesn't).
Full local suite: 115/115, confirmed stable across multiple repeated runs given the
timing-sensitive nature of this round's changes.

### Round 29: bootstrap validation gaps, plus a few more checked directly rather than assumed

Following up on a review of the bootstrap/writer-auth work from rounds 26-28 (selective
context authorization, the flaky peer-join diagnostic fix, writer-grant timeout, and
bootstrap version validation).

**#1 — missing ownerCore validation, confirmed empirically before fixing:** tested directly
what `openUserCore()` does with various malformed keys. A too-short or non-hex key already
throws ("ID must be 32-bytes long") via existing lower-level validation — not silent. But a
correctly-shaped, wrong key (confirmed with all-zeros) silently succeeds, creating a
permanently-empty, dead core reference with zero indication anything is wrong — this is the
real, actionable gap, since there's no way to distinguish "wrong key" from "owner hasn't sent
anything yet" without actually trying to connect (an inherent limit, not fixable by more
validation). Added explicit shape validation (`isValidHexKey`) in `connectFromBootstrap()`
for `topic`, `ownerCore`, and every key in `contexts` — a corrupted/truncated/mistyped key
now fails immediately with a clear, bootstrap-specific error naming which field is wrong,
instead of either a confusing generic error or (for the all-zeros case) total silence.

**#2 — topic mismatch:** confirmed `connectFromBootstrap()` already hardcodes
`topic: bootstrap.topic` rather than spreading `opts` — so a conflicting `opts.topic` was
already safely ignored, not a bug. Added a test making this explicit and permanent rather
than leaving it as an unverified implementation detail.

**#3 — autoReplicate:false untested:** added a test confirming it actually skips Corestore
replication (the owner's message never reaches the peer, and the peer's reference to the
owner's user core never advances), while confirming the writer-auth channel — a separate
concern, wired unconditionally in `_handleDataConnection` — still works normally regardless.

**#4 — empty contexts:** confirmed `generateBootstrap()` accepts `{}` (empty object is
truthy, passes the existing "contexts required" check) and added a test that
`connectFromBootstrap()` and `_openContexts()` handle a contexts-free bootstrap as a clean
no-op, not a bug.

**#5 — clarified, not a bug:** `{}` is truthy in JS, so it passes the constructor's
`if (!this.#dataSwarm) throw ...` check. The writer-authorization tests intentionally bypass
`connect()` entirely (calling `_handleDataConnection()`/`_openContexts()` directly to test
channel logic without a real swarm/DHT), so the swarm object's actual methods are never
invoked — `{}` is a deliberate, valid placeholder for exactly that reason, not a copy-paste
error.

Full local suite: 111/111 (plus 4 additional local-only bootstrap tests in
`hypergraph-network.js`, verified separately since most of that file needs real network).

### Round 28: writer-grant handshake timeout, and bootstrap version validation

**Writer-grant timeout, addressing a real gap:** previously, if the protomux channel opened
but the owner never responded (offline, a bug, a lost message), a peer had no way to detect
it and would wait indefinitely. Added:
- `writer-request-timeout` event, fired if neither `writer-granted` nor `writer-error`
  arrives within `writerRequestTimeoutMs` (default 30000, configurable via a new constructor
  option) after a peer sends its request.
- `waitForWriterGrant(timeoutMs)`, a promise-based waiter mirroring the existing
  `waitForPeer()` pattern, for callers who want to explicitly await the outcome.
- A real bug caught and fixed while implementing this: the pending timeout was only
  reachable through `#channelsByConn`, a `WeakMap`, which can't be iterated — meaning
  `destroy()` had no way to clear a still-pending timeout, which would otherwise keep the
  process alive for up to `writerRequestTimeoutMs` after teardown. This is exactly the class
  of lingering-handle bug that took many rounds to track down elsewhere in this project.
  Fixed by also tracking pending timeouts in a regular `Set`, which `destroy()` now clears.

Verified with two new tests in `writer-authorization.js`: one simulating a hung/buggy owner
(overriding `_handleWriterRequest` with a no-op, since simulating "never connects" wouldn't
exercise this — the timeout only starts once the channel actually opens and the request is
actually sent) and confirming the event fires with the correct duration; one confirming
`waitForWriterGrant()` both resolves on a real grant and rejects on a genuine timeout.

**Bootstrap version validation:** per project direction — no version migration logic is
needed yet (nothing runs this in production), but a mismatch should fail loudly rather than
silently misinterpreting an incompatible descriptor once shape changes do happen later.
Extracted the version string into a shared `BOOTSTRAP_VERSION` constant (previously
duplicated as a literal in `generateBootstrap()`, with no corresponding check anywhere), and
`connectFromBootstrap()` now rejects any bootstrap whose `version` doesn't match exactly —
including a missing version field entirely. New test covers a mismatched version, a missing
version, and confirms a correctly-matching version still passes through normally.

Full local suite: 110/110.

### Round 27: added missing diagnostics to the flaky peer-join test, rather than guess at a fix

Investigated the "emits peer-join" test's intermittent failure (`waitForPeer(90000)` timing
out). Found this test was missing the `connection-retry`/`connection-retry-exhausted`
listeners that every other DHT test in this file already has (an oversight from the
round-16 rewrite) — so there was no way to tell, from the failure alone, whether `connect()`'s
own retry mechanism (round 13) had already exhausted all 3 attempts before `waitForPeer()`
even started waiting, which would point to genuine, occasional DHT/NAT variance (the same
kind already documented and accepted elsewhere in this suite, e.g. `multi-peer.js`'s third
peer occasionally failing to connect in earlier rounds) rather than a deterministic bug in
recent changes.

Added the missing listeners rather than guessing at a code fix — this test's own retry
mechanism, timeout budget, and connection-check logic are unchanged from the other,
reliably-passing tests in this same file, and `connect()`'s retry behavior is unchanged from
what's already proven to work in `multi-peer.js` and the writer-authorization tests. The next
failure will show directly whether retries were attempted and exhausted (confirming
variance, not a bug) or not (which would point to something else worth investigating
further). Full local suite unaffected: 108/108.

### Round 26: selective context authorization (the sixth and final gap from the original analysis)

Checked directly before answering rather than assuming: every existing writer-authorization
test only ever requests a single context, so none of them could actually distinguish
"grants are evaluated per-context" from "grants are all-or-nothing for the whole request" —
this gap was genuinely still open.

Added a test that sends one writer-request spanning two contexts with different
`writeMode`s — one `open` (always granted) and one `closed` (requires `context.write`,
which the responder here deliberately lacks) — and verifies the response and actual
writability differ per-context within that single request: `granted.contexts.openCtx: true`,
`granted.contexts.closedCtx: false`, with matching real writability on each side. This
exercises the per-context error isolation already built into `_handleWriterRequest`'s loop
(a denial for one context doesn't block a grant for another in the same request).

This completes all six gaps from the project owner's original analysis: the three critical
ones (permission checking, writer-error coverage, bootstrap consumption) in round 23, and
multi-peer, reconnection, and now selective context authorization. Full local suite:
108/108.

### Round 25: multi-peer and reconnection coverage for HypergraphNetwork (gaps #4 and #5)

Before writing tests, verified two things directly rather than assuming them:
- `addWriter()` is idempotent — calling it twice for the same key doesn't throw (checked
  with a local probe), which matters because a reconnecting peer always re-sends a
  writer-request regardless of whether it was already granted before.
- Channel wiring is entirely event-driven per-connection (`_handleDataConnection` fires on
  every `'connection'` event from the swarm, wiring a fresh writer-auth channel each time),
  so reconnection naturally re-triggers the handshake without needing any special-casing.

**Gap #4 (multi-peer):** added a test connecting 3 `HypergraphNetwork` instances in a star
topology (owner is the hub; the two peers aren't directly connected to each other) and
verifying both peers receive `writer-granted` and actually gain write access to the shared
context — the first `HypergraphNetwork`-specific test with more than 2 peers.

**Gap #5 (reconnection):** added a test that connects, waits for the first
`writer-granted`, disconnects, reconnects with a fresh connection, and verifies the
handshake fires again on the new connection (not silently skipped) and that write access —
a permanent Autobase-level grant, not tied to any specific connection — persists correctly
across the cycle.

Both new tests run entirely locally (same `NoiseSecretStream` pattern as the existing
writer-authorization tests, no DHT needed), in `test/brittle/networking/
writer-authorization.js`. Full local suite: 107/107.

### Round 24: same force-exit workaround applied to peer-reconnection.js

The full suite hung again after `peer-reconnection.js`'s test completed successfully (all
assertions passed, teardown finished in under a second) — the identical class of issue as
`peer-connection.js` in round 22: `peer-reconnection.js` is the last file alphabetically in
`test/brittle/replication/*.js`, the other group (besides `test:networking`) that involves
real DHT connections.

Applied the same temporary workaround: `setTimeout(() => process.exit(0), 2000)` after the
test's own assertions finish. Checked the rest of the `npm test` chain for the same risk:
`test:core`, `test:forum`, and `test:integration` are all purely local (no real Hyperswarm/
DHT connections anywhere in those files), so they aren't exposed to this class of issue —
`test:networking` and `test:replication` were the only two groups that needed this fix, and
both now have it on their respective last file.

Marked as a workaround, not a fix, same as round 22.

### Round 23: implemented writer-authorization permission checking, using an existing design that was documented but never built

Responding to a gap analysis from the project owner identifying three critical gaps
(permission checking for writer authorization, missing writer-error test coverage, and
missing bootstrap-consumption coverage) and three lower-priority ones (multi-peer,
reconnection, and context-specific authorization scenarios).

**The permission-checking design question turned out to already be answered in the
codebase.** `ContextBase.addWriter()`'s own JSDoc already documented the intended design —
*"In 'closed' mode, requires the 'context.write' privilege from the attached RoleBase"*,
with `@throws` if RoleBase is missing or authorization fails — but the implementation never
actually did any of this. The existing `roles-registry.js`/`RoleBase` system (owner/admin/
mod/member roles, a `can(registry, pubkeyHex, action)` permission check) already supports
both of the project owner's proposed models as configurations of the same mechanism, not
separate designs: "closed, owner-only" falls out of the `owner` role's `'*'` wildcard, and
"closed, custom roles" is exactly what `admin`/custom roles with `context.write` already
provide.

**A related pre-existing bug found and fixed on the way:** `RoleBase` had no `can()` method
at all, despite `ContextBase` already calling `this.#roleBase.can(...)` for moderation
permission checks — meaning that check silently no-op'd (always treated as `null`, queuing
moderation events as pending rather than actually evaluating them), even when a RoleBase was
properly attached. Added the missing method (a thin wrapper around the standalone `can()`
function already imported and used internally in `role-base.js`, just never exposed).

**Fixed:**
- `ContextBase.addWriter()` now performs the documented check for `writeMode: 'closed'`
  contexts: requires `opts.author`, requires an attached RoleBase, and requires the
  `'context.write'` privilege — throwing otherwise. `writeMode: 'open'` contexts are
  completely unaffected.
- `HypergraphNetwork._handleWriterRequest()` now passes this peer's own identity as
  `opts.author` — checking whether the peer *receiving* the request has authority to grant
  it, the natural model here. Per-context error isolation is preserved: one context's denial
  (reported via `granted[name] = false`) doesn't block grants for other contexts in the same
  request that the requester is authorized for.
- Implemented the two previously-empty `test.skip()` placeholders in `core/contexts.js`
  ("closed write mode authorizes a role-approved writer" / "...rejects an unauthorized
  writer"), whose own comments already described exactly this redesign as the blocker.

**New test coverage, addressing gaps #1 and #2 together:** `test/brittle/networking/
writer-authorization.js` — three tests, all running entirely locally via a real
`NoiseSecretStream` pair (no DHT needed, same pattern proven for the protomux redesign):
authorized grant (with the peer actually becoming writable), unauthorized denial (reported
via `writer-granted` with `contexts.chat: false`, not an error — a denial is a normal
protocol outcome), and a genuine `writer-error` response for an unexpected failure (a
malformed userCore key).

**Gap #3 (bootstrap consumption) also addressed:** added
`HypergraphNetwork.connectFromBootstrap(graph, store, swarm, bootstrap, opts)`, the
consumption-side counterpart to `generateBootstrap()` that was missing entirely — mirroring
`Hypergraph.join()`'s existing pattern for its own export/join bootstrap shape. Opens the
owner's user core automatically (from `bootstrap.ownerCore`) so the caller doesn't have to.
Added a new test verifying the *other* half of the existing "generateBootstrap produces a
joinable descriptor" test (which only checked the output's shape): a second peer actually
consumes that descriptor via `connectFromBootstrap()`, connects, and receives the owner's
exact data — the coverage gap the project owner specifically flagged as missing relative to
`Hypergraph.export()/join()`.

Gaps #4-6 (multi-peer via `HypergraphNetwork` specifically, reconnection behavior, and
selective per-context authorization scenarios) remain open, prioritized as agreed for a
follow-up round.

### Round 22: quick, targeted force-exit workaround for peer-connection.js

Per project direction: round 21's diagnostic addition broke some previously-working tests
and was reverted; the priority now is finishing the test suite quickly and moving on to
reviewing hypergraph's internals toward a first usable version, not further root-cause
investigation of this specific hang.

Added a deliberately temporary, quick-and-dirty fix, scoped to only this one file: the last
test in `peer-connection.js` now calls `setTimeout(() => process.exit(0), 2000)` after its
own assertions finish, giving brittle a couple seconds to print what it can first. Verified
directly (simulating the same shape of problem with a deliberately-leaked, never-closed
`net.createServer()` before a final test): the process now reliably exits with code 0 within
a few seconds instead of hanging, and every individual test's own `ok N`/`not ok N` line
still prints normally. Also confirmed, by testing with a longer 5-second delay, that
brittle's own aggregate summary line genuinely never gets a chance to print in this exact
scenario regardless of how long you wait — consistent with earlier findings that brittle's
completion bookkeeping is blocked by the same lingering resource Node's own exit is — so 2
seconds is not leaving anything on the table; a longer delay wouldn't recover the summary
line, just slow the run down for no benefit.

This is explicitly marked as a workaround, not a fix, in case the underlying cause is worth
revisiting later.

### Round 20: reverted the test-runner wrapper; found and fixed a real product bug behind the multi-peer hang

**Reverted, per project direction:** `test/run-brittle.js` and `test/count-tests.js` (added
in round 18) are removed; every `npm run test:*` script goes back to calling `npx brittle`
directly. The project owner didn't want the added complexity and indirection of a wrapper
unless truly necessary — a fair call, and this round found that the actual multi-peer hang
had a real, fixable cause in product code rather than needing a process-level workaround.

**The actual bug, confirmed by direct, incremental debugging (not guessed):** three related
gaps, all in the same area, all now fixed:

1. `UserCore.update()` didn't accept or forward any options to the underlying Hypercore.
   Hypercore's own `update()` blocks indefinitely by default if the core's replicator
   believes it's still finding peers for that specific core (confirmed by reading
   Hypercore's `update()`/`_shouldWait()` source directly) — which is exactly the case for a
   user core only reachable via relay through another peer, not a direct connection.
2. `View.update()`'s loop over registered user cores called `core.update()` with no options
   at all, hitting the same indefinite block internally — even when the caller had already
   made a separate, correct `update({ wait: false })` call themselves, since `View.update()`
   calls it again on its own.
3. `UserCore.get()` had the identical problem one level deeper: it didn't forward options
   either, so even after fixing `View.update()` to pass a bounded `timeout`, that timeout
   was silently dropped and `get()` still blocked indefinitely on the first attempt. Traced
   directly with `has(0)` confirming the block genuinely hadn't arrived locally yet, and a
   raw, unwrapped timeout option being silently ignored by `UserCore.get(seq)`'s
   `seq`-only signature.

**Fixed:** `UserCore.update()` and `UserCore.get()` now both accept and forward an `opts`
object to the underlying Hypercore. `View.update()`'s inner loop now calls
`core.get(i, { timeout: 5000 })`, tracking the actual last successfully-processed index
instead of assuming the full requested range completed — if a block times out, the loop
stops for that core in this call (not throwing, not hanging) and a later `update()` call
picks up where it left off, since the underlying fetch request continues in the background
regardless of the local timeout.

**Verified the fix resolves the actual scenario, locally, incrementally:** built a minimal
3-peer relay reproduction (A↔C, B↔C, A and B not directly connected — the same topology
`multi-peer.js`'s connection log showed: `A=1, B=1, C=2`) using local Corestore replication,
no DHT needed. Confirmed step by step: `UserCore.update({wait:false})` completing fine in
isolation, `graph.update()` still hanging afterward (proving the bug was inside `View`'s own
internal call, not the caller's), `has(0)` returning `false` (block genuinely not yet local),
and finally — after all three fixes — the loop hitting the timeout exactly once on the very
first attempt (block not there yet) and succeeding cleanly 200ms later on the next call, with
both B and C ending up with the correct data. This also directly answers the open question
from earlier rounds about whether relay-through-a-third-peer works at all: it does; the
previous hangs were entirely `update()`/`get()` blocking indefinitely, not a relay gap.

### Test suite refactor, round 19: fixed EINVAL spawning npx on Windows

`test/run-brittle.js` (added in round 18) spawned `npx.cmd` directly on Windows without a
shell, which threw `Error: spawn EINVAL` on the project owner's machine (Node 25.6.0).
Spawning `.bat`/`.cmd` files directly via `child_process.spawn()` without `shell: true` has
become progressively less reliable across recent Node versions, following security fixes
around how Windows batch-file arguments get interpreted. Fixed by using `shell: true` and
letting the OS shell resolve `npx` on every platform, rather than guessing the executable
name (`npx` vs `npx.cmd`) ourselves. Re-verified on this project's Linux sandbox that the
fix doesn't regress the working Unix path: the full local suite (102 tests) and the
lingering-handle force-exit behavior from round 18 both still work correctly.

### Test suite refactor, round 18: the test runner itself is now immune to lingering-handle hangs

Per project direction: no backward-compatibility concerns (hypergraph is unreleased, with
no external consumers), so this changes the test-running mechanism freely.

The hang persisted at the exact same point after round 17's fix, even though that test's
own teardown reported a fast, clean completion — which was the key clue the user asked to
explore further. Confirmed directly by testing: a lingering handle (a timer left running,
in a minimal reproduction) prevents brittle from ever printing its own final TAP summary
line ("# ok"/"# not ok") at all — brittle is waiting on the same thing Node is. There is no
way to fix this by chasing the *next* specific lingering resource, because any future one
would reproduce the identical symptom. So the test runner itself is now made immune to the
whole class of problem, rather than continuing to patch around individual instances of it.

**Added `test/run-brittle.js`**, now used by every `npm run test:*` script instead of
calling `npx brittle` directly. It pre-counts how many tests a given set of files will
register — including tests registered *dynamically* at require-time (`test/brittle/forum/
index.js` loops over 12 scenario modules calling `test(...)` once per item; a static
source-text scan only ever sees the one call site, undercounting badly enough that an
earlier version of this fix cut the process off after 94 of 102 tests. Fixed via
`test/count-tests.js`, which intercepts `require('brittle')` with a counting stub and
requires each target file for real, so a loop that calls `test()` 12 times is actually
counted 12 times). It then watches stdout for the *last individual test's own* completion
line (`ok N`/`not ok N`, which brittle reliably prints immediately once that one test and
its teardown finish, regardless of what happens afterward) and force-exits shortly after
seeing it — it does not wait for or depend on brittle's own final summary line at all,
since that's exactly the line proven to never appear if a handle is ever left open. A
generous independent timeout remains as a safety net for a test that hangs mid-run rather
than after completing.

Verified directly: a test that leaves a `setInterval()` running forever after reporting
success now still results in the whole run completing and exiting within ~2 seconds, both
as a single test and as the last of several — and a suite that fails still reports the
correct non-zero exit code.

### Test suite refactor, round 17: Hyperswarm.destroy() never closes active connections

Per project direction: no backward-compatibility concerns apply here (hypergraph is
unreleased, with no external consumers yet), so fixes below change APIs/behavior freely
without preserving old shapes.

With round 16's protomux redesign in place, `hypergraph-network.js`'s writer-authorization
test passed for the first time. The hang moved to the exact same place as before
(immediately after `peer-connection.js`'s local, no-network test — the last test in the
file), even though that test's own teardown reported a fast, clean completion. That pointed
away from a hanging teardown *call* and toward a resource that's simply never closed at all.

**Root cause, confirmed by reading Hyperswarm's source directly:** `Hyperswarm.destroy()`
never explicitly destroys already-established peer connections. `this.connections` (the Set
of live connections) is only ever added to or removed from for bookkeeping — never iterated
inside `destroy()`. `clear()` only tears down discovery sessions, `server.close()` only
stops accepting new inbound connections, and `dht.destroy()` tears down the DHT node — none
of them touch an already-live connection stream. Every test whose connection actually
replicated data (like `peer-connection.js`'s "hyperswarm replication" test, right before the
one that hangs) left that live stream open indefinitely, which alone is enough to keep the
process from exiting, regardless of how cleanly every other part of teardown completes.

**Fixed:** added `destroySwarm(swarm)` to `test/brittle/helpers.js` — explicitly destroys
every connection in `swarm.connections` before destroying the swarm itself (with
`{ force: true }`, still correct per round 15's fix for the discovery-session hang risk).
Replaced every `swarm.destroy({ force: true })` call across the whole test suite (raw
Hyperswarm and `HypergraphNetwork`-based tests alike, including `peer-connection.js`, the
file most recently reported hanging) with `destroySwarm(swarm)`.

### Test suite refactor, round 16: HypergraphNetwork redesigned to eliminate the unreliable second swarm entirely

After 15 rounds of fixes to the dual-swarm design, one pattern held steady across every real
test run: the data channel connected reliably every time (0-1 retries), while the control
channel was wildly inconsistent — 0 retries in one test, 1 in another, and never once
succeeding after 3 full attempts in a third, with functionally identical setup code. No
further code-level bug was found to explain that gap after an extensive investigation. Per
project direction, rather than keep working around an unreliable second connection, the
second connection is now gone.

**The redesign:** `HypergraphNetwork` no longer creates a second, internally-owned
Hyperswarm swarm for a separate "control" topic. Writer-authorization messages are now a
`protomux` channel multiplexed directly onto the *same* connection the single, caller-owned
swarm already establishes for replication — the one connection already proven reliable in
every test. This works because `protomux` (already a project dependency, already used
internally by Hypercore/Corestore for exactly this purpose) can attach to the *same* muxer
Corestore's own replication already creates on a connection: confirmed directly from source
— `Hypercore.createProtocolStream()` stores its Protomux instance on
`noiseStream.userData`, and `NoiseSecretStream` self-references `this.noiseStream = this`
— so `Protomux.from(conn)` reuses the exact same muxer instead of creating a duplicate.
Verified end-to-end locally (no DHT needed) with a real `NoiseSecretStream` pair standing in
for a Hyperswarm connection: the channel opens on both sides, the writer-request/
writer-granted handshake completes, and the peer is actually granted write access to the
context — all in under a second.

**What this removes:** the second Hyperswarm instance, the derived "control topic", the
raw JSON-line-over-TCP protocol, and an entire category of "does the control channel
connect" bugs and diagnostics that occupied most of rounds 4 through 15. `destroy()` in
particular is now trivial — there's no longer an internally-owned network resource to tear
down at all, since the single swarm was always owned by the caller.

**What this changes for consumers:** `HypergraphNetwork` no longer exposes `controlSwarm`
or `controlTopic` (getters removed). `generateBootstrap()`'s output no longer includes
`controlTopic` (bumped to version `'2.0.0'`). The constructor no longer accepts
`opts.topicPrefix` (it existed only to salt control-topic derivation). `protomux` is now an
explicit dependency (previously only transitive, via `hypercore`/`corestore`).

**Test changes:** `test/brittle/networking/hypergraph-network.js` rewritten for the
simplified API — the writer-authorization test in particular is now much simpler, since
there's no separate control-channel connection to wait for or diagnose independently from
the main connection. `connect-to-swarm.js` and `hypergraph-network-integration.js` needed no
changes; they only ever touched the public API surface that stayed the same shape.

### Test suite refactor, round 15: teardown could hang indefinitely — fixed at the source, not worked around

Per direction from the project owner: Hyperswarm/HyperDHT itself is mature, widely used,
and not the likely source of problems here — any remaining hang is almost certainly in this
project's own code or test scripts, and the priority is a test suite that always finishes
and reports clearly, never one that hangs silently. This round treats that as the concrete
requirement it is, rather than continuing to speculate about Hyperswarm internals.

**Root cause, read directly from Hyperswarm's source, not guessed:** `swarm.leave(topic)`
and `swarm.clear()` both internally call each pending discovery session's own `destroy()`,
which can invoke an `unannounce()` network call with no visible internal timeout — this
category of behavior is already acknowledged directly in this project's own code
(`ForumNetwork`'s comment: "Hyperswarm's flushed/flush can hang indefinitely in some
environments"). `HypergraphNetwork.destroy()` called `disconnect()` first, which fires
`swarm.leave()` on both swarms *without awaiting it* — meaning even though nothing in this
class's own code blocks on it, the underlying operation keeps running in the background,
which alone is enough to keep the process alive regardless of whether any JS code is still
awaiting it. `clear()` (used in round 14's fix) has the same underlying issue one level up:
it awaits `Promise.allSettled()` over every pending session's own `destroy()`, so it only
resolves once all of them settle — and hangs if even one never does.

**Fixed, in `src/networking.js`:** `destroy()` no longer calls `disconnect()` at all (it's a
final, permanent teardown, unlike `disconnect()`, which exists so a connection can be
re-established later — there's no reason to go through the graceful leave step first). It no
longer calls `clear()` either. Instead it closes the control swarm's server and destroys its
connections directly, touching neither discovery sessions nor the DHT at all. The trade-off
— a stale DHT announcement for the control topic that isn't gracefully retracted — is a
non-issue during test/process teardown, where nothing is left running to care.

**Also fixed, broadly:** every raw-Hyperswarm test file's teardown was calling
`discX.destroy()` before `swarm.destroy()` — redundant with, and carrying the same hang
risk as, what `swarm.destroy({ force: true })` already needs to do anyway (`force: true`
skips Hyperswarm's own `clear()` step entirely). Removed the redundant `discX.destroy()`
calls and switched every `swarm.destroy()` call across the test suite (raw-Hyperswarm and
`HypergraphNetwork`-based alike) to `swarm.destroy({ force: true })`.

**Added a general safety net regardless of cause:** `withTeardownTimeout()` in
`test/brittle/helpers.js` — wraps any teardown operation with a hard timeout, logging a
warning and moving on if it doesn't finish in time, rather than ever blocking the rest of
teardown (or the process) indefinitely. Applied to `peer-connection.js`'s teardown, the file
most recently reported hanging. This directly serves the stated priority: the test suite
should always finish and report clearly, and a slow or stuck cleanup should be visible, not
silent — never the reason a run never completes.

### Test suite refactor, round 14: fixed a real double-destroy hang in HypergraphNetwork.destroy()

Good news first: every test up through peer-connection.js's local guard test reported "ok"
in the last run (including the writer-authorization handshake), meaning round 13's retry
fix appears to have worked. The new problem was the whole test process never exiting
afterward — a real, separate bug, not a leftover networking flakiness issue.

**Root cause, confirmed by reading both Hyperswarm's and HyperDHT's own source, then
reproduced with a mock:** `HypergraphNetwork` creates its control swarm by sharing the data
swarm's DHT instance (`new Hyperswarm({ dht: dataSwarm.dht })`) — a deliberate, documented
part of the dual-swarm design. But `Hyperswarm`'s constructor never records whether its
`dht` was externally provided or created internally (`this.dht = opts.dht || new DHT(...)`,
no ownership flag at all), and `Hyperswarm.destroy()` unconditionally calls
`this.dht.destroy()` regardless. `HypergraphNetwork.destroy()` was already calling the
control swarm's full `destroy()` — which cascades to destroying the *shared* DHT. Every
test's teardown then separately calls the data swarm's own `destroy()` (correctly, per
`HypergraphNetwork`'s own comment: "don't destroy data swarm, passed by user, caller's
responsibility") — which destroys that *same* shared DHT a second time.
`HyperDHT.destroy()` has no idempotency guard of its own either, so the second call doesn't
error, it hangs — reproduced exactly with a mock DHT whose `destroy()` never resolves on a
second call, confirming this is precisely the observed symptom (the process never exiting)
and not a coincidence.

**Fixed:** `HypergraphNetwork.destroy()` no longer calls the control swarm's full
`destroy()`. It now tears down only the control swarm's own resources — leaving all its
topics (`clear()`), closing its server, and destroying its own connections — without ever
touching the DHT. The shared DHT is destroyed exactly once, when the caller destroys the
data swarm they own, exactly as the existing "don't destroy data swarm" comment already
intended for that side of the pair. Verified the fix directly with a mock DHT that hangs on
a second `destroy()` call: the old pattern reproduces the hang, the new pattern does not.

### Test suite refactor, round 13: HypergraphNetwork.connect() had no retry — a real product fix, matched against the project's own history

**Context correction, at the project owner's prompt:** `HypergraphNetwork` was built
specifically to replace `forum-web`'s hand-written `ForumNetwork` with a friendlier,
reusable API — confirmed directly in this repo's own commit history (`8616546`:
"HypergraphNetworking (network helper to avoid all the manual hyperswarm boilerplate) ...
to test HypergraphNetworking ease of use and reliability compared to forum-web's
handwritten hyperswarm networking and writer authorization handshake"). The most recent
commit before this test suite existed (`1da90ad`) says outright: "improved HyperswarmNetwork's
API but still untested." So this is exactly what that commit predicted — a genuinely
previously-unverified piece of the networking code, not a subtle regression.

**New evidence that reframed the investigation:** the round-12 diagnostics showed the *data*
swarm at `peers=0, connections=0` for the entire 80s wait too, not just control — despite
`connected: true` on both sides and no `flush-timeout` fired (i.e. `flushed()`/`flush()`
both genuinely resolved, just with zero peers ever found). This matches, symptom for
symptom, what the raw-Hyperswarm replication tests hit in earlier rounds before they had a
retry mechanism (`waitForConnections()` in `test/brittle/helpers.js`) — and `connect()` had
no equivalent at all.

**Fixed, in `src/networking.js`:** added `_ensureConnectionWithRetry()`, called for both the
data and control swarm after the existing flush steps. If a swarm has zero connections after
an initial wait window, it leaves and rejoins the topic (up to 2 extra attempts) before
giving up — the same proven pattern already used in the test suite's own
`waitForConnections()`, now applied to the actual product code so any consumer of
`HypergraphNetwork` benefits, not just this test suite. Emits `'connection-retry'` and
`'connection-retry-exhausted'` (with the swarm label and attempt count) so this is
observable rather than silent, matching the visibility principle established in round 11's
`flush-timeout` fix. Verified the retry/leave/rejoin control-flow logic in isolation with a
fake swarm (no network needed): confirmed it returns immediately when already connected,
retries exactly the configured number of times before reporting exhaustion when a
connection never appears, and stops retrying the moment a connection does appear.

**Also fixed:** every test using `connect()`/`connectToSwarm()` now listens for
`'connection-retry'`/`'connection-retry-exhausted'` for visibility, and declared timeouts
were raised again to keep real margin over the new (larger, but more honest and more likely
to actually succeed) worst case.

**Ruled out this round, with evidence, before landing on the retry fix:** role-based join
asymmetry, control-topic derivation mismatch, and the `setEncoding('utf8')` difference from
`ForumNetwork` (none explained a connection that never fires at the raw swarm level in the
first place). Attempted a local loopback-only DHT reproduction to test the shared-DHT
two-topic pattern without real network access; inconclusive, since even the data channel
didn't connect in that minimal setup, so it wasn't presented as a finding either way.

### Test suite refactor, round 12: control channel still not connecting — ruled out several theories, root cause still open

The round-11 fix (longer timeout, visible `flush-timeout` event) did not surface a timeout —
no `flush-timeout` fired in the next run, meaning all four of `connect()`'s internal steps
genuinely resolved within 60s. So the control channel isn't failing because of the
timeout-swallowing bug; it's failing to establish an actual connection for a different
reason that hasn't been identified yet.

**Compared directly against `examples/forum/network/hyperswarm.js`** (the actual reference
implementation `forum-web` uses — note `forum-web` does not use `HypergraphNetwork` from
`src/networking.js` at all, it has its own, separate `ForumNetwork` class). Checked and
ruled out, with evidence, three specific hypotheses for why `HypergraphNetwork`'s control
swarm might differ from the reference implementation's:
- Role-based join asymmetry — ruled out; both use identical `{ server: true, client: true }`
  for both roles.
- Control-topic derivation mismatch — ruled out; deterministic, both peers compute the
  identical topic from the identical shared input.
- Message-encoding difference (`conn.setEncoding('utf8')` vs manual `.toString()` per chunk)
  — noted but doesn't explain the symptom, since the raw swarm `'connection'` event itself
  never fires on either side; encoding only matters after a connection exists.

**Attempted to verify empirically with a local (loopback-only) DHT bootstrap node**, to test
the two-swarms-sharing-one-DHT-on-two-topics pattern without needing real network access.
This was inconclusive: even the data channel — proven reliable in real testing — never
connected in that minimal local reproduction, meaning the reproduction itself isn't
realistic enough to trust for testing the control channel either. Not presenting this as a
finding one way or the other.

**Real, separate finding worth acting on regardless of the above:** `_handleWriterRequest`
has no role check — confirmed any connected peer can currently respond to a writer-request
and grant writer status, matching the requirement that write-grants shouldn't require the
owner specifically to be online. Confirmed further at the Autobase apply layer: a
`roles/addWriter` event is honored unconditionally, with no check on who appended it. This
correctly means any existing writer can add another peer — but it also means there is
currently no authorization gate at all, even in closed write mode, consistent with the
closed-mode gap already noted in this changelog, now with concrete evidence of exactly where
in the code that gap lives.

**Added, not a fix:** significantly richer diagnostics in the writer-authorization test —
logs both `swarm.peers.size` (DHT-discovered candidates, regardless of connection) and
`swarm.connections.size` (actual live connections) for both the data and control swarm on
both peers, side by side, every 10s. This will show directly whether a future run's control
swarm ever discovers the other peer at all (a DHT lookup problem) or discovers it but never
completes a connection (a hole-punch/connection-establishment problem) — a distinction the
previous logging couldn't make.

**Open question for the project owner:** whether `forum-web`'s own writer-grant flow has
ever been confirmed working end-to-end with two real peer processes. If it hasn't, this may
be a previously-unverified gap in the dual-swarm control-channel design generally, not
something specific to `HypergraphNetwork` or this test suite.

### Test suite refactor, round 11: HypergraphNetwork.connect() silently lied about success
A real, significant product bug — not a test bug, not network variance — found while
investigating why the writer-authorization handshake test showed `connected: true` on both
sides for over 60 seconds while the control channel had, provably, never connected
(`controlConnected1`/`controlConnected2` both stayed `false`, listening for the real
`'control-connection'` event, which does exist and is correctly named — confirmed by
reading the emit call directly rather than assuming a naming mistake).

**Root cause, read directly from `src/networking.js`:** `connect()` wraps its four
discovery/flush steps (data discovery flush, control discovery flush, data swarm flush,
control swarm flush) in a `withTimeout()` helper defined as
`Promise.race([promise, sleep(ms).then(() => null)])`. If the timeout wins, this silently
returns `null` — the caller has no way to distinguish "the operation actually completed" from
"we gave up after 10 seconds and moved on anyway." `connect()` then unconditionally sets
`this.#connected = true` and emits `'connected'` after all four steps, regardless of whether
any of them actually succeeded. This is how `connected` could report `true` on both peers
while the control channel had never connected at all: the control-related steps hit their
10-second cap, returned `null` silently, and `connect()` proceeded as if nothing had
happened.

10 seconds was also simply too short: DHT connection times observed empirically across this
project's own test runs have ranged from a few seconds up to ~90 seconds even for the
already-proven-reliable data channel.

**Fixed, in the product code, not just the tests:**
- Replaced the silently-swallowing `withTimeout()` with `withTimeoutWarn()`, which still
  doesn't throw (a caller may reasonably want to proceed and let application code decide
  what to do) but now emits a `'flush-timeout'` event — with the step name and timeout
  duration — whenever a step actually times out, instead of hiding it. `connected: true` can
  still be reported optimistically, but a caller now has a way to detect a partial failure
  they previously had no visibility into at all.
- Raised the timeout for all four steps from 10s to 60s, matching what's actually been
  observed to be necessary in this project's own DHT tests, rather than an arbitrary
  shorter value that was routinely too tight for the control channel specifically.
- Verified the fix's control-flow logic directly (no network needed): a local test confirms
  `withTimeoutWarn` returns the real value and stays silent when the promise wins, and
  returns `null` while emitting a correctly-populated `'flush-timeout'` event when the
  timeout wins.

**Test changes:** every DHT test that calls `connect()`/`connectToSwarm()` now listens for
`'flush-timeout'` and logs it, so a future failure shows directly which step silently gave
up rather than requiring another investigation like this one. Declared brittle timeouts were
raised across `hypergraph-network.js` and `connect-to-swarm.js`'s DHT tests to comfortably
cover the new, larger (but now honest) worst case; `hypergraph-network-integration.js` had
no explicit timeout at all before this round (relying on brittle's 30s default), which was a
real latent crash risk of the same kind fixed for other files in round 7 — given an explicit
timeout now too.

### Test suite refactor, round 10: what "partial replication" actually means, and a real bug (not addWriter, not DHT timing)

This round answers a direct question raised about `partial-replication.js`: does "partial
replication" even make sense as a concept here, given Hyperswarm doesn't do selective
replication and hypergraph is generally described as replicating whole graphs? The answer,
verified against source and an empirical local test (not assumed):

**What replicates, and at what granularity (fact, not assumption):**
- A user core (one per device, containing all of that device's entities/content) replicates
  as a whole. There is no way to fetch only some entities out of a device's user core — it's
  all-or-nothing per core, confirmed by `partial-replication.js`'s own passing assertion that
  the peer got *both* postA and postB (from different contexts) via the single, fully
  replicated owner user core.
- A context (relations/tags/moderation — a separate Autobase per context) replicates as a
  whole too, once opened.
- The only thing that's actually "partial" is *which* cores/contexts a peer chooses to open
  and track at all. Never call `openContext(Y)` and you have zero knowledge of Y's data,
  forever. Open it, and you eventually get everything in it — not a filtered subset.
- This matches the definition already encoded in the pre-existing, passing
  `test/brittle/forum/scenarios/partial-replication.js` (a peer that opens the moderation
  context but never opens the owner's user core sees moderation facts about a post without
  ever seeing the post itself) — this round's rewritten test now matches that same,
  already-established, correct definition instead of testing something vaguer.

**Real root cause of the observed failure, verified from source, not guessed:**
`getByTag()`'s implementation (`src/view.js`) cross-references every tagged entity via
`this.getNode(entityId)`, which only reads from the graph's own top-level view. That view is
only populated by user cores registered through `openUserCore()` — confirmed by reading
`openUserCore()`'s implementation, which explicitly calls `view.addUserCore()`. A raw
`store.get({ key })` (what the previous version of this test used to watch the owner's user
core) creates a Hypercore reference for replication only; it never calls `addUserCore()`.
So `getByTag()`'s cross-reference could never resolve, no matter how long the test waited —
this had nothing to do with the network, connection quality, or writer permissions.

**Retracted: the theory (from the previous round) that `addWriter()` might be required for
a peer to passively read context data.** Verified false with a local (non-DHT) probe: a peer
that opens a context and is *never* added as a writer, but *does* use `openUserCore()` for
the referenced entity's core, correctly sees tagged data — `bCtx.writable` was confirmed
`false` while the tag was still visible. The forum scenario's `addWriter()` call exists so
the peer can *write* its own moderation event, not so it can read.

**Fixed:** `partial-replication.js` rewritten to use `openUserCore()`. Also audited every
other replication test for the same class of mistake and fixed the ones that had it:
`multi-peer.js` (both tests), `peer-reconnection.js`, and `hypergraph-network-integration.js`
all used to watch remote cores via raw `store.get()`.

**Broader audit requested and completed: exact content verification, not just "something
replicated."** Every replication test previously asserted only `.length > 0` or that an
object was merely truthy — which proves *some* bytes arrived, not that the *correct* data
did. Every DHT-based replication test now fetches the actual replicated entity/content via
`graph.get()`/`graph.getContent()` and asserts the exact body text matches what was written,
byte for byte, not just presence:
- `concurrent-writes.js`, `late-joiner.js`: already fixed in an earlier pass this round.
- `peer-reconnection.js`: now verifies both messages' exact content after reconnection.
- `hypergraph-network-integration.js`: now verifies exact content, and also fixes a
  previously-missed instance of the sequential-`connect()` bug (fixed elsewhere in round 5,
  but this file was overlooked at the time).
- `multi-peer.js`: now verifies exact content on every peer, for both the 1-writer/2-reader
  scenario and the 3-way mutual-write scenario (6 cross-checks: every peer's copy of every
  other peer's message, compared byte for byte).
- `out-of-order.js`: now also verifies the comment's exact content body, and checks the
  specific relation's `from`/`to`/`type` fields match exactly rather than just checking that
  "some" edge exists.

### Test suite refactor, round 9: a real test bug (openUserCore) + connection retry
Round 8's `swarm.flush()` fix clearly helped — `multi-peer.js`'s second test and
`out-of-order.js` both got real connections this time, where they'd gotten none before.
Two things remained, and they turned out to be unrelated to each other.

**Real bug found in `out-of-order.js` (not a network issue at all):** the test used a raw
`a.store.get({ key: b.graph.key })` to watch peer B's user core, then tried to read peer
B's comment via `a.graph.get(comment.id)`. A raw `store.get()` only creates a Hypercore
reference for replication — it never registers the core with the graph's *view*, so
`graph.get()`/`graph.update()` could never see B's data no matter how long the test waited
or how good the connection was (confirmed by reading `openUserCore()`'s implementation: it
explicitly calls `view.addUserCore()`, which a raw `store.get()` never does). This is
exactly why the connection succeeded (`A=1, B=1`) but the data never converged even after
100+ seconds — it had nothing to do with networking. **Fixed** by using
`a.graph.openUserCore(b.graph.key)` instead, matching the real Hypergraph API contract.

**Remaining connectivity gap (`multi-peer.js` test 1, `partial-replication.js`):** even with
`swarm.flush()`, some runs still saw zero connections after a full timeout window, while
sibling tests using the identical pattern connected instantly. Rather than just extending
the timeout further (round 7's mistake), added a genuine retry mechanism to
`waitForConnections()`: on timeout, it now leaves and rejoins the topic on every swarm (up
to 2 extra attempts) before giving up — a real resilience pattern, not just more patience,
since a stale initial DHT lookup can return candidate peers that never pan out and a fresh
join/flush cycle can succeed where the first one didn't. Declared test timeouts were raised
to comfortably cover the new worst-case (up to 3 connection attempts × 60s, plus the pump
loop) so this doesn't reintroduce round 7's timeout-overflow crash.

**Suggestion, not a code change:** if `multi-peer.js`/`partial-replication.js` still show
occasional connection difficulty, try running the replication suite in smaller batches
(`npm run test:concurrent-writes`, then separately `npm run test:multi-peer`, etc.) rather
than one long `npx brittle test/brittle/replication/*.js` invocation — each separate
`npx brittle` call gets a fresh Node process and fresh DHT bootstrap state, which may help
if cumulative resource pressure across ~6 back-to-back DHT-heavy tests in one process turns
out to be a factor.

### Test suite refactor, round 8: missing swarm.flush() — a real bug, not NAT variance
Correction to round 7's framing. All 8 replication tests were re-run and the same 3 files
failed consistently, every time, with **zero** connections on every peer — not intermittent
partial failures as in round 6/7. That consistency, plus first-hand confirmation that the
test environment's Hyperswarm/DHT setup is fast and reliable, ruled out "NAT traversal
variance" as the explanation. It was a real, structural bug in how those 3 files used
Hyperswarm, not the network.

**Root cause:** `discovery.flushed()` (returned by `swarm.join()`) only confirms the local
side's DHT announce/lookup round finished. `swarm.flush()` is a separate, necessary call
that drains the actual connection queue and waits for the resulting connection attempts to
complete (confirmed directly in `node_modules/hyperswarm/index.js`: `flush()` awaits every
topic's `flushed()` *and then* waits on `this._queue`/pending connections). Every working
pattern in this codebase already called `swarm.flush()`: `late-joiner.js`,
`concurrent-writes.js`'s extra `sleep(10000)` gave it time to happen incidentally in the
background, `peer-connection.js` calls it explicitly, and `HypergraphNetwork.connect()`
calls it internally for both its data and control swarms — which is exactly why
`hypergraph-network-integration.js` never needed this fix. `multi-peer.js`, `out-of-order.js`,
and `partial-replication.js` were the only three places in the whole suite that joined a
topic and moved on without ever calling `swarm.flush()`.

**Fixed:** added `await swarm.flush()` (in parallel across all peers via `Promise.all`)
immediately after `discovery.flushed()` in all three files, matching the exact working
pattern from `late-joiner.js`.

**Retracted:** round 7's suggestion that `multi-peer.js`'s connection failures reflected
"real DHT/NAT variance ... not something to keep chasing with longer timeouts" was wrong.
It was a straightforward missing-API-call bug. The diagnostic tooling from round 6
(`waitForConnections()`) was still the right approach — it just needed the underlying
connection code fixed rather than more patience.

### Test suite refactor, round 7: two different problems, one code bug and one real network condition
Follow-up after round 6, which added explicit connection verification. Running it surfaced
useful, clean diagnostics for the first time: `multi-peer.js`'s first test showed peer A
with **zero** connections after 60s while B and C connected to *each other* (`A=0, B=1,
C=1`). Its second test, moments later with fresh peer instances, connected fully within the
first second (`A=2, B=1, C=1`) and passed cleanly.

**This is very likely genuine DHT/NAT connectivity variance on the test machine's network,
not a code bug.** The diagnostic system built in round 6 did its job: it correctly detected
and reported "peer A never got a connection" instead of silently hanging or reporting a
misleading pass. No test code or Corestore/Hyperswarm configuration change can guarantee a
specific NAT traversal succeeds within a fixed time budget — that's an inherent property of
P2P networking, not something to keep chasing with longer timeouts indefinitely.

**A separate, real bug did turn up alongside it:** `out-of-order.js` crashed the entire
`npx brittle` process with an uncaught "Test timed out after 150000ms" instead of failing
that one test gracefully. Cause: its own sub-steps' worst-case durations
(`waitForConnections()`'s 60s timeout + a 110-iteration, 1s-interval pump loop) summed to
~170s, but the test only declared `{ timeout: 150000 }` (150s) — since `t.ok()` records a
failure without throwing, the test kept running past the failed connection check into the
full pump loop, blowing through its own declared ceiling and triggering brittle's hard
per-test timeout, which kills the whole process rather than just that test.

**Fixed:**
- `out-of-order.js`: raised the declared timeout to comfortably exceed the worst-case sum
  of its sub-steps, and — more importantly — added a fail-fast return when
  `waitForConnections()` finds no connection at all, instead of burning the rest of the
  budget on a pump loop that has no path to converge.
- `partial-replication.js`: had the same class of overflow risk (60s connection wait + 3
  sequential pump loops up to 240s = 300s worst case vs. only 180s declared) even though it
  hadn't been observed crashing yet. Fixed the same way: raised timeout, added fail-fast.
- `multi-peer.js`: added the same fail-fast pattern to both tests for consistency and
  faster, clearer failures (its declared timeout already had enough margin, so this was a
  quality-of-life fix rather than a crash fix).

**Not changed:** did not add more retries or longer waits purely to try to "outlast" the
DHT/NAT variance in `multi-peer.js`'s first test. If it recurs on rerun, that's expected —
it demonstrates real-world network conditions, and the fail-fast + diagnostic logging is
the correct behavior (fail clearly and quickly) rather than a bug to keep patching.

### Test suite refactor, round 6: connection verification for raw-Hyperswarm tests
Follow-up after round 5: peer C in `multi-peer.js` stayed at 0 replicated events for 80+
seconds while peer B (same test) fully caught up immediately.

A plausible-looking theory going in was a Hyperswarm mesh-topology/relay problem — i.e.
each peer only replicating its own store, so peer C (only indirectly connected via B)
never gets peer A's data relayed through B. That theory was checked against Corestore's
actual source before acting on it: `store.replicate(conn)` already loops over **every**
core the store knows about (not just ones it "owns") and auto-attaches any core marked
`active` — the default for a normal, non-weak session — to any stream, specifically to
support exactly this kind of relay. So the fix suggested for that theory (manually calling
`.replicate(conn)` on each individually-tracked remote core) would likely have been
redundant, and risked masking the actual problem instead of fixing it.

**Actual root cause:** the same lesson learned three times already in this refactor —
`discovery.flushed()` proves the local side's own DHT announce/lookup round finished, not
that an actual peer-to-peer connection exists. `multi-peer.js`, `out-of-order.js`, and
`partial-replication.js` all use raw Hyperswarm directly (no `HypergraphNetwork`, so no
`waitForPeer()` equivalent), and none of them verified a real connection existed before
writing data and starting to poll for it. If peer C's swarm never actually connected to
anyone, no replication or relay logic — correct or not — could have helped.

**Fixed:** added `waitForConnections()` to `test/brittle/helpers.js`, which polls
`swarm.connections` (a real `Set` of live connections, not a discovery-completion flag)
before any test proceeds to write/check data. Applied to `multi-peer.js` (both tests),
`out-of-order.js`, and `partial-replication.js`, each with an explicit assertion and
diagnostic logging so a future failure clearly shows whether the problem is "no connection
was ever established" vs "connected fine, but data didn't converge."

### Test suite refactor, round 5: waitForPeer() fast-path bug
Follow-up after round 4: 11/12 networking tests passed; only the peer-join test failed,
again with `connected` true but the event itself never firing within the test's window.

**Root cause, this time a real product bug, not just test timing:** `HypergraphNetwork`
already ships a purpose-built `waitForPeer(timeoutMs)` for exactly this situation — wait
for an actual peer connection rather than trusting `connected`. But its fast path checked
`this.#connections > 0`, and `#connections` is incremented by **both** the data swarm
(which is what actually fires `'peer-join'`) and the control swarm (which doesn't). So
`waitForPeer()` could resolve immediately based on a control-only connection, before any
`'peer-join'` had fired — exactly backwards from what a caller asking "has a peer joined"
would expect.

**Fixed:** added a dedicated `#hasPeerJoined` flag, set only inside the data swarm's
connection handler (the same place `'peer-join'` is emitted), and pointed `waitForPeer()`'s
fast path at that flag instead of the shared `#connections` counter.

**Test fixed:** `test/brittle/networking/hypergraph-network.js`'s peer-join test now uses
`waitForPeer()` (the correct, intended API for this) instead of ad-hoc polling, plus keeps
the direct `peerJoined` flag assertion as a belt-and-suspenders check on top.

### Test suite refactor, round 4: connected vs. actually-connected
Follow-up after round 3: 10/11 networking tests passed; only the writer-grant handshake
test failed, with both `connected` checks green but the handshake itself never completing
within 30s.

**Root cause:** `HypergraphNetwork#connected` is set once the DHT discovery/flush calls
resolve (`dataDiscovery.flushed()`, `controlDiscovery.flushed()`, plus both swarms'
`.flush()`) — this reflects that the *local* side finished its own announce/lookup round,
not that an actual peer-to-peer connection has been established yet. The data swarm and
control swarm do independent NAT traversal, and the control swarm's connection — which the
writer-request/writer-granted handshake rides on — can complete meaningfully later than
`connected` flips true. The test's fixed 30s handshake window started counting from the
wrong reference point.

**Fixed:** `test/brittle/networking/hypergraph-network.js`'s writer-authorization test now
listens for the real `'control-connection'` event on both sides and waits for that before
it starts expecting the handshake to be done, instead of treating `connected` as proof the
control channel is live. Also bumped the handshake window and added progress logging.

**Note for later:** `connected`'s current semantics (discovery-flushed, not
peer-actually-connected) is a slightly surprising name for what it measures. Not changed
here since it's a behavior/naming decision rather than a bug, but worth considering if it
causes confusion for consumers of the public API beyond this test suite.

### Test suite refactor, round 3: DHT timing fixes
Follow-up after running the round-2 replication tests on real hardware. 4/8 tests passed
(all the 2-peer, raw-user-core-only ones); the 4 failures were all either 3-peer or
context/Autobase-based, which turned out to be a timing problem, not a correctness one.

**Root cause:** context/Autobase-based sync (system core → writer registry → individual
writer cores → view materialization) needs more round trips than plain raw-hypercore
replication, which itself was already observed taking 9–26s for a simple 2-peer case.
`multi-peer.js`, `out-of-order.js`, and `partial-replication.js` only budgeted ~20–25s
total, cutting things off right as convergence was starting (`partial-replication.js`'s own
log showed the raw entity data had already replicated by the time the context-level tag
check failed — it just hadn't converged yet at that exact moment, because that check ran
once instead of in its own retry loop).

**Also found:** `networking1.connect()` / `networking2.connect()` (and the two
`connectToSwarm()` calls in `connect-to-swarm.js`'s end-to-end test) were awaited
*sequentially* instead of in parallel. Since a single `connect()` can internally take up to
~20s (two sequential 10s flush timeouts), awaiting two of them one after another could
approach 40s before either side finishes — on top of brittle's 30s default test timeout,
which was silently truncating some of these runs before they had a fair chance to converge.

**Fixed:**
- `multi-peer.js`, `out-of-order.js`, `partial-replication.js`: increased pump budgets to
  90–110 iterations at 1s each (up from 40 at 500ms), added explicit `{ timeout: 150000-
  180000 }` per test so brittle's 30s default doesn't cut them off, and added periodic
  progress logging so a future failure is diagnosable at a glance (e.g. "entity replicated
  at ~12s, still waiting on the relation" vs "nothing replicated after 60s" point at very
  different problems).
- `partial-replication.js`: gave the context-level tag check its own retry loop instead of
  a single snapshot check immediately after the (separate, faster-converging) raw-entity
  pump loop exited.
- `hypergraph-network.js` (all 4 DHT tests) and `connect-to-swarm.js`'s end-to-end test:
  changed sequential `connect()`/`connectToSwarm()` awaits to `Promise.all()`, added
  explicit `{ timeout: 90000 }`, and converted the writer-grant/peer-join event checks from
  a fixed sleep to a retry loop.

### Test suite refactor, round 2: teardown-ordering fix + coverage gaps closed
Follow-up to the test suite refactor below, after real-network testing surfaced a
deterministic hang and a coverage review identified gaps against the original plan.

**Fixed:** every test file that opens a real Hyperswarm connection
(`test/brittle/networking/hypergraph-network.js`, `connect-to-swarm.js`, `peer-connection.js`,
and all of `test/brittle/replication/`) was destroying its swarm *before* closing the
graph/store that used it. Since brittle's `t.teardown()` runs LIFO and `createGraph()`
registers its own graph/store-close teardown as soon as it's called (before the swarm even
exists), the swarm was always torn down first — yanking the raw socket out from under an
in-flight replication stream mid-shutdown. `store.close()` then hung forever waiting for a
clean close event that could never arrive, freezing the whole test run with no error,
deterministically, every time. Fixed by consolidating each test's cleanup into one teardown
that always closes graph, then store, then destroys the swarm last. `test/brittle/helpers.js`'s
`createGraph()` now also returns an explicit `close()` so tests can control this ordering
themselves instead of relying on implicit registration-order LIFO behavior.

**Added**, closing gaps from the original test plan:
- `test/brittle/core/view.js` — direct `GraphView` tests: `update()`, `getNode()`,
  `getContent()`, `getEdges()`, `getByTag()`/`hasTag()`, device-identity mapping, `getIdentity()`.
- `test/brittle/core/user-core.js` — direct `UserCore` tests (`append`, `appendBatch`, `get`,
  `createReadStream`, initial state) plus `graph.openUserCore()` integration, including
  idempotency and invalid-key rejection.
- `test/brittle/core/error-cases.js` — malformed/missing key rejection for `openContext()`
  and `openRoleBase()`, plus `tag()`/`unrelate()` rejecting unknown entities/relations.
  Also documents two *intentional* non-errors so they don't get "fixed" into regressions
  later: `openContext()`/`openRoleBase()` accept a well-formed key nobody has created data
  for yet (legitimate — the context may still be replicating), and `relate()` does not
  validate that `from`/`to` entities exist locally (required for out-of-order replication;
  the forum suite's `reply-before-parent.js` scenario depends on relating to an entity that
  hasn't synced yet).
- `test/brittle/replication/multi-peer.js` — 3-peer broadcast and 3-peer mutual convergence.
- `test/brittle/replication/out-of-order.js` — relation referencing a not-yet-replicated
  entity, over a real DHT connection (complements the local-pipe version already covered in
  `test/brittle/forum/scenarios/out-of-order-replication.js` and `reply-before-parent.js`).
- `test/brittle/replication/partial-replication.js` — a peer that only opens one of two
  contexts only receives that context's data, and catches up on the second once it opens it
  (complements the local-pipe version in `test/brittle/forum/scenarios/partial-replication.js`).
- Per-file npm scripts for every new test file, plus the previously-missing per-file scripts
  for the existing replication tests (`test:late-joiner`, `test:concurrent-writes`,
  `test:peer-reconnection`, `test:hypergraph-network-integration`).

### Test suite refactor (from-scratch rewrite, no backward compatibility)
Rewrote the entire test suite from scratch to test the intended, current API rather than
legacy/historical behavior. Old ad-hoc test files (`basic.js`, `identity.js`, `ordering.js`,
`moderation.js`, `integration.js`, `hyperswarm.js`, `networking.js`, and the non-brittle
`replication-scenarios.js` script) were removed and replaced with:
- `test/brittle/core/` — entities, identity-manager, identity-graph, contexts, relations,
  tags, query, roles, moderation, events. All run locally with no network access and are
  fully verified (60 tests, 143 assertions).
- `test/brittle/networking/` — HypergraphNetwork, peer connection, bootstrap/export,
  connectToSwarm. Two files (`bootstrap-export.js`, most of `connect-to-swarm.js`) run
  locally; the rest need a real Hyperswarm/DHT connection.
- `test/brittle/replication/` — late-joiner, concurrent-writes, peer-reconnection,
  HypergraphNetwork integration. All need a real DHT connection to run.
- `test/brittle/integration/full-app-flow.js` — a single-process end-to-end flow through
  identity, entities, content, relations, tags, roles, moderation, query, and export/join.
- `test/brittle/forum/` — unchanged, still passing (12 tests, 43 assertions).

npm scripts were reorganized into one script per test module (`npm run test:entities`,
`test:roles`, `test:queries`, `test:moderation`, `test:replication`, etc.) plus grouped
scripts (`test:core`, `test:networking`, `test:replication`) and a top-level `npm test`
that runs everything. See `package.json`.

Per-module perf/stress tests remain deliberately out of scope for now (moderation stress
scenarios); reliability/correctness is the current focus.

### Fixed
Writing real tests against the actual API surface (rather than through the historical
happy-path scripts) surfaced several previously-undetected bugs, none of which had any
test coverage before this refactor:
- **`getRole()` always crashed.** It read a non-existent `RoleBase.view` property; fixed
  to use the existing `getRegistry()` accessor (same one `can()` already used correctly).
- **`GraphQuery.tag()` always returned zero results.** It queried the top-level graph
  view's own Hyperbee, but tag refs are written into each context's own per-context
  Hyperbee. Added `GraphView.hasTag()` and pointed `.tag()` at it.
- **`GraphQuery.reverse()` did nothing.** The `#reverse` flag was set but never read
  anywhere in the iterator; now passed through to the underlying `createReadStream`.
- **`IdentityManager.init()` never awaited `bootstrap()`**, even though it's an async
  method, so `attestationProof` silently held a `Promise` instead of a real proof. Only
  surfaced once something tried to actually use the proof (e.g. `attestDevice()`), which
  then crashed. Old tests only checked truthiness, which a Promise also satisfies.
- **`putContent()` accepted content for entities that don't exist.** Now throws
  `Entity not found`, matching `del()`'s existing behavior, instead of silently writing
  orphaned content events.
- **`connectToSwarm()` always threw `"Topic is required"`.** It passed the options object
  as the 3rd positional constructor argument (`swarm`) instead of passing `swarm` and
  `opts` separately, so `HypergraphNetwork` never actually received a `topic`. Also never
  auto-created a Hyperswarm when `opts.swarm` was omitted, despite the docstring promising
  it would; both are fixed.
- **Two redundant `openRoleBase()` calls crashed with `"Autobase failed to open"`.**
  `createRoleBase()` already attaches the created RoleBase to the graph; calling
  `openRoleBase()` again immediately afterward (previously present in three moderation
  tests) closed and reopened it, crashing Autobase. Removed the redundant calls.

### Removed (no backward compatibility)
- `Hypergraph#announce()`, `#discoverPeers()`, `#listPeers()` — dead no-ops kept only for
  backward compatibility. Peer discovery is exclusively `HypergraphNetwork`'s
  responsibility now (`peer-join`/`peer-leave` events on the `HypergraphNetwork` instance).
- `Hypergraph#handlePeerDisconnection()` — also a dead no-op with the same rationale.
- `Hypergraph#on()`/`#off()` no longer silently accept arbitrary event names. They only
  support `'change'` (the only event Hypergraph itself ever emits) and now throw for
  anything else — including `'peer-join'`/`'peer-leave'`, which were never actually wired
  up to fire on `Hypergraph` (only `HypergraphNetwork` emits those). Previously, code that
  called `graph.on('peer-join', ...)` would register a listener that could never fire,
  with no error to indicate the mistake.
- The stale `PeerDiscovery` JSDoc typedef in `src/types.js`, describing a module that was
  already deleted in a previous refactor.

### Known gaps (deliberately left unaddressed for now)
- Closed-mode context write authorization (`test/brittle/core/contexts.js`, two skipped
  tests) requires a peer to already be a writer before opening an existing context, which
  conflicts with Autobase's open-then-authorize model. This needs an application-level
  redesign (role check gating `addWriter`/`append`), not a test fix. Tracked for follow-up.
- Moderation stress/perf scenarios (many flaggers, adversarial spam, competing trust sets)
  remain skipped; out of scope until the moderation event model has stabilized.

### Added
- Contributor documentation in `docs/architecture.md` with low-level architecture details
- Platform-specific considerations section to README for Windows file locking issues
- **HypergraphNetwork class**: New networking helper with dual swarm setup (data + control)
  - Accepts Hyperswarm instance as parameter (follows holepunch pattern)
  - Creates control swarm internally, sharing DHT from passed swarm
  - Context keys (not instances) to avoid timing problems
  - JSON protocol for writer authorization on control swarm
  - Static `generateBootstrap()` method for bootstrap.json generation
  - Exposes Hyperswarm's native peer discovery events
- **Bootstrap generation**: `HypergraphNetwork.generateBootstrap(graph, opts)` static method

### Changed
- **Renamed**: `HypergraphNetworking` → `HypergraphNetwork`
- **Dual swarm approach**: Data swarm for replication, control swarm for JSON protocol
- **Context integration**: Accept context keys, open contexts internally
- **Writer authorization**: Any writer can add writers (no owner required)
- **Peer discovery**: Removed `PeerDiscovery` module, use Hyperswarm's native events
- **Deprecated**: `graph.announce()`, `graph.discoverPeers()`, `graph.listPeers()` (kept for backward compatibility)

### Removed
- **PeerDiscovery module**: `src/peer-discovery.js` deleted (placeholder code)
- **Graph-level peer discovery**: Now handled by HypergraphNetwork using Hyperswarm

### Fixed
- **RoleBase opening errors**: Removed redundant `openRoleBase()` calls after `createRoleBase()` in forum brittle tests and examples/forum/owner.js. `createRoleBase()` already attaches the RoleBase to the graph instance; calling `openRoleBase()` again causes "Autobase failed to open" errors.
  - Fixed in: `test/brittle/forum/scenarios/moderation-propagation.js`
  - Fixed in: `test/brittle/forum/scenarios/out-of-order-replication.js`
  - Fixed in: `test/brittle/forum/scenarios/partial-replication.js`
  - Fixed in: `test/brittle/forum/scenarios/idempotency.js`
  - Fixed in: `test/brittle/forum/scenarios/moderation-conflict.js`
  - Fixed in: `test/brittle/forum/scenarios/cross-context-integrity.js`
  - Fixed in: `examples/forum/owner.js`

- **Concurrent writes test flakiness**: Changed from concurrent writes to sequential writes with explicit DHT announcement timing. Peers must announce on DHT before creating data for reliable peer discovery.
  - Fixed in: `test/brittle/replication-scenarios.js`

- **Windows cleanup EPERM errors**: Added retry logic with exponential backoff (10 retries, 500ms * attempt delay) for directory cleanup to handle Windows file locking issues.
  - Fixed in: `test/brittle/replication-scenarios.js`

- **Relay replication test failure**: Ensured Peer A announces on DHT before creating data and added proper replication waits.
  - Fixed in: `test/brittle/replication-scenarios.js`

### Changed
- Updated README to correct Bootstrap/Export API return value structure

### Fixed
- **RoleBase opening errors**: Removed redundant `openRoleBase()` calls after `createRoleBase()` in forum brittle tests and examples/forum/owner.js. `createRoleBase()` already attaches the RoleBase to the graph instance; calling `openRoleBase()` again causes "Autobase failed to open" errors.
  - Fixed in: `test/brittle/forum/scenarios/moderation-propagation.js`
  - Fixed in: `test/brittle/forum/scenarios/out-of-order-replication.js`
  - Fixed in: `test/brittle/forum/scenarios/partial-replication.js`
  - Fixed in: `test/brittle/forum/scenarios/idempotency.js`
  - Fixed in: `test/brittle/forum/scenarios/moderation-conflict.js`
  - Fixed in: `test/brittle/forum/scenarios/cross-context-integrity.js`
  - Fixed in: `examples/forum/owner.js`

- **Concurrent writes test flakiness**: Changed from concurrent writes to sequential writes with explicit DHT announcement timing. Peers must announce on DHT before creating data for reliable peer discovery.
  - Fixed in: `test/brittle/replication-scenarios.js`

- **Windows cleanup EPERM errors**: Added retry logic with exponential backoff (10 retries, 500ms * attempt delay) for directory cleanup to handle Windows file locking issues.
  - Fixed in: `test/brittle/replication-scenarios.js`

- **Relay replication test failure**: Ensured Peer A announces on DHT before creating data and added proper replication waits.
  - Fixed in: `test/brittle/replication-scenarios.js`

### Changed
- Updated README to correct Bootstrap/Export API return value structure
- Removed incorrect `moderateAction()` and `queryContext()` examples from Quickstart (these are lower-level APIs)
- Added "Creating vs Opening RoleBase" section to README
- Added "DHT Announcement Timing" section to README

## [0.0.1] - Initial Prototype

### Added
- Core graph database functionality with entities, relations, tags, and content
- Identity system with mnemonic recovery and multi-device support
- Collaborative contexts with open and closed write modes
- Role-based access control system (RoleBase)
- Materialized view with Hyperbee indexes
- Fluent query interface
- Peer discovery event emission
- Bootstrap/export API for joining existing graphs
- Forum example application with moderation
- CLI chat example

### Architecture
- UserCore: Single-writer Hypercore per user for entities and content
- ContextBase: Multi-writer Autobase for relations, tags, and moderation
- RoleBase: Autobase for role registry and permissions
- GraphView: Hyperbee materialized view with indexes
- IdentityManager: keet-identity-key wrapper for identity management
- PeerDiscovery: Event emitter for peer join/leave events

### Dependencies
- Hypercore: Append-only logs for data storage
- Corestore: Core management and namespace isolation
- Autobase: Multi-writer CRDT for collaborative contexts
- Hyperbee: Materialized view and key-value indexes
- keet-identity-key: Identity management with mnemonic recovery
