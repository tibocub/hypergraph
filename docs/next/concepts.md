# Concepts

`require('hypergraph/next')`, the current core. ALPHA: breaking changes are expected. The API is in [api.md](api.md); what
"deleted" and "incomplete" mean for your users is in [deleting-and-incomplete.md](deleting-and-incomplete.md);
the worked example is the forum in `test/next/forum/forum.js`.

## Spaces

A **space** is a community or a shared place: a forum, a chat, a folder tree, a wiki. It has members,
their roles, its rules and its content. (v1 called it a *context*.) One `Hypergraph` instance holds one
person's identity and any number of spaces, in one folder, over one set of connections.

You create a space with `hg.createSpace({ name })` and let people in with an invite link
(`space.createInvite()` → `hg.redeemInvite(link)`). You never write networking code:
`hg.connectToSwarm()` finds the other members of every space, now and later. Only peers that know a
space's key can connect to it: the topic members meet on, which anyone watching the DHT sees, isn't enough
to read it.

A **public space** (`space.makePublic()`) is open to everyone, like a public Discord server: one
link (`space.publicLink()`, the space's key in link form), the same for everyone. Joining with it is no
decision: in a public space, anyone the decision log doesn't name counts as a member unless banned, and the
proof every device log starts with ("this identity writes this log in this space") is all a reader checks.
Nobody needs to be online to let people in, and nothing is written when they join. Going public is
**one-way**: a member reading a log can't tell whether it was started before or after a "close" decision
(nothing orders the two), so a door that closes would either end every past join or leave members seeing
different people. Bans and the write limit handle floods. Invite links keep working as before (recorded,
counted, revocable), e.g. to give someone a higher role.

A member's device log is made known to others at its **first record**, not when it joins (a private space
still announces it at join: key holders grant the key to the devices they see). So an account that never
writes costs no other member anything, and members list the people they **know of**: those the decision log
names, and the authors of the logs they hold. Two members may list different people.

Members settle differences in their lists of logs by **key ranges**: counts and digests of key ranges,
narrowed until the differing keys are found, so one new log costs about 1-2 KB whatever the list's size
(a whole list used to be sent: 320 KB at 10,000 logs). Each entry covers the log's **length** too (spec
017), so the same exchange finds a log a peer holds more of. The space channel is `hypergraph/space/3`; a
peer of an older version opens an old channel, never syncs, and shows as `OTHER_VERSION` in `status()`.

A member keeps other authors' logs **open only while it uses them**: to read their blocks, to
download what a peer holds more of, to hand them to helpers. About 30 s unused, a log closes; its length
and size stay in the index, and peers still get its blocks (the storage opens it to serve them). Opening a
space opens none of them. A closed log counts as complete only once every connected peer's latest summary
agreed with this member's, so `complete` stays honest. A peer claiming more of a log than anyone serves
within a minute stops counting and shows as `UNSERVED_LENGTH` in `status()`. A newcomer reading a big
space by activity lists keeps the few logs it reads open.

