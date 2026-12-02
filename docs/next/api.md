# API

`require('hypergraph/next')`. Concepts: [concepts.md](concepts.md); "deleted" and "incomplete" for your users: [deleting-and-incomplete.md](deleting-and-incomplete.md).
The forum in `test/next/forum/forum.js` uses all of it; the generated reference (`npm run docs`) has every
parameter, default, return value and error code. Testing your app: [testing.md](testing.md) (`hypergraph/testing`).

Every key the API gives out (record ids, space keys, identity and device keys) is a short string.
Reads return `{ items, complete }`, `{ record, complete }` or `{ value, complete }` (see
[concepts.md](concepts.md#complete-answers)). Errors are `HypergraphError` with a `code`.

Two rules: **reads answer at once** from what this device holds, `complete` saying whether
something it knows of is still on its way (a read waits only when you give it `{ timeout }`); and
**everything a read returns has an event** that says when to read again
([Knowing when to read again](#knowing-when-to-read-again)).

## Open, identity, network

```js
const { Hypergraph } = require('hypergraph/next')

const hg = await Hypergraph.open('./data', {
  types,                 // your record types (below); none for an engine of many apps (a browser)
  rules,                 // your app's rules (below)
  mnemonic: undefined,   // a recovery phrase, to restore an identity in a new folder
  password: undefined,   // keeps the recovery phrase sealed by it from the first moment
  maxAnnounced: 32,      // spaces kept open and online (pinned, own, recent); 8 on a phone
  maxOpen: 64,           // spaces open at once, at most; 16 on a phone
  idleMs: 120000,        // another space closes this long after its last use
  memory: undefined      // bytes open spaces may take (estimated), besides maxOpen
})
hg.identity.publicKey            // the person
hg.device.publicKey              // this device
await hg.recoveryPhrase()        // 24 words to write down
await hg.protectRecoveryPhrase(password)   // keep them here behind a password: recoveryPhrase(password)
await hg.forgetRecoveryPhrase()            // or erase them from this device
await hg.connectToSwarm()        // find the members of every space, now and later
await hg.close()
```

Right after showing the recovery phrase, ask the person what to do with it: keep it on this device
behind a password (`protectRecoveryPhrase`), or forget it here because it is written down
(`forgetRecoveryPhrase`). Until they choose, it stays in the instance folder as is, readable by anything
that can read that folder. On Linux and macOS the file is readable by its owner only (mode 0600) and a new
instance folder is its owner's only (0700); on Windows the folder's own permissions apply (a user's profile
folder is private to that user by default). Better: ask for the password before creating the account and open with
`{ password }` (also with `mnemonic` or `joinCode`): the phrase is then never in the folder in plain
text. This device keeps its identity either way; the phrase is needed to restore the identity on
another computer, and to add or remove a device.

### I2P: hiding the IP

Everyone a person replicates with sees their IP. To read and post without showing it, open over I2P, through a
local I2P router's SAM bridge (the app runs the router; HyperBrowser runs one per install):

```js
const hg = await Hypergraph.open('./anon', {
  transport: 'i2p',      // 'normal' (default): Hyperswarm only; 'dual': Hyperswarm, and I2P for I2P-only peers
  sam: { port: 7656, bootstrap: ['<address>:1'] }   // the router's SAM port (127.0.0.1); helpers' I2P addresses
})
hg.on('transport', ({ state, tries, reason, address }) => {})   // 'connecting' (with why), then 'ready'
// ontransport: (e) => {} in open()'s options gets the same from the start: 'i2p' waits in open() for I2P
hg.i2pNodes()            // ['<address>:<port>', ...]: DHT nodes inside I2P it met, for sam.bootstrap next time
```

- `'i2p'`: I2P only. `open()` resolves once the session's tunnels are built (seconds to minutes; `'transport'`
  says how it goes) and keeps retrying while the router can't be reached; it never falls back. If the router stops
  later, `'transport'` says `'connecting'` again, and `'ready'` once a new session (a new address) is up. Hyperswarm,
  HyperDHT and UDP are never loaded. Each open has a fresh I2P address, its key never saved. Adding a device
  (`addDevice`, `joinCode`) throws `NOT_ALLOWED`; restoring with the recovery phrase works. This device holds no
  circle member's spaces (no holder).
- `'dual'`: Hyperswarm as with `'normal'`, and I2P beside it once its tunnels are built, so I2P-only people reach
  this device; data crosses between the two halves by replication through it. One person reached both ways keeps
  the Hyperswarm link.
- Over I2P, members find a space in a DHT inside I2P, started from `sam.bootstrap` (helpers listen on I2P too). A
  helper opens with `sam: { node: true }`: a full node of that DHT, its I2P address the same at every open.
  Addresses already known for a space are dialed at once, beside that lookup. An invite's `timeout` counts from
  the first connection (up to 5 minutes), not from the call: an I2P link takes 5 to 20 s.
- Slow: chat and forums are fine, big files take minutes (about 0.1 MB/s).

## Devices and the personal space

One person, several devices (a laptop, a phone), one identity. A device already in shows a code; the
new device is opened with it:

```js
// On the laptop:
const { code, added } = await hg.addDevice({ password })   // show `code` as text or a QR code
const device = await added                                   // { publicKey, name }, or null if it expired (10 min)
// On the phone, in an empty folder:
const phone = await Hypergraph.open('./data', { types, rules, joinCode: code, deviceName: 'phone' })

await hg.devices()                      // [{ publicKey, name, current }]; hg.on('devices', () => {}) when it changes
await hg.removeDevice(lost.publicKey, { password })   // or { recoveryPhrase: words }
await hg.setSetting('theme', 'dark')    // any JSON value, the same on every device
await hg.settings()                     // { theme: 'dark' }; hg.on('settings', () => {}) when one changes
hg.personal                             // the personal space
await hg.personal.put('held', { path: '/music/a.mp3', holder: hg.device.publicKey })
```

The new device receives the **recovery phrase** over the pairing connection (encrypted to it): ask the
person to protect it there with that device's own password (`protectRecoveryPhrase`), as after signing
up. Adding a device needs the phrase (`password` if it is protected on this device, `recoveryPhrase` if
it was forgotten here), and so does **removing a lost device**: a removal is signed by the identity
key, never by a device alone, so a stolen device without the password can't remove yours. A removal
applies in every space: what the lost device wrote up to where you hold it stays, nothing after counts,
for everyone, newcomers included. The lost device's own app gets `DEVICE_REMOVED`.

**Decision rights follow devices.** If you are an owner, admin or moderator somewhere, every device of
yours records decisions there with no extra step (each claims its right, and any member able to record
decisions lets it, your other device included), and a removed device loses that right in every space:
whatever it decides after the removal counts for nobody. A device made by another device never counts:
every device proves itself straight from the identity.

Records show the person: `author` is the identity on every device, `device` is the device that wrote
the current version. Every device joins the spaces any of them created or joined, and shares the
settings. The **personal space** is shared by your devices only: nobody else can find it, its blocks
are encrypted, and anything someone else writes into it is ignored. Put your app's own private records
there (declare their types in `types` like any other). It isn't listed in `hg.spaces()`.

The **latest change wins** across devices: a change made on a device after it has seen an earlier one
wins, even if the other device's clock is ahead (see [concepts.md](concepts.md#latest-wins)).

## Types

```js
const types = {
  post: { fields: { title: 'string', text: 'text' } },
  comment: { fields: { text: 'text', on: 'link' }, links: { on: ['post', 'comment'] } },
  vote: { fields: { value: 'int', on: 'link' }, links: { on: ['post', 'comment'] }, onePerMember: true },
  page: { fields: { title: 'string', body: 'text' }, editable: { permission: 'edit-pages' } },   // a wiki
  note: { fields: { text: 'text' }, editable: 'members' },                                      // any member edits
  theme: { fields: { css: 'text' }, put: { permission: 'decide' } }                              // owner and admins put
}
```

Field kinds: `string`, `text`, `int`, `uint`, `float`, `bool`, `bytes`, `ref` (content held elsewhere:
`{ src: [addresses], size, type, digest }`), `link` (a record), `space` (a space). `links` limits what a
link field may point at: your app refuses to write anything else (`INVALID_RECORD`), and a record from a
modified app pointing elsewhere is kept with that link ignored (the field reads `null`, the record isn't in
`linked()`, `count()`, `sum()` or `query().on()` of its target). `onePerMember`: only each member's latest counts (per its first link field).
`index: [['forum', 'stamp']]` adds a query by field (`where`; records with no value in those fields aren't in it). `editable` says who may edit a record
besides its author: `'author'` (the default), `'members'` (any member), or `{ permission }` (members whose
role has that permission, e.g. one you define with `defineRole`; see [Shared editing](#shared-editing)).
`scoped: { parent: 'field' }` puts the type in a tree whose per-folder write rules `setRule` sets
([Folder rules](#folder-rules-who-writes-where)). `put` says who may write one: `'members'` (the default: anyone who may write) or `{ permission }`, your
app's or hypergraph's own (`'decide'`: the owner and admins; `'moderate'`: moderators up). Anyone else's
`put` throws `NOT_ALLOWED`; one from a modified app is in no list, count or sum, and `get` gives
`record: null`. Losing the permission works like losing an edit permission: what they put up to the cut
stays. Taking `decide`, `moderate`, `invite` or `roles` from a role you defined has no cut: its members'
records of such types stop counting (give them another role instead). `shared: true` (opt-in, never the
default) is for app state written once that every member needs, newcomers included: a site's record, a
member's name. In a private top space its records are sealed with a key from the space's disk key, not a
chain, so a newcomer to a secure conversation reads them though they came before it; holders without the
disk key read nothing. The limit: a removed member keeps the disk key, so it reads later shared records
too, until the space is renewed (`secure()`). A shared type may have no `text` or `bytes` field
(`INVALID_TYPE`): it never holds content. In a private sub-space it is sealed like any other type. Field
names `id`, `type`, `author`, `device`, `stamp`, `edited`, `futureStamp` are taken by the record.

**Each space has its types.** A space records its types (`createSpace` records your app's, or the
`types` you give it); every member reads, checks and indexes the space's records with the space's
types, whatever their own app declares, so members on two app versions see the same fields.
`space.types()` lists them (as `hg.types()` lists your app's) and `space.typesVersion` says which
version the space has. When the owner's or an admin's app opens a space that has at least one of its
types and declares more than the space has (types, fields at the end, indexes), it records the next version,
and every member uses it from then on; the space's types the app doesn't declare (another admin's newer
app's, a site's) stay. Until then, writing a type or field the space doesn't have throws
`INCOMPATIBLE_TYPES` ("this space doesn't have ... yet"). One engine can hold spaces of different apps,
each with its own types. A space opened by key before its types arrived (a visitor, a browser with no
types of its own) reads a type it doesn't know yet as empty and `complete: false`; once the space is
complete, an unknown type throws `INVALID_TYPE`.

**A space's own types.** An engine serving many apps' spaces (a browser of sites) can't declare
every site's types when it opens. The owner or an admin adds them to one space:

```js
await space.declareTypes({ post: { fields: { title: 'string' } }, vote: { fields: { on: 'link', value: 'int' }, links: { on: ['post'] } } })
```

Same form as `Hypergraph.open`'s `types`; links may point at the space's types. The types named replace
the space's version of them, the others stay; the same rules as between app versions apply (anything but
an addition: `INCOMPATIBLE_TYPES`, nothing recorded). Anyone else: `NOT_ALLOWED`; a sub-space has its top
space's types (`NOT_ALLOWED`: declare them there). It resolves once this device reads with them; the same
declaration again records nothing. Every member then reads, checks and indexes them, whatever their app.
A site's handle (`hg.scope`) has it too.

**App versions.** Members never all update at once, so between versions you may only add fields at the
end of a type (a link field with its `links`), add types and add indexes. An app whose declaration
changes a space's types in any other way (reordering or retyping a field, changing `editable`, `put`,
`onePerMember` or a link field's targets) gets `INCOMPATIBLE_TYPES` from that space's calls, naming the
type and the field; the app opens and its other spaces work. An older app (fewer types or fields) is
not a change: it reads the space with the space's types, the fields it doesn't declare included, and its
edits keep them. When a space's types gain an index or a type it holds records of, that space alone is
indexed again from its logs (seconds for a big space; reads say `complete: false` meanwhile).
App `rules` are code: a newer version refusing what an older one accepted makes members disagree, so make
new rules accept what earlier versions wrote (see [App rules](#app-rules): mismatches are detected).

## Many spaces: open while used, pinned, online

An engine may hold hundreds of spaces (every forum, chat or site the person joined). Only some stay open
and online: the pinned ones, the person's own, then the most recently used, up to `maxAnnounced`. Any
other opens by itself on its first call, closes `idleMs` after its last use, and at most `maxOpen` are
open (the least recently used closes first). Nothing to manage: `hg.space(key)` works whether it is open
or not, and every async call opens it. `Hypergraph.open` opens the kept-open ones, except one whose decisions
aren't all on this device yet (a device just added, a process killed while they downloaded): it opens
once `connectToSwarm()` reaches a peer holding them (`await space.ready()` before its sync getters).
`close()` returns whatever is still opening.

```js
hg.spaces()                    // [{ key, name, parent, opened, pinned, own }]
const forum = hg.space(key)    // open or not
await forum.query('post').latest(20)   // opens it if needed
await forum.ready()            // before sync getters that need its decisions: state, subspaces(), status()
const release = await forum.hold()     // keep it open (a page showing it); release() lets it go
await hg.pin(key)              // a bookmark: kept open and online, on every device of the person
await hg.unpin(key)
hg.pinned()                    // [key]
hg.setSeedRank(key, 3)         // the app's order for the slots: lower first; null: never announced (see below)
```

**Seed rank.** A device announces at most `maxAnnounced` topics, and an app that holds spaces for other
people knows which matter more (a space it mirrors, one that is rare) than the engine can. `hg.setSeedRank(key,
rank)` sets it for a top space (a sub-space takes its top space's rank; `key` may be a space not held yet).
Order of the slots and of the kept-open set, one for both: pinned and circle spaces, the person's own, spaces
with a rank (lowest first), the rest (most recently used first); inside a rank, most recently used first. `null`:
not for announcing, so no slot and not kept open, unless it is pinned, own or in use now (it looks for peers
while in use). `undefined` forgets the rank. In memory only: set it at each start and when the policy changes;
a change re-ranks at once, and a topic that leaves the slots only looks for peers. Circle holding is not
counted against the slots. Throws a `TypeError` for a rank that is not a number, `null` or `undefined`.

Live views, `on(...)` listeners and app protocols keep their space open. A closed space's `peers()` is
`[]`; `name` and `parent` read without opening it.

## A site's handle (a web view)

A browser running many sites on one engine gives each site a handle on its own space and that space's
sub-spaces, nothing else: not the other spaces, the personal space, the recovery phrase, devices or
budgets.

```js
const site = await hg.scope(siteKey, { identity: 'main' })  // or hg.scope(inviteLink, ...)
await site.put('post', { title: 'Hello' })    // every Space call of that space
site.query('post').live(render)
site.on('change', onChange)                   // its own events only
const sub = site.subspace(subKey)             // one of its sub-spaces; any other: NOT_ALLOWED
site.identity                                 // { publicKey }
site.moved; site.movedTo; site.renewal        // read only: renew() and trimHistory() are not on a handle
await site.close()
```

By default a site will act under a key of its own, derived from the person's identity and not linkable to
it; `{ identity: 'main' }` shows the person's identity, only after they said yes to that site. Site keys
are not built yet: `hg.scope(key)` without `{ identity: 'main' }` throws `NOT_SUPPORTED`.

## Phones

```js
await hg.suspend()   // to the background: topics paused, connections suspended, spaces not in use closed
await hg.resume()    // back: the space in use is still open, the pinned and recent ones open again
hg.suspended
```

A call on a closed space while suspended throws `SUSPENDED`.

## Spaces and invites

```js
const forum = await hg.createSpace({ name: 'Hypergraph fans' })
const link = await forum.createInvite({ role: 'member', uses: 10, expires: Date.now() + 7 * 864e5 })
const many = await forum.createInvite({ uses: Infinity })   // a link for anyone who gets it, until revoked
await forum.makePublic()                                   // open to everyone, for good (owner, admin)
forum.isPublic                                             // true once public
const open = forum.publicLink()                            // the space's one public link, the same on every member
await forum.setWriteLimit({ records: 20, periodMs: 3600e3 })   // each device posts at most 20 records an hour
const both = await forum.createInvite({ subspaces: [staff] })  // also gives the role in the private sub-space
const joined = await hg.redeemInvite(link)                 // on the newcomer's app: resolves once let in
await hg.redeemInvite(open)                                // a public link: in at once, no admin online needed
await forum.revokeInvite(many)                             // no one else gets in with it; members stay
await forum.redemptions(link)                              // [{ identity, at }]: who came in with it
hg.spaces()            // [{ key, name, parent }]
hg.on('spaces', (spaces) => {})   // the list changed: a space joined (here or on your other device), left,
                                  // or a listed space's name or parent arrived or changed
hg.space(forum.key)    // the Space
await hg.leaveSpace(forum.key)   // drops it, and its sub-spaces, from this device
forum.on('change', ({ types, records }) => {})   // records changed: records [{ id, type, deleted }]
```

**Leaving** (`leaveSpace`) closes the space on this device and deletes what this device holds of it (its
logs, its records in the index), its sub-spaces held here included. It changes nobody's membership: the
other members keep everything, your posts included, and your other devices keep the space. This device
doesn't open it again (though your personal space still lists it) until you join it again with an invite
or its public link; its sub-spaces left with it come back with it. `NOT_FOUND` if it isn't held here.

**Who can read a space**: only peers that know its key (its members, and whoever holds an invite link, which
carries it). Members meet on a topic derived from the key, which DHT nodes see; a peer knowing only the topic
can't open the space's channel, so it gets no log key and reads nothing.

A link is signed by its maker and holds no key; send it any way you like. One use by default. It works
while its maker is offline, as long as some member able to record decisions (the owner, an admin) is
online. Who may invite to what: a role with `invite` (owner, admins), to a role below theirs, or to
`member` and `guest`; never to owner. A role your app defines with `invite` may also invite to **itself**
when it has no power over others (no `moderate`, `roles` or `decide`): friends invite friends, who invite
theirs, and nobody can mint a moderator or an admin. Leave `invite` out of every role but admin's for
admins-only invites. `redeemInvite` waits up to 30 s (connecting alone can take a few
seconds on a real network; `{ timeout }` overrides it) and says why when it is refused: `INVITE_EXPIRED`, `INVITE_USED_UP`, `INVITE_REVOKED`,
`NOT_ALLOWED` (its maker may not give that role, or you are banned), `CIRCLE_FULL` (a circle has 50); `INVITE_INVALID` if nobody able to
let you in answered in time (try again later). The maker or an admin revokes a link. Joining never
lowers a role someone already has.

An invite can list sub-spaces of the space (`subspaces`: Space objects or keys): the newcomer gets the
same role in each, a private one included, so one link lets someone into the forum and its private room.
Its maker must be able to invite to that role there (`NOT_ALLOWED` otherwise, with the reason); a sub-space
not inside this space is `NOT_FOUND`.

**Public spaces**: `makePublic()` (who may decide) opens a space to anyone, **for good**: the
space's public link (`publicLink()`, its key in link form, the same on every member; `NOT_ALLOWED` before
it is public) lets anyone in with no decision and no admin online, as a public Discord server's link. In a
public space anyone the decision log doesn't name counts as `member` unless banned; joining writes nothing
anywhere, so a silent account costs nobody anything. It can't be made private again, nor its link revoked
(`revokeInvite(publicLink)` is `NOT_ALLOWED`): nothing orders a log's first block against the decision log,
so no member could tell a join from before a "close" from one after. Floods are handled by bans and the write
limit; `removeRole` on a public joiner is refused (they'd be back at once: ban them). A sub-space isn't
public because its space is, nor the other way round (`sub.makePublic()` for a sub-forum anyone may post in).
A private space or sub-space can't be made public (`NOT_ALLOWED`; peers ignore such a decision too):
whoever joined would be given its key.
Invite links (`createInvite`) work as before in a public space: recorded by a decider, counted, revocable,
for any role. `redeemInvite(publicLink)` resolves once a peer holding the space was reached and the space
is public; `INVITE_INVALID` "This space isn't public" if it isn't, or after the timeout if no one was
reachable. `redemptions(publicLink)` lists the public joiners this member knows of (`at: null`).

**Packs** (an app shipping public spaces with it). `await hg.exportSpaces(keys, folder)` writes what a
visitor would download of the public spaces `keys` (held here; a sub-space by its own key): each space's
decision log and accepted logs, whole and signed by their writers, and `spaces.json` listing them. Nothing
else leaves: no key pair, identity, personal space or setting. `NOT_ALLOWED` for a space that isn't public.
`await hg.importSpaces(folder, { timeout })` joins them with nobody online, as `redeemInvite(publicLink)`
does once a peer answers: every block is checked against its writer's signature, every log by the space's
rules; only public spaces are kept, all or none; resolves to their keys. A core held here already as long or
longer is left as is (an older pack never takes a space back); later blocks come from peers as usual.
`IMPORT_INVALID` if blocks are missing or changed, or a space isn't public. The folder is only read (it may
be inside a read-only app); its Corestore has a random root key of its own, which signs nothing.

**Write limits** (open spaces): `setWriteLimit({ records, periodMs })` (who may decide; `null` lifts it)
lets each device's log count at most `records` records within any `periodMs`. Every member judges it the
same way, so a record beyond it counts for nobody (a member who was there and a newcomer agree); your app's
`put()`, `edit()` and graph calls refuse it first (`NOT_ALLOWED`, saying when the device may write
again). Deleting is always allowed and never frees room. Raising or lifting the limit brings refused
records back (their authors hold them). The limit is judged on records' stamps: a modified app can only
get past it by stamping its records ever further in the future, where every member sees them as
`futureStamp`.

## Sub-spaces and private spaces

```js
const news = await forum.createSubspace({ name: 'News', writeRoles: ['moderator'] })  // only moderators post
const staff = await forum.createSubspace({ name: 'Staff', private: true })            // read by who is let in
const guests = await forum.createSubspace({ name: 'Guests' })
const link = await guests.createInvite({ role: 'guest' })   // a guest of the sub-space only
forum.subspaces()        // [{ key, name, private }], sync: the sub-spaces right inside it; one you are in
                         // is listed once hg.space(key) opens it ('spaces' fires then)
news.parent              // the forum's key; null for a top space
staff.private            // true
await staff.setRole(someone, 'member')   // let a forum member into the private room
await staff.removeRole(someone)          // and out: the key changes, they can't read what comes next
const club = await hg.createSpace({ name: 'Club', private: true })   // a private top space
await club.setHistory('hidden')   // a secure conversation: newcomers read from their join on ('visible', the default: everything)
club.history                      // 'visible' | 'hidden'
await club.setDisappearing(24 * 3600 * 1000)   // records go after a day, on every device (null: off)
club.disappearing                 // ms | null
await club.rotateKey()            // a leak suspected: a new key now (who may decide or moderate)
club.on('devices', ({ identity, device, added }) => {})   // a member added a device (secure conversations)
await forum.put('shortcut', { title: 'See News', to: news })          // a 'space' field: a link to a space
hg.space(record.to)      // follow it: the Space if you're in it, NOT_FOUND otherwise (an invite lets you in)
```

A **sub-space** is a space inside another (a sub-forum, a folder with its own rules). Members of the
parent have it at once, without joining (`hg.spaces()` lists it with its `parent`); it has the parent's
members and roles, then its own: roles given in it (`setRole`, `createInvite` on the sub-space), guests
who exist only there. It can be stricter: `writeRoles` (only those roles post; the owner and admins
always may). Its storage policy is the parent's until it sets its own (`setPolicy` on the sub-space). A ban or a removal in the parent always applies in every sub-space below it, whatever
arrives first. Only who may decide creates one (`NOT_ALLOWED` otherwise); nothing splits by itself.
Sub-spaces nest. Its decisions are kept in the parent's decision log, so it needs no settling of its own.

**Closed or private?** A space that isn't private is *closed* for writing (only members' records count) but
not for reading: anyone holding its key reads everything in it, and every member's device holds the key — so
a member you remove (or ban) can go on reading what is written afterwards, from any member who still serves
the space to them. Only a **private** space stops removed members from reading what comes after their
removal. Choose private for anything a removed member must not keep seeing (a staff room, a club's
discussions); closed is enough for a public forum where only writing is restricted.

A **private** space or sub-space is read only by its members: for a private sub-space, the people given
a role in it plus the parent's owner and admins (plain members of the parent see that it exists, not
what is in it). Whoever relays or stores its data without being let in can't read it. Content is
sealed with a key every member's device receives from another member who holds it, so a newcomer reads
once such a member is online. When someone loses access (removed, banned there or in the parent, a
device removed), a member who may decide or moderate changes the key before writing again, and those
who left can't read what is written after; what came before stays readable to them. Each new key unlocks
the ones before it, so a newcomer reads the whole history; with `setHistory('hidden')` (who may decide;
private spaces only, `NOT_ALLOWED` otherwise) the space is a **secure conversation** (below): a newcomer
reads from its join on, and what came before doesn't count as missing for it (its reads are complete).
A member's new device is a newcomer too. A member that
can't read (no key) answers `complete: false`. One that may not read it any more (removed, or only
relaying it) is told at once: `status().access` is `'none'` and reads answer immediately with
`{ items, complete: false, access: 'none' }` instead of waiting for keys that will never come; a member
whose key hasn't arrived yet is `'waiting'` (reads answer at once, incomplete; `status` fires when it
turns `'full'`). A record someone wrote in the clear in a private space is
listed as `unreadable: true`, never with its content. Keys are never shown: not by `inspect()`,
`status()`, errors or the inspector.

`rotateKey()` changes the key by hand (a device stolen, a leak suspected), as a removal does: who may decide
or moderate (`NOT_ALLOWED` otherwise, and for a space that isn't private); it resolves once the new key is
recorded, granted to every member's device. Removals already change it by themselves.

**Secure conversations** (`history: 'hidden'`). Each record has its own key, one step down a chain of its
writer's device, and each device erases a key once the record goes. What a stolen device's keys open is
what it still keeps; a copy of its keys taken once stops reading after two key changes. In practice:

- **Joining takes a key change.** A newcomer, a member's new device or a restored identity reads from the
  first key change made after it joined, by a member who may decide (at least 3 s after the last one; a
  newcomer that may decide makes it itself after 30 s if no one did). `status().access` is `'waiting'` until then and writes wait for it (5 s,
  then `NOT_ALLOWED`). What was written before, even a moment before by a device that hadn't heard of it,
  is never read by it and never counts as missing.
- **The key changes by itself**: for each newcomer, after a removal, every 7 days, and after 1,000 records
  by one writer, made by any device that may decide when it is online.
- **A device offline for weeks** writes with the last key it holds; members read it when it is back. The
  limit: a member removed while it was away reads those records too.
- **Late or missing blocks**: a device keeps the keys it stepped over for 90 days. Past that it asks the
  author's devices, which send the key sealed to it alone if it was let in then and still is, and if the
  record still exists; otherwise, 30 days later, the record counts as gone, not missing.
- **`setDisappearing(ms)`** (who may decide; at least a minute, `null` off): every member's device erases
  the keys of records older than that and drops them; a device that may decide also trims them about
  hourly (`trimHistory`), so holders free the room. A modified app can still keep what it read: say so in
  your app. A copy of a device's keys taken before the timer still opens those records from blocks someone
  kept.
- **Devices**: `members()` gives each device `added` (when it joined), and `'devices'` fires when a member
  adds one, so your app can show "X added a device". `status().warnings` has `MANY_DEVICES` past 200
  devices (each key change seals a key to every one, about 512 B each).
- **Limits**: a member whose role can't write publishes no prekey, so it can't read a secure conversation;
  `secure()`/`renew()` keep the old records readable with the old keys; switching to `'visible'` gives
  newcomers what comes after the switch, never the hidden part. Keys live in this device's engine folder
  only (its own table), never replicated: a copied engine folder holds them.

**On disk.** A private top space is also encrypted on disk, as the personal
space is: its decision log, every member's log and its sub-spaces' logs. Whoever holds its data without being
let in (a copied disk, a relay, a helper) sees how many blocks there are and their rough sizes, nothing else (each
record is padded before it is encrypted: 256 B at least, then Padmé, about +30% on a forum): not the
members, the record types, the name or when anyone wrote. Its invite links carry a check of that key, never
the key: the member who records a newcomer's redemption sends it the key, sealed to its device, and the
person's other devices get it from the personal space. So joining a private space needs a member who may
decide online, as before; a link that is refused gets its reason as before (`INVITE_USED_UP`,
`INVITE_REVOKED`, `NOT_ALLOWED`), sent by that member since the newcomer can't read the space yet. The disk key never changes: a removed member keeps it (members and timing, never
what is written after the removal). Not covered: a private sub-space of a space that isn't private (its
decisions are in its parent's log, readable by its parent's members), and private spaces made before.

## Renewing a space and trimming its history

```js
const fresh = await club.secure()                  // rotateKey() now, then renew(): owners and admins, private top spaces
const fresh2 = await club.secure({ forget: true }) // ...and everything written before now is deleted
const fresh3 = await club.renew()                  // the renew alone
club.moved        // true once it renewed (read-only: writes and decisions throw MOVED)
club.movedTo      // the new key (z32); null for a removed person (they never learn it)
hg.space(club.key)                                 // the new space: links and bookmarks follow by themselves
fresh.renewal     // { from, waiting }: waiting while no other owner's or admin's device has opened it
fresh.status().warnings                            // RENEW_WAITING meanwhile: keep this device online
club.on('moved', ({ to }) => {})                   // another device renewed it (to: null when you were left out)
await forum.trimHistory({ before: Date.now() - 90 * 24 * 3600 * 1000 })  // keep the last 90 days (any top space)
```

**Renew** gives a private space a new decision log, new logs and a new disk key: for after an incident or a
ban, when the content key alone (`rotateKey()`) isn't enough. Who keeps the old disk key and the old cores
can read, after `rotateKey()` alone, everything but content: the whole decision log (who joins and leaves,
roles, bans, moderation, timing), and each record's type, time, author, size and edit/delete target. After a
renew they get nothing of what comes next: the new space's address is sealed to each current member's
device, so they don't even learn where it went. Holders (circles, helpers) see what they saw before: sizes
and timing, never content or members.

- The **history** stays: the old logs are the new space's history, read with the old key, with the same
  record ids (links, edits and deletes keep working; nothing is copied, nothing is downloaded again). What
  removed people could read before, they still can; nothing they couldn't.
- **Members** come along without new invites; removed people don't; old invite links stop working
  (`INVITE_REVOKED`). Roles, bans, moderation, types and settings are carried. **Sub-spaces** come along
  with new keys. A **newcomer** later gets the history if the space's `history` is `'visible'`, else reads
  from its join on.
- Every member's device moves by itself once the move is settled. **Two renews at once**: the first decided
  wins, the other gets `ALREADY_RENEWED`. The renewer's device must stay online until another owner's or
  admin's device has opened the new space (`renewal.waiting`, warning `RENEW_WAITING`); with no other
  decider there is nothing to wait for. A renew needs the old space's settlers online to settle at once;
  without them the renewer goes first after 10 s and the others follow when they come back.
- **Late writes**: a device that wrote in the old space before it heard of the move re-posts its own
  records into the new space (new ids, sealed with the new keys), once; never anyone else's, and never
  for a removed person, whose late writes count nowhere.
- The old space is kept, read-only, 30 days after the move (for devices that were away), then left; its
  logs stay as the new space's history.

**Trim** (owners and admins of a top space, private or not; its sub-spaces too) deletes the records written
before a time, on every member's device and every holder of its circles, which stop serving them; what stays
keeps its ids. A private space's keys stay (they open what is left). Copies others already took (a
screenshot, a member's export, a peer outside the circles) **can't be recalled**: tell members before you
trim. `secure({ forget: true })` trims everything before the renew.

## Roles and moderation

```js
await forum.setRole(someone, 'moderator')   // admin, moderator, member, guest, or your own role
await forum.getRole(someone)                // 'owner', 'member', ... or null if not a member
await forum.removeRole(someone)             // takes them out of the space
await forum.defineRole('editor', ['post', 'edit-pages'])   // your own roles and permissions

await forum.moderateAction('hide', comment, { reason: 'rude' })   // left out of every list
await forum.moderateAction('reveal', comment)                     // shown again
await forum.moderateAction('flag', post, { reason: 'check' })     // record.flagged
await forum.moderateAction('remove', comment)                     // gone for good
await forum.moderateAction('ban', someone, { reason: 'spam' })    // out, and not let back in
await forum.moderateAction('ban', someone, { from: firstSpam })   // and drop that record and all after it
await forum.moderateAction('ban', someone, { drop: 'all' })       // and drop everything they wrote
await forum.moderateAction('unban', someone)                      // may be let back in (invite, setRole)

await forum.query('post').moderated('hidden').latest(20)          // what moderators hid, however old
await forum.query('post').moderated('flagged').latest(20)         // what they flagged

await forum.report(post, { reason: 'spam' })                      // any member who may write
const { items } = await forum.reports()                           // moderators: [{ on, count, reports:
                                                                  //   [{ id, by, reason, stamp }] }]
await forum.moderateAction('remove', items[0].reports[0])         // dismiss a report
```

### Folder rules: who writes where

For a tree (files and folders), declare the type `scoped` and say which link or string field holds the parent:

```js
const types = { file: { fields: { name: 'string', parent: 'link' }, links: { parent: ['file'] },
                        editable: 'members', scoped: { parent: 'parent' } } }   // no parent: the top

await space.setRule(policies, { minRole: 'admin' })              // only admins write in /Policies and below
await space.setRule(projectA, { minRole: 'guest', members: [{ identity: alice, write: true }] })
await space.setRule(policies, {})                                // removes the rule
await space.setRule(null, { minRole: 'member' })                 // the top (the whole space)

await space.getRule(policies)             // { minRole, members: [{ identity, write }] } | null: set on that folder
await space.getEffectiveRule(file)        // the one that applies: { scope, minRole, members } | null
await space.canWrite(identity, folder)    // may they write in it (edit it, put below it)? grey the UI out
await space.recordHistory(file)           // [{ kind: 'edit' | 'put', author, device, stamp, counts, values }], newest first
```

A rule says who writes in that folder, its records and everything below. The nearest rule up the parent
chain decides, the space's own roles when none. `minRole` is the lowest role (by rank: owner, admin, moderator,
member, guest; a role you defined ranks as a member); a `members` entry beats `minRole` for that identity,
both ways. A rule that names only members leaves everyone else to the next rule up. **Owners and admins
always write everywhere**, and a rule never gives what the member's role doesn't (no `post`: no write).
Only who may `decide` sets a rule (`NOT_ALLOWED` otherwise). It is for writes only; every member still
reads the whole space, so a folder some people must not read is a space of its own.

What it covers, for types declared `scoped`: a `put` (write in the folder it names), an `edit` and a `del`
(write at the record, and above it), and a changed parent, a move (also write at the destination; moving
to and from a bin folder follows). An admin's `edit` of someone else's record counts, so a restore is an
edit (`edit(file, history[n].values)`). Refused calls throw `NOT_ALLOWED`; a `put` or an edit a modified
app wrote anyway is ignored by every honest member (the record is in no list, `get` gives `record: null`).
A rule counts for writes made **after** it, in each member's order of writing (the decision records how
much of each log the admin had): older writes stand; nothing is rewritten. Types not declared `scoped` are
not touched by rules.

A `string` parent field holds a record id (z32), the space's key (z32 or hex) or nothing for the top, or any
other string, such as `'bin'`: that ends the chain there, with no rule above it (the space's roles decide), so
a move into or out of a bin needs write at the other end only. A record whose parent is a bin still answers
to its own rule.

A folder not held here yet (a record up the chain): its verdict waits, nothing is shown or applied on
the strength of a missing chain, and it settles when the folder arrives. A parent chain that loops, or
runs deeper than 64 folders, counts as having no rule above the break. A parent chain through a record
whose content was dropped here (a storage budget) waits too.

`recordHistory(id)` reads a record's versions, newest first, in the order every member reads them (`stamp`):
the put and each edit, with `author` (identity), `device`, the fields as of that version in `values`
(`{}` where its content isn't held), and `counts`: whether the version counts under the type's `editable`
rule and the folder rules (`false`: refused, kept for the record). `NOT_FOUND` when no version is held,
`NOT_ALLOWED` in a private space that hides its history (`setHistory('hidden')`). For a subtree as of a
time, read each record's history and keep the last version whose `stamp` is not after it.

Built-in roles: `owner` (everything, your app's permissions included), `admin` (members, roles, invites,
moderation), `moderator` (moderation), `member` and `guest` (writing). Owners and admins give roles below
their own; a role you define can gain permissions later but never lose `post` or one of your app's
permissions such as `edit-pages` (give its members another role instead); it may lose hypergraph's
own `decide`, `moderate`, `invite` and `roles`.
Moderators, admins and the owner moderate. Every call resolves once your app applied the decision, in the space
and every sub-space open here: what it takes away is out of every list by then. The
others apply it as soon as it reaches them, in the same order, offline members included. A moderator
demoted later: what they decided before stays, what they decide after counts for nobody.

`drop: 'all'` drops everything the person wrote instead: on every device, in the space and every
sub-space below, for everyone, newcomers included, in one decision. It also works on someone banned
already (ban first, decide later). Lifted (`unban`) and let back in, they write again; what was dropped
stays dropped. Every member must run a hypergraph that knows `drop`: an older one keeps what
newer ones drop.

**Moderated lists.** `query(type).moderated('hidden' | 'flagged')` lists the records moderators hid or
flagged, however old, newest first, paged with `{ after }`, with the other filters (`by`, `on`...). A
revealed record leaves the hidden list; a removed one is in none.

**Reports.** `report(record, { reason })` (anyone who may write; a reason up to 1,000 characters) tells
the moderators privately: what was reported and why are sealed to the devices of the owner, admins and
moderators of that moment; the other members only see that its author wrote a report. `reports()`
(moderators; others `NOT_ALLOWED`) lists those this device opens, grouped by reported record, one per
member (their latest), the most recently reported first; `moderateAction('remove', report)` dismisses
one. A moderator appointed later, or a device of theirs that joined after, doesn't read earlier reports.

Removing or banning someone keeps what they wrote up to what you held at that moment, for everyone,
including people who join later; anything they write after is ignored everywhere. A ban keeps their
earlier votes too. To drop the spam that led to the ban, ban `from` its first record: that record and
everything they wrote after it (on that device) go too, for everyone, in the same decision. Let in again
(after a removal, or a ban lifted with `unban`), they write again; what they wrote while out never
counts. `unban` is for a moderator at least at the rank of whoever banned.

When a role or moderation call is refused (`NOT_ALLOWED`), the message says why: you are banned, not a
member, your role is too low, their role is at or above yours. Before refusing, your app first catches up
with the connected members who record decisions (within 5 s), so a decision made a moment
ago elsewhere (an unban, a new role for you) is not missed. Writing (`put`, `edit`, `del`) does the same.
These waits are the writes' own: reads never wait unless asked.

**Give a space an admin.** The order of decisions is settled by the owner and the admins (one device
each). With the owner alone, if that device is lost for good, new decisions still apply but are never
settled again. `forum.status()` warns about it: `{ peers, settlers, warnings: [{ code: 'SINGLE_SETTLER',
message }] }` while only one member settles.

A hidden record is left out of `query`, `linked`, `count` and `sum`; `get(id)` still returns it with
`hidden: true`, so you can show "hidden by moderators" and let moderators reveal it.

## App rules

```js
const rules = [
  { id: 'title-length', validate: (record) => record.type !== 'post' || record.title.length <= 300 }
]
const hg = await Hypergraph.open('./data', { types, rules })
```

`validate(record, ctx)` gets the record's fields with `id`, `type`, `author`, `device`, `stamp`, and
`ctx = { space }`; returning `false` or throwing rejects it. Your app refuses to write a record that
breaks a rule (`RULE_REJECTED`, naming the rule), and every member checks it before keeping it: a
record from someone else's app that breaks it is never shown, indexed or passed on. Keep rules
deterministic and about the record alone: every member must reach the same verdict.

**Rules are code, so members can run different ones** (an app not updated yet, a modified app), and then
they disagree on which records exist. Hypergraph can't prevent that, only show it: a space records the ids
of the rules it runs (`createSpace` records the creator's; `await forum.setRules()` records this app's,
for who may decide), and `status()` warns `RULES_DIFFER` (with a `status` event) on a member whose app
runs other ids, naming them. So give a rule a new id whenever you change what it accepts, make new rules
accept what earlier versions wrote, and record the new set when you ship it.

## Records

```js
const post = await forum.put('post', { title: 'Hello', text: 'First!' })
// { id, type, author, device, stamp, edited, title, text }
const reply = await forum.put('comment', { on: post, text: 'Welcome' })   // a record or its id
const { record, deleted } = await forum.get(post.id)   // record null if not held, or deleted;
// deleted: null (held, or nothing here says), { by: 'author', stamp, device } (its author deleted it:
// the delete's stamp and device), or { by: 'space' } (taken down by a moderator)
await forum.edit(post.id, { text: 'First! (edited)' })   // other fields kept; NOT_ALLOWED if not yours
await forum.del(post.id)   // yours; a moderator's del() of someone else's record takes it down
```

A field passed as `undefined` counts as absent, in `put` and `edit` (where it leaves the field as it was),
even if the type doesn't have it: helpers written for an older or a newer version of your types keep
working. A field the type doesn't have, with a value (`null` included), is a typo: `INVALID_RECORD`.

## Shared editing

A type with `editable: 'members'` or `{ permission: 'edit-pages' }` lets others edit its records (wikis,
shared folders). Every member shows the **latest allowed edit**; an edit by someone the type doesn't
allow is refused by their app and ignored by everyone. **Only the author deletes** a record (and
moderators, whose `del()` takes it down for good): an editor who blanks a page has only made an edit, and
the next edit restores it.

Taking the permission away from an editor (`setRole` to a role without it, a removal or a ban) works like a ban, for their
edits only: what they edited up to what you held at that moment stays, for everyone, newcomers
included; edits they make after count for nobody, even for members who showed them before the decision
reached them. Given the permission back, they edit again (their app writes in a new log). Relations and
tags on a shared record follow the same rule: anyone who may edit it may relate from it and tag it.

## Queries

```js
const { items, complete } = await forum.query('post').latest(20)
const next = await forum.query('post').latest(20, { after: items.at(-1) })   // the next page
await forum.query('comment').by(someone).latest(20)     // by author
await hg.personal.query('held').fromDevice(phone).latest(20)   // what one device put (its device key); this
                                                                // device's own: complete once its logs are indexed
await forum.query('post').where({ forum: 'news' }).latest(20)   // a declared index
const stop = forum.query('post').live(({ items }) => render(items), { limit: 20 })   // called again only
                                                // when items or complete changed, not for other types

await forum.query('comment').on(post).by(someone).latest(20)   // filters combine
await forum.query('post').tag('rust').since(Date.now() - 864e5).latest(20)   // since: inclusive; until: before
await forum.linked(post, 'comment')           // what points at the post, oldest first (no type: not relations or tags)
await forum.count('comment', { on: post })    // { value, complete }; `on` is required (a TypeError without)
await forum.sum('vote', 'value', { on: post })   // one per member, the latest
```

A live query runs at once, then again only when records of its type change (comments and votes don't
re-run a list of posts), and, while its last answer was incomplete, when it may have become complete.
Every read answers at once; `{ timeout: ms }` makes it wait while incomplete, up to `ms`, answering as soon
as it is complete (a one-shot script that wants the other members' records). A read answering at once
still starts what it needs (an older part of a big space, content dropped here), and `change` names the
records when they arrive. Lists are newest first by when a record was
put, and paging with `{ after }` never skips or repeats one, even records put at the same moment.

## Relations and tags

v1's graph vocabulary, with v1's meanings:

```js
await forum.relate(post, other, 'cites', { value: 2, data: 'section 3' })   // value: a number; data: text up to 4 KB
// { id, from, to, type, value, data, author, stamp }
await forum.edges(post, { direction: 'out', type: 'cites' })   // { items, count, complete }; 'in', 'both' (default)
await forum.edges(other, { direction: 'in', order: 'desc', limit: 10 })   // newest first; count is before the limit
await forum.unrelate(post, other, 'cites')    // NOT_FOUND if there is no such relation

await forum.tag(post, 'rust')
await forum.untag(post, 'rust')               // NOT_FOUND if it doesn't have it
await forum.getByTag('rust', { type: 'post', limit: 20, after })   // { items, complete }, newest first
```

A relation goes **from** a record **to** another, with a type. It is said by who may edit the record it
starts from (its author, or an editor of a shared type): you relate from your records to anyone's.
Relating the same pair with the same type again replaces it (one edge, the latest value and data);
`unrelate` takes it away, and relating again brings it back. Tags work the same way: who may edit a
record tags it, and the latest `tag` or `untag` wins. Both are records in your own log (hypergraph's
types `hg/relation` and `hg/tag`), so every member applies them the same way, in any order of arrival.
`getByTag` without a `type` looks at all your types.


## Storage: budgets and policies

```js
await hg.setBudget(3e9)                 // bytes the app may use on this device (null: the default)
await hg.storage()                      // { budget, used, free } — used is an estimate, free the disk's free bytes
await forum.setBudget(1e9)              // this forum's own share, out of the app's (null: share the app's)
await forum.setPolicy('everything')     // owner/admins: every member is asked to keep it all ('auto' is the default)
await hg.createSpace({ name, policy: 'everything' })
forum.status()                          // { policy, access, held: 'all' | 'part', heldFrom, stored, share, budget,
                                        //   belowPolicy, peers, settlers, warnings, complete }
forum.on('status', (s) => {})           // policy, access, held, belowPolicy, budget, warnings, settlers or complete
                                        // changed (complete: everything this device knows of here is held)
```

The default budget is 5 GB, or what the app holds plus half the free disk if that is smaller. Spaces with
their own budget get it; the others share the rest in proportion to what each holds. See
[concepts.md](concepts.md#holding-part-of-a-space). `heldFrom` (ms) is set while this device reads a big space
from a point in time on (newest first, [concepts.md](concepts.md#big-spaces)); `held` is then `'part'`. Warnings: `BELOW_POLICY` (the space asks to keep
everything and this device can't: give it more room), `OVER_BUDGET` (what this device may not drop —
its own records, the decisions, the list of records — is already more than its share), `DECISIONS_FAILED`
(the space's decision log stopped on an error: its decisions stand still on this device until the app is
opened again; the error never ends the app's process).

## Helpers: keeping a space available while everyone is offline

```js
await forum.setHelpers(['9cxr385dhs…'])   // the owner: keys of blind-peer servers (z32 or hex; [] clears)
forum.helpers                            // ['9cxr385dhs…'] on every member: show "kept by: …"
forum.on('decisions', () => {})          // the list may have changed
```

A **helper** is an always-on server running Holepunch's `blind-peer-cli`, unchanged (e.g. a small VPS):
it keeps the cores it is handed, follows them live, and serves them back by plain replication; it can't
read a private space's content. Once online (`connectToSwarm`), every member's app connects to the
space's helpers in the background and hands them the space's decisions and every log it holds, so a
member coming online later reads what was posted while nobody else was online. A member who records
decisions (owner, admins, moderators) also lists the logs it holds in the decisions, so a member finds
the posts of people it never met on the helper.

Never required: with no helper, or with all of them down or a key that is wrong, opening, writing and
reading work exactly as without, and nothing waits for a helper. Owner only for now (`NOT_ALLOWED`
otherwise); a sub-space uses its top space's helpers. At most 8; each core goes to 2 of them. A helper is
a cache, not an archive: a full one drops whole old cores and never fetches them again. Joining still needs a member online (invites are answered by members).

## Circles: people keeping each other's spaces online

```js
const family = await hg.createCircle({ name: 'Family' })   // a private space, marked a circle for good
family.circle                                              // true (false for any other space)
const link = await family.createInvite()                   // owner and admins only: others get NOT_ALLOWED
```

A **circle** is a group of invited people (50 at most: a 51st redemption is refused `CIRCLE_FULL`) whose
devices keep each other's spaces online. It is a private space (encrypted on disk) with the
usual members, roles, `removeMember` and `leaveSpace`; only its owner and admins invite (a custom role
given `invite` lets nobody in).

```js
await hg.setHolding({ on: true })            // this device keeps its circles' spaces: off until set
await hg.setHolding({ on: true, bytes: 5e8 }) // its share for all its circles together (1 GB at first)
hg.holding()                                 // { on, bytes, used }: used is what it holds for them
family.status()                              // ... members: 3, holders: 2, total: 8e8 (and 'status' events)
await family.members()                       // [{ identity, role, ..., share: 3e9, used: 8e8 }]: null when not holding or not reported
hg.copiesOf(board.key)                       // { wanted: 5, kept: 4, online: 3 } for a space of yours ('copies' events)
```

**Holding** is per device. Each space in a member's list (joined or created, sub-spaces too, closed ones
too) is kept in **5 copies in all**, split across the member's circles that have someone
holding (1 circle: 5; 2: 3 + 2; 3: 2 + 2 + 1; 5 or more: 1 each), on the holders a hash of (space, device)
ranks first, one device per person; a circle with fewer holders than its part (or whose people already
hold it through another circle) leaves the rest to the next ranked holders of the member's other circles. Every device
computes the same holders with no coordination, and a holder leaving or removed is replaced by the next
ranked one at once. A member hands its spaces private ones first, the newest activity first, up to 200 MB
per member; past its own share a holder drops the space handed the longest ago first (public before private).
Each device tracks how many copies of each of its spaces are online (connected to it) and hands the
rarest first. With **none online** while the member is, one extra copy goes at once to the next ranked
holder online; it is deleted there once 2 regular ones are back. A holder this device hasn't seen for **7
days**, while this device was itself online at least 24 hours of them (a phone back from a long trip
doesn't replace everyone at once), is replaced by the next ranked one for good (ranked after everyone else, a regular holder again only
when nobody else is left). A holder that stops holding a space (replaced, pushed out by a newcomer
ranked above it, an extra copy no longer needed) is told to delete it once its new holders have it all,
through blind-peer's `delete-core`: a holder accepts that only from the person who handed it that core,
and only for their part (another member who handed it too keeps it held); never for its own spaces' cores.
**Online numbers**, recorded for a later version that picks the holders online most (nothing uses them
yet): each device keeps, for every holding device of its circles, the hours it saw it online over the
last 30 days (on the device only, dropped with the circle); each holding device writes its own share of
hours online (a whole percent, last 30 days) in its `hg/holder` record (field `online`), at most once a
day and only when it moved 5 points or more.
**Storage numbers**: each holding device also writes its `share` (its `bytes`; 0 when holding is
off) and `used` (what it holds now, as `holding()` reports) in its `hg/holder` records: at once when its share
changes, and when what it holds moved 10 % or more since its last record, at most once an hour.

Holders can't read a private space, but they see how many spaces a member hands them, their sizes and
when they change. Members see each holding device's share and how much it holds. It holds them encrypted when they are private: it never
has their keys, can't read them, and they are not among its own spaces (`spaces()`), its budget or
`storage()`. Anyone in a held space finds it there, member of the circle or not, so a conversation
stays readable while all its members are offline; anyone who knows that space's key sees that some IP
holds it, as for its members. In `status()`, a circle adds `members` and `holders` (members with a device
holding, this device included) and `total`: the circle's room after its copies, every known share ÷ 5,
approximate (a device's one share also serves its other circles; null while no share is known). A circle's
`members()` adds, per person, `share` and `used` (bytes): added up over their holding devices' latest records,
across all their circles (one share per device); null when none of their devices holds, or none reported
(older records). As of the last update; this device's own numbers live. `hg.copiesOf(key)`, for a space of this person's: `wanted` (5, or one per
circle past 5 circles; 0 when it isn't handed: no circle with a holder, or past the 200 MB), `kept` (its
holders with all its latest data, as they acknowledged it to this device) and `online` (of those, connected
now), for "kept by N of 5 copies" (warn under 2 online). As of the last update; a `'copies'` event on `hg`
tells when they may have changed.

**Leaving and removal.** `hg.leaveSpace(circle.key)` on one device is the person leaving the circle: it
writes a `hg/holder` record saying so (only a person's own records count), waits up to 10 s for a member
online to get it, then leaves as for any space; their other devices see it and leave too. Removing a
member (`removeMember`) works through the decisions as usual. Either way every holder deletes that
person's data at once, and the person's devices delete what they held for that circle, unless another
circle they share still covers it. Joining again with a new invite clears it. Known limit: if no member
is online when someone leaves, holders keep their data until the record reaches them.

Not covered: helper machines joining a circle (the helper spec, next), picking the holders online most
(the online numbers are recorded for it), SwarmFS files. The 200 MB per member is kept by the
member's own device (a device ignoring it is out of scope while circles are invited people).

## Roles, listed

```js
await forum.roles()   // [{ name, permissions, custom }]: owner, admin, moderator, member, guest, then the space's own
```

## Who, what, who is online

```js
await forum.members()       // [{ identity, role, you, banned, removed, devices: [{ device, log }] }]: members
                            // highest role first, then people banned or removed (role null). Known members:
                            // the people the decision log names, and in a public space everyone
                            // whose device log this member holds; someone who never wrote has no log and isn't
                            // listed. Two members may list different people; there is no exact member count
await forum.decisions({ limit: 50, after })   // { items, complete }: newest first, what was decided —
                            // { seq, type, by, device, at, counted, ...what }: who (identity and device), when
                            // (their clock), what (identity, role, action, target, reason, name, permissions,
                            // policy, rules), and whether it counted. `after`: the last item of the previous page
await forum.tags(post)      // { items: ['rust', ...], complete }: a record's tags, sorted
forum.peers()               // [{ identity, device }]: connected right now (identity null for a moment)
hg.types()                  // { post: { fields: { title: 'string', ... }, links, onePerMember, editable, index,
                            //   builtin } }: the declared types, hypergraph's own marked builtin
forum.on('peers', (peers) => {})   // someone connected or left
forum.on('members', () => {})      // members(), getRole(), roles() may have changed: read again
forum.on('decisions', () => {})    // decisions(), redemptions(), history, disappearing may have changed: read again
forum.on('logs', () => {})         // a member's log arrived or grew (at most every 100 ms)
```

`status().warnings` may include `OTHER_VERSION`: a connected peer runs a hypergraph version that
can't sync with this one (its space channel has another name, so the two never half-sync): update every app
together. And `UNSERVED_LENGTH`: a peer said it holds more of a log than anyone served within a
minute; the message names the peer and the log, and those blocks no longer keep the space incomplete.

`decisions()` is a moderation log your app can show ("bob hid this: off topic"): every member lists the
same, in the order every member applies them. A decision whose author wasn't allowed to make it at that
point is listed with `counted: false` and changed nothing. `peers()` is proven: a peer sends its device
proof, checked against the key of the connection.

## Knowing when to read again

Every read has an event that fires when its answer may differ. Listen first, then read: what changes
after you started listening has its event. An event may come when nothing you show changed; a change
never comes without its event. No events after `close()`. Events of sync reads carry the new value; for
async reads, read again.

| Read | Event |
|---|---|
| `get`, `query`, `linked`, `count`, `sum`, `tags`, `edges`, `getByTag` | `space.on('change', ({ types, records }) => {})` |
| `hg.spaces()`, `space.subspaces()`, `space.name`, `space.parent` | `hg.on('spaces', (spaces) => {})` |
| `space.members()`, `getRole()`, `roles()` | `space.on('members', () => {})` |
| `space.decisions()`, `redemptions()`, `space.history`, `space.disappearing`, `space.helpers` | `space.on('decisions', () => {})` |
| `space.members()` devices' `added` | `space.on('devices', ({ identity, device, added }) => {})` |
| `space.status()` | `space.on('status', (status) => {})` |
| `space.peers()` | `space.on('peers', (peers) => {})` |
| `space.memberConnections()` | `'member-connection'`, `'member-disconnection'` |
| `hg.devices()` | `hg.on('devices', () => {})` |
| `hg.settings()` | `hg.on('settings', () => {})` |
| `space.inspect()` | `space.on('logs', () => {})` |

Not covered: `hg.storage()` and `status().stored` / `share` (estimates: read them when you need them),
`hg.types()` (fixed at open).

### What's new since I last looked

Events fire only while you listen. To know what arrived while the app was closed (a notification, an unread dot):

```js
let { cursor } = await forum.since(null)      // from now on: records empty, cursor is where this device stands
save(cursor)                                  // plain JSON, good after a restart

const { records, cursor: next } = await forum.since(load(), { types: ['post', 'comment'], limit: 500 })
save(next)                                    // the next call goes on from there
```

- `records` are the records **created** past the cursor, in the shape `query()` gives, in no particular order. An
  edit isn't a new record (a record is returned at its current version); hypergraph's own types only if named in `types`.
- It goes by what this device **received and indexed**, never by clocks: a post written offline and received days later
  is returned; a stamp far in the future silences nothing (`query().since()` goes by stamps and can't do either).
- The cursor is a seq per log: `{ [log]: nextSeq }`. A log it doesn't name counts from its start (a new author).
- `limit`: when reached, the cursor stops there, nothing is skipped: call again. No limit by default.
- `types` filters what is returned; the cursor still goes on. Callers with different `types` keep separate cursors.
- Deleted, hidden, banned-out and rule-rejected records aren't returned, and the cursor passes them.
- A record whose content was dropped here (budgets) is returned without its fields, with `dropped: true`; `get()`
  fetches it.
- It answers at once, opens a closed space by itself, and opens no log: the cost follows what is new. The cursor's
  size follows the number of logs (about 60 bytes each as JSON).

**What it doesn't cover.** The cursor never goes back, so a record that starts counting after the cursor passed it
isn't returned (`query()` shows it): a `put: { permission }` record whose author got the permission later, a
record revealed by a moderator, one refused by a write limit that was raised later, a type this app learnt later
(an update), and older periods of a big space read later on, in logs the cursor already names (history isn't news).
**Big spaces only, the opposite case:** a log this device wasn't reading yet isn't in the cursor, so when reading an
older period starts it, its records from there on are returned as new, old ones included (kept so: the other choice
would lose a new author's recent records). The other way round: a record that
can't be read yet (a block not here, a private space's key not arrived) holds back the records after it **in its
log**, until it can: they arrive late, never lost.

`change` lists every record whose answer changed, on this device and from others: `records: [{ id, type,
deleted }]` for a put, an **edit**, a delete, a hide, reveal or flag, a take-down, records dropped by a ban
`from` them or a write limit, and content fetched back. `deleted` is `null`, `{ by: 'author', stamp, device }`
(its author's delete: compare `stamp` with an edit's to decide which came later) or `{ by: 'space' }` (a
moderator's take-down, a ban, a write limit). `types` is the distinct types of `records`. An app keeping
something in step (a folder, a cache) re-reads only those records; after a restart it reads once, then
follows `change`.

## App protocols

```js
forum.addProtocol('swarmfs/transfer', {
  messages: [{ encoding, onmessage (msg, peer) {} }],   // compact-encoding codecs
  onopen (peer) { peer.send(0, msg) },                  // peer: { identity, device (z32), send (i, msg) }
  onclose (peer) {}
})
```

Your app's own protocol on the space's connections, next to hypergraph's: a Protomux channel opened with
every peer of the space (once it proved it knows the space's key), also on later connections and when the
other side adds it later. `peer.identity` is null until the peer said who it is (an instant after opening).
One protocol per name per space (`NOT_ALLOWED`). SwarmFS's file transfers use it.

### Members' connections, for your own transfer library

```js
forum.on('member-connection', (stream, peer) => {})   // peer: { identity, device } (z32)
forum.on('member-disconnection', (stream, peer) => {}) // no longer a member here, or gone
forum.memberConnections()                             // [{ stream, identity, device }]: connected now
```

If your app brings a library with its own wire protocol (swarmwire, for files), it needs the connections, not a few
messages. These are the connection streams of the space's **members** only: a peer that proved who it is and may read
here. Strangers and readers of an open space who aren't members never appear. `Protomux.from(stream)` gives the muxer
hypergraph already uses: open your library's channel on it. Each stream comes once per space, when the peer connects
or when it is let in later; the same stream comes from every space two devices share. When that peer stops being a
member here (removed, banned, its device removed) or disconnects, `member-disconnection` comes once and it leaves
`memberConnections()`; let back in, `member-connection` comes again. The stream itself stays open (other spaces may
use it): stop serving it yourself, unless it is still a member of another space you serve.

```js
// swarmwire takes any object with join() and a 'connection' event (with { publicKey }: one id per peer;
// swarmwire after 0.7.0, which accepts a channel the other side opened before it was handed the stream)
const net = new EventEmitter()
net.join = () => ({ destroy () {} })
const hand = (stream) => net.emit('connection', stream, { publicKey: stream.remotePublicKey })
for (const m of forum.memberConnections()) queueMicrotask(() => hand(m.stream))
forum.on('member-connection', hand)
// stop serving a peer that left: close swarmwire's channel on its stream
forum.on('member-disconnection', (stream) => {
  for (const ch of Protomux.from(stream)) if (ch.protocol === 'swarmwire/0') ch.close()
})
```

## Diagnostics

```js
await forum.inspect()   // read-only snapshot: logs (length, held, indexed, cut, dropped, refused, waiting),
                        // the decision log (length, settled, settlers, writers), records by type, storage, peers,
                        // complete, warnings
await forum.inspect({ records: { type: 'post', limit: 25, after } })   // + rows: { items, next }: every row of the
                        // type, hidden, superseded and dropped ones included, each with `state`
await forum.inspect({ record: id })   // + record: its versions (the put, every edit: who, when, counts) and
                        // deletes, also for a record deleted or taken down
```

For debugging and for the inspector tool. It writes nothing and fetches nothing, but counts every record
of the space: don't call it on every render. The generated reference (`npm run docs`, `Space#inspect`) lists its fields.

**The inspector** shows all of this as a web page, from inside your app (Node only):
`const { url } = await require('hypergraph/tools/inspector').serveInspector(hg, { port: 4400 })`. Read-only.
`node tools/inspector/demo.js` plays a forum between three people with an inspector each. See
[tools/inspector/README.md](../../tools/inspector/README.md).