An instance is an **engine**: one identity, one storage folder and one set of connections, for one app
or many (a browser running many sites holds every space of every site). Spaces it holds are open only
while used, besides the ones it keeps online for others (pinned, the person's own, the recently used):
an engine in hundreds of spaces holds them all and keeps a few dozen open. A site in a browser gets a
handle on its own space only (`hg.scope()`).

The slots (about `maxAnnounced` announced topics, the same spaces kept open) go in one order: pinned, own, then
the spaces the app ranked with `hg.setSeedRank` (lowest first), then the rest by last use. `null` takes a space
out of the slots unless it is in use. The same function orders both the announced topics and the kept-open set
(`lib/seed-rank.js`), so they agree. A rank change moves topics between announcing and only looking, and asks
the DHT for nothing when no topic moves.

## Records

Everything people write is a **record** of a type your app declares (`post`, `comment`, `vote`…). Each
device writes its own records to its own log in the space; nobody else can write there, and nothing
needs anyone else's agreement, so writing is instant and works offline.

Records show the person, not the device: `record.author` is the identity (the person, with a recovery
phrase), `record.device` the device that wrote the current version.

Records can **link** to other records (a comment's `on` field points at a post). "What points at X" is
a query: `space.linked(post, 'comment')`. A link field can be limited to some types (`links: { on:
['post', 'comment'] }`); a record whose link points at another type (written by a modified app) is still
kept, but that link counts for nothing: the field shows `null` and the record isn't "on" its target. Each
member judges it when reading, from the target's type, so all agree whatever arrived first. Besides link fields, v1's graph vocabulary is there:
**relations** (`relate(a, b, 'cites')`, a type, a number and small data, seen in `edges()` out of one
and into the other) and **tags**. Both are records too, said by whoever may edit the record they start
from (its author, by default); the latest relate or unrelate, tag or untag wins.

## App versions

Members never all update an app at once. A record's fields are numbered in the order its type declares
them, and a reader skips numbers it doesn't know, so as long as a new version only adds fields at the
end and adds types, members on both versions read each other's records: the old app doesn't see the new
fields (its edits keep them), the new one sees them empty on old records. A record of a type the app
doesn't know yet is kept (it may be another version's) and shown once an update declares the type: at
that first start the app indexes what it holds again, like a member that always had the new version.
The same holds for hypergraph's own record types: one added by a newer hypergraph is kept and counted by
type by older ones.
Other changes would make two versions read the same bytes differently, so a space refuses an app that
makes them.

The types live in the space, not in the app: the space records its declaration (in its decision log,
like its roles), and every member reads, checks and indexes with it. An old app reads new fields, members
on any version agree on what a record says, and spaces of different apps share one engine. The owner's or
an admin's app, updated, records the next version when it opens the space, or they add a space's own
types with `space.declareTypes()` (a site's, in an engine of many sites); members' apps never do (so a
member can't change a space's types by installing something).

## Edits and deletes

Logs are append-only: nothing is changed in place.

- An **edit** is a new record that replaces an earlier one. The record keeps its id; everyone shows the
  latest version. Who may edit is part of the type: its author (the default), any member, or members
  whose role has a permission (a wiki's editors). Anyone else's edit is refused by your app and ignored
  by every member.
- A **delete** is a record that marks one as deleted (a tombstone), and only the author's counts: on a
  shared page, an editor who doesn't like it edits it (the next edit can restore it), and moderators
  take records down by decision. Every member stops showing it and wipes its copy. A modified app, or a device that was offline and never got the delete, may still keep
  a copy: deleting on a network of peers cannot be stronger than that.

Types declared `onePerMember` (votes) count each member's latest record only. A type may also say who
may **put** one (`put: { permission }`, e.g. a forum's theme for owners and admins): anyone else's is
refused by your app and ignored by every member, with the same cuts as edits when the permission goes.

Losing the right to edit works like a ban, for edits only: the decision taking the permission away
records how far the decider held the editor's logs (a **cut**). Edits below it stay valid for everyone;
edits past it count for no one — members who had shown them take them back, newcomers never show them.
That is the only way members who saw things at different times agree: records aren't ordered against
decisions, so "did they still have the permission?" can't be answered by the clock.

## Latest wins

A person may write from several devices (a laptop and a phone), and clocks are often wrong. "The
latest" version of a record, or a person's latest vote, is decided by a **stamp** on each record: the
later of the device's clock and one more than the newest record of that person the device has seen —
on any of their devices, in any space, after a restart too — and, for an edit, one more than the
version it replaces. So a change made after seeing an earlier one always wins, even when the other
device's clock is an hour ahead. Two changes made at the same moment on two offline devices: one wins,
the same one everywhere (exact ties go to the same device everywhere). A stamp more than 10 minutes
ahead of your clock is flagged (`record.futureStamp`), never reordered.

## Devices and the personal space

A person has one **identity** (from the recovery phrase) and one or more **devices**. Each device
writes its own log in each space, with a proof that it belongs to the identity; records show the
person. A new device joins with a code shown by one already in, and receives the recovery phrase.

Every identity has a **personal space**, shared by its devices only: the list of devices, the spaces
the person is in (each device joins them all), their settings, how far each device has written in each
space ("heads"), and your app's own private records. Its key comes from the recovery phrase, so a
device restored from the phrase alone finds it; its content is encrypted, and nobody else's records
count in it.

**Removing a lost device needs the recovery phrase** (typed, or unlocked by its password on another
device): the removal is signed by the identity itself, written in every space, and cuts the lost
device's logs where your device holds them (or further, if its last heads say so). What it wrote
before stays for everyone; what it writes after counts for nobody. A thief with your phone but not its
password can't remove your laptop. Every device proves itself straight from the identity: a device
can't make other devices (a stolen one minting new ones that no removal names).

**Decision rights follow devices.** Where your role lets you decide or moderate, each of your devices
records decisions; a removed device loses that right in every space, the same for everyone.

## Decisions

What the space must agree on — who is a member, roles, moderation, invites — goes into the space's
**decision log**, one per space, written by the devices of members allowed to decide or moderate (the
owner, admins, moderators) and applied by every member in the same order. A decision counts only if its
author was allowed to make it at that point of the order. Records are never decisions.

Decisions apply as soon as they arrive; their order is then **settled** by the owner and the admins,
one device each: once most of them have seen a decision, its place in the order is final. So a space
outlives its owner: with the owner gone for good and two admins online, decisions keep settling.
Settling needs most of the settlers online at once; a space whose only settler is lost for good still
applies new decisions, but never settles them again (the unsettled part keeps growing), so **give a
space an admin** or two. `space.status()` warns while only one member settles (`SINGLE_SETTLER`).

Each device keeps what the decisions say in memory and applies each new decision to it in place, so a
decision costs what it changed, not the number of members (about a millisecond at 1,000 or 10,000
members). It reads the whole log again only when it opens the space and when decisions made at the same
time on different devices are put in order after the fact. In memory, a member costs about 0.2 KB, 0.3 KB
in a space with helpers; on disk, each join still adds about 2 KB to the decision log, and a
newcomer downloads about 0.8 KB per member to join.

## Helpers

A post reaches others only while its author and another member are online together, unless the space has
**helpers**: always-on blind peers (Holepunch's `blind-peer`) its owner lists in the space's settings
(`setHelpers`). Members hand them the decision log and the logs they hold, in the background; a member
coming online later gets them back from a helper by ordinary replication. A helper can't tell which logs
exist (it only stores cores), so members who record decisions also list the space's logs in the decision
log (`logs/list`, not shown in `decisions()`); each listed log is checked like one a peer names. Helpers
are never required and never waited for. See [api.md](api.md#helpers-keeping-a-space-available-while-everyone-is-offline).

## Sub-spaces and private spaces

A **sub-space** is a space shown inside another: a sub-forum, a folder with its own rules, a private
room. It has its own records, logs and storage, but the members and roles of its parent, then its own
(guests invited only there, roles given there, stricter rules on who writes), and its parent's storage
policy unless it sets its own. Its decisions are kept in
its parent's decision log, marked with the sub-space: one order for everything, so a ban in the parent
and a decision in the sub-space are never seen in different orders by different members, and a ban in
the parent always wins. A guest of a sub-space reads that decision log (it must, to obey the parent's
bans) but neither keeps nor sees the parent's content. Split a big space by creating sub-spaces; nothing
splits on its own.

A space that isn't private is only **closed**: members alone write, but anyone holding its key reads it,
and a removed member still holds the key. A **private** space seals its records (their fields and links; who wrote them and when stay visible)
with a key that only its members' devices receive, each sealed to one device in a grant record. When
someone loses access, the key changes: they keep reading what came before, not what comes after. Each key
unlocks the ones before it, so newcomers read the history, unless the space hides it: then it is a
**secure conversation**. There each device publishes a fresh one-time key (a prekey) in its log; a key
change seals the new key to each listed device's prekey, and the device turns it into one chain per
writer log, then erases the key, and the prekey within about 90 s, or at its next start (two deciders
changing the key at the same moment both seal to it). Each record is sealed with its own key, one step down its writer's chain
(the log's single order is what makes a chain per writer work offline, with no server). Keys stay in the
device's own table, never replicated, and go when their record goes (deleted, trimmed, past a
disappearing timer). So a stolen device opens only what it still keeps, and a copy of its keys taken once
stops reading after two key changes. Newcomers read from their join on. A
member without a key holds the blocks it relays and reads nothing. A private top space is also encrypted on
disk: its members, record types and timing too are hidden from whoever stores it without being let
in. Its records are **padded** inside that encryption (256 B at least, then Padmé: at most 12% more), so whoever
holds them sees a few sizes, not each record's length: a short reply, a vote and a two-line post look the same. A
private board in a public space has no disk key: its sealed fields are padded instead (its record types show
anyway). Limits: [api.md](api.md#sub-spaces-and-private-spaces).

## Roles and moderation

Each member has a **role**: `owner`, `admin`, `moderator`, `member`, `guest`, or one your app defines
with its own permissions. Roles say who may write, invite, give roles and moderate. Moderators
**flag**, **hide** and **reveal** records, **remove** them for good, **ban** people and lift a ban
(**unban**: what they wrote while banned never counts). These are
decisions: every member applies them in the same order, and one made by someone who wasn't allowed at
that point is ignored by everyone (a demoted moderator's earlier decisions stay). A ban can also
**drop everything** the person wrote (`drop: 'all'`): every device, the space and its sub-spaces, one
decision. Hidden and flagged records stay listable by moderators however old (`moderated()`).

**Reports** let any member tell the moderators about a record without the others knowing: the report is
a record like any other (others see its author wrote one), but what it points at and why are sealed to
the devices of the moderators of that moment. A moderator appointed later doesn't read earlier reports.

**Folder rules** narrow who writes in part of a tree. A type declared `scoped` says which link field holds
its parent; a decision sets the rule of a record (a folder), and it holds for it and everything below,
the nearest one up the chain winning, the roles of the space when none. Owners and admins always write.
Every member's gate reads the rules the same way, so a modified peer's write in a closed folder is ignored
everywhere. Records are not ordered against decisions, so a rule decision records, like a cut, how much of
each log its maker held: a write below that point is judged by the earlier rule, one after it by the
new one. History is never rewritten. A folder not held yet makes the verdict wait; it is never granted
because the chain is missing. See [api.md](api.md#folder-rules-who-writes-where).

## Readers enforce

Every member checks what it receives **before keeping, indexing or passing it on**: that a log belongs
to a member of the space (a proof signed by the member's device), that each record decodes and fits its
type, that edits come from allowed editors (links to types a field doesn't allow are judged when read,
see [Records](#records)). What fails is never
shown, and a stranger's log is never kept nor passed on, so spam costs members almost nothing.

Your app's **rules** (`rules: [{ id, validate }]`) are checked the same way: a record that breaks one
is never kept, indexed or passed on by any member.

When someone loses the right to write (removed, banned, or given a role without `post`), the decision
records a **cut**: how much of each of their device logs the decider held. What they wrote below the cut stays, for everyone
and for good; anything past it is ignored by everyone, even by members who had already shown it.

## Complete answers

Each member answers queries from its own local index of what it holds. Every read **answers at once**
from what is held and returns `{ items, complete }`; given its own `timeout`, it waits up to that while
something known to exist isn't held yet. What it needs still starts (an older part of a big
space, content dropped here), and `change` names the records when they arrive.

`complete: false` means: some record this member knows exists isn't held yet (its log is longer than
what has arrived, or a peer says it is), or this member hasn't yet looked at another member's list of the
space's logs since the app started. A read is complete only for records it could hold: a page of the
latest posts is complete once everything from its oldest post on is here, so a newcomer to a big space
gets a complete first page long before it holds the whole space (see [Big spaces](#big-spaces)). The answer is still
useful — show it, and read again when told (a live query, or the read's event:
[api.md](api.md#knowing-when-to-read-again)). A space where you are the only member,
on your only device, is always complete. A member nobody has heard from doesn't make answers incomplete: what nobody here knows
of can't be waited for. Records deleted by their authors leave nothing to wait for either.

"What's new since I last looked" is a question about this device, not about time: a log only grows, so a seq per
log says exactly what was seen, with no clock to trust ([`space.since()`](api.md#whats-new-since-i-last-looked)). The
cursor only passes what is indexed here, so a record received later, or readable later, is still ahead of it.

## Holding part of a space

Each device keeps its spaces within its **storage budget**: one for the whole app (5 GB by default, less on
a nearly full disk), out of which a space can be given its own. A small space is simply held entirely by
every member — nobody chooses anything. A space bigger than its share keeps its newest part plus what was
read: **content is dropped oldest first**, and content fetched back by a read goes last.

Dropping content never changes what a member shows. A dropped record keeps its place in the local index
(its type, author, time, links, tags, votes and edits), so lists, counts and scores stay the same. A read
that needs its content fetches it from whoever holds it (its author always does), within the read's
bound, and keeps it; if nobody holding it answers in time, the record is left out and the answer says
`complete: false`. Dropped content is never fetched again unless read — except in a space whose creator
asked members to **keep everything** (`policy: 'everything'`): there a device that had to drop some gets
it back once it fits, and until then `status().belowPolicy` is true and a `status` event says so.

Never dropped: your own records (from any of your devices), decision logs, the personal space, small
records (votes, tags: under 256 bytes) and hypergraph's own records. The list of records itself (about
0.5 KB per record, plus about 0.2 KB per app index entry or tag a record has: index fields you query by, not
everything) is kept too; a space whose list alone is bigger than its share is reported
(`OVER_BUDGET`) — split very big archives into sub-spaces. Disk space freed by dropping comes back when the
database compacts, which hypergraph asks for after dropping a tenth of its budget (at most every 10
minutes). Budgets cover hypergraph's data, not files an app moves itself.

A newcomer to a big space downloads its newest part first and, past its share, never the rest (see
[Big spaces](#big-spaces)).

## Big spaces

Records are grouped by **period** (an hour of their stamps). For each period, every member keeps an
**activity list**: which device logs wrote in it, and from which record. An entry is about 40 bytes and
carries no signature: anyone checks it against the log itself (the record before it is older than the
period) and drops it if it is false or if its log may not write in the space; only then is it kept and
passed on. So spam with thousands of throwaway keys costs a member a bounded queue, nothing kept.

A **newcomer** to a space whose members hold many records (over 2,000) reads it **newest first**: it
asks a member for the activity list of the newest period, opens those logs from there, and answers the
first page as soon as everything from its oldest post on is held. A read reaching further back (an older
page, the votes of an old post) widens what it reads, within its bound. In the background it goes on
reading backwards while the space fits its share — so a small space ends up held whole, as before — and
never past it: a space bigger than the share is held from some point in time on (`status().heldFrom`).
Beyond 300 device logs, a newcomer doesn't even settle the list of logs with members (it only offers its
own keys): it opens only the logs of the activity lists of the periods it reads.

Reading part of a space never changes what is shown, only when an answer is complete: a complete page is
the page a member holding everything shows. Records that point at another (a comment, a vote, an edit)
are stamped after it, so whoever holds a record's period on holds what points at it. Limits: a modified
app that stamps records out of order in its own log, or a link before its target, can have records a
member reading part of the space misses while saying complete (members holding everything show them);
and the lists a member gives are trusted to be whole, as the list of logs always was.

## Rebuilding the index

The local index is never replicated and can always be rebuilt from the logs the device holds. If it is
deleted or can't be read (it is then kept aside as `index.broken-<time>`, never deleted), the next start
rebuilds it: the device shows the same spaces and records as before, even offline. What the index can't
be rebuilt from is also kept in two small files next to it: `instance.json` (the identity's proof, the
personal space's keys, the spaces held, types, budgets) and `logs` (every log accepted in a space).
Content this device had dropped is fetched again once, then dropped again. After a crash, only the
records after the last saved batch are indexed again.

## I2P

A second network, so people can read and post without showing their IP: I2P, where every router relays and an
address is a *destination* (a public key), not an IP. Spaces reach it through a local I2P router's SAM bridge
(127.0.0.1 only); the router itself is the app's (HyperBrowser runs one per install). `transport` chooses
(see [api.md](api.md#i2p-hiding-the-ip)): `'normal'`, `'dual'` or `'i2p'`.

**One session per open** (`lib/i2p/sam.js`): a fresh destination with 3-hop tunnels, never saved. Its datagrams
(the DHT) and its streams (connections) share it: i2pd serves both on one session.

**A swarm like Hyperswarm** (`lib/i2p/swarm.js`): `lib/network.js`, helpers and holding use the same calls. A
connection is a secret-stream (the device key pair, as on Hyperswarm) over an I2P stream. Joining a space dials
the addresses already seen serving it at once and looks it up in the DHT beside that: the first connection wins,
so a slow lookup (tens of seconds at times) never holds up a space someone is known for. `dht.connect(key)`
reaches a peer by its key: its last address, else the DHT topic it announces itself on. Only dual-stack
instances announce their key; I2P-only ones never do, so nobody can ask the DHT whether they are online. A
second connection to one peer is dropped, both sides keeping the same one.

**Dual stack**: Hyperswarm as always, and the I2P swarm attached once its tunnels are built, joining the same
topics. A peer reached both ways keeps its Hyperswarm link. Data crosses between the halves by replication through
dual-stack instances, never by proxying.

**I2P only**: `open()` waits for the tunnels and retries while the router can't be reached; nothing falls back.
Hyperswarm, HyperDHT, udx-native and blind-pairing are required inside the functions that use them, so they never
run (no device pairing, no circle holder: blind-peer loads Hyperswarm). Joining counts its timeout from the
first connection.

**Discovery inside I2P** (`lib/i2p/dht.js`). Hyperswarm's DHT can't run over I2P: its
connections are UDP after hole punching and its records carry IPs. So I2P gets a DHT of its own: `dht-rpc` over SAM
datagrams, with two commands, announce (this destination serves this topic) and lookup (who serves it). Details:

- An address is a destination's hash (32 bytes, written as its `.b32.i2p` name) and a port; a node's id is the hash
  of both. dht-rpc assumes IPv4 addresses, so a copy of it with the address encoding changed lives in
  `lib/i2p/dht-rpc/` until upstream takes a pluggable encoding.
- Each session has a fresh destination, its private key never saved. Records are signed by that destination's own
  key, so nothing links two opens; forged, stale (over 20 minutes) and other-topic records are dropped. An announce
  is renewed every 10 minutes.
- Datagrams are slow and often lost at first: requests time out between 3 and 20 s, not dht-rpc's 1 s, and a node
  pings its bootstrap nodes again until one answers. Datagrams go to a destination's `.b32.i2p` name; the router
  finds the destination (no lookup of ours).
- Client-only nodes (I2P-only instances) store nothing and answer no lookups, so their online time isn't a node's.
  Dual-stack nodes start as clients and become full nodes after a long uptime, as dht-rpc decides; helpers
  (`sam.node`) are full nodes from the start. A lookup includes the node's own records.
- Known nodes to start from are the helpers' I2P addresses (`<address>:1`).
