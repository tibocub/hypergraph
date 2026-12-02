# Spec 037: scoped permissions (who may write in a folder, and a record's history)

**Created**: 2026-12-02 · **From**: HyperBrowser "per-folder permissions" (files app), settled with the lead ·
**Status**: draft, to review · **Next**: SwarmFS 012 (folder rules and restore), HyperBrowser (Files UI)

## Why

Roles are per space today. SwarmFS's `file` and `folder` types are `editable: 'members'`: any member who may write
may change or delete any entry. A files space shared with a team needs "only admins write in /Policies", "Alice
edits only /Projects/A", and an admin who can undo a bad change. The gate is the one place every peer enforces
writes, so the rules live there. An app `rules` validator (`Hypergraph.open(dir, { rules })`) sees only the record,
never its ancestors, so it can't do this.

## Settled design (do not reopen)

- **Write only.** No read restriction (every member's device replicates the space). A folder that some members must
  not read is a separate space.
- **Scoped rules, inherited down a tree.** A rule on a record (a folder) applies to it and to all its descendants.
  The nearest rule up the `parent` chain wins; no rule up to the top means the space's roles decide, as today.
- **A rule says**: (a) `minRole`: the role needed to write here (owner/admin/moderator/member/guest or a custom
  role, by rank as `rankOf`), and/or (b) per-member overrides: this identity may / may not write here. A member
  override beats `minRole` at the same folder. **Owner and admins always write everywhere**, whatever a rule says,
  so a space can't lock them out. An override never gives a right the space's roles don't allow (a member without
  `post` in the space can't be granted a write).
- **Who sets a rule**: owner and admins (the `decide` permission). Folder-admins are out of scope.
- **Moves**: a move (a change of `parent`) needs write at the source and at the destination. Moving to and from the
  bin follows: out of a folder needs write there; back needs write at the destination.
- **History is never rewritten.** A rule change doesn't void older writes: a write is judged by the rules in force
  at its place in the confirmed order. Same determinism the other gated decisions already have (every peer reaches
  the same verdict).

## Requirements

- **FR-001** A decision that sets the rule of a scope (a record id): `{ scope, minRole?, members: [{ identity,
  write: boolean }] }`, replacing that scope's earlier rule; an empty one removes it. Applied only from a `decide`
  author, like the other decisions (`lib/decisions/apply.js`). Add it to `lib/encodings.js` and the state
  (`lib/decisions/state.js`) with a way to read the rule of a scope and the effective rule of a record.
- **FR-002** A type can be declared scoped: `{ scoped: { parent: '<field>' } }` (the field holding the parent
  record id; the top is the space key). For records of such a type, the gate (`lib/gate.js`: `mayEdit`, `mayPut`,
  `mayChange`) takes the nearest rule up the chain into account for puts, edits (including a changed `parent`) and
  deletes, with the move rule above. Types not declared scoped are untouched.
- **FR-003** Unknown ancestors: if a record's chain up to a rule or the top isn't held yet, the verdict waits as
  gated records already do for unheld targets (find how `linkCounts` and the cut logic treat this and do the same).
  Never accept a write only because the chain is missing. Cycles and a chain deeper than a limit (say 64) count as
  no rule found above the break: decide it and state it in the notes.
- **FR-004** `space.can(identity, 'write', recordId)`-style read API (name it in the style of the existing ones,
  `docs/next/api.md`), for apps to grey out the UI. It must give the same verdict as the gate.
- **FR-005** Record history. Check whether a record's edit history (each edit: author, time, the values) can be read
  today. If not, add `space.history(recordId)` (newest first, with the author and the confirmed order) and, for a
  tree, the way to read a subtree's records as they stood at a point in time (or the pieces SwarmFS needs to build
  that from per-record history). If a hidden-history space (`setHistory('hidden')`) hides it, say so: no history.
  An admin's edit of another member's record is allowed by FR-002 already (admins always write): a restore is
  just an edit.
- **FR-006** Docs (`docs/next/api.md`, `concepts.md`, `docs/v1` only if it describes this), tests, a `CHANGELOG.md`
  entry.

## Tests

`test/next/unit/`: nearest rule wins; `minRole` with built-in and custom roles; member override both ways; owner and
admin ignore rules; an override can't exceed the space's permissions; inherit three levels deep; a move needs both
sides; to and from the bin; rule changed after a write (old write stands, new one judged by the new rule); unknown
ancestor waits then resolves; cycle and depth limit; types not declared scoped unchanged; `can` agrees with the
gate; history returns edits in order and is empty/refused under hidden history. `test/next/net/` (or the forum
flows as the neighbours do): two devices converge on the same verdicts when a rule and a write race, and a
modified peer's forbidden write is rejected by an honest one.

## Perf

The gate on a 10k-record tree: the cost of a write with a rule 5 levels up, with and without a cache of effective
rules. Must add no cost to unscoped types.

## Out of scope

Read restriction, folder-admins, invites scoped to a folder, revert by author or by time (SwarmFS does what it needs
on top of FR-005), any UI.

## Notes from the build

**Built**: `lib/scoped.js` (the verdict), decision `scope/rule` (`lib/encodings.js`, `lib/decisions/apply.js`,
`state.scopeRules` / `state.ruleAt`), type option `scoped: { parent }` (`lib/types.js`), the gate in the indexer
(`scopedAllowed`, `#putRuled`, flag `FORBIDDEN`) and the writer's own check (`lib/space.js`). API names:
`setRule(scope, { minRole, members })`, `getRule`, `getEffectiveRule`, `canWrite(identity, scope)`,
`recordHistory(id)` (`history` is taken: it is the private-history getter). Docs in `docs/next/api.md`.

**FR-003, unknown ancestors**: a verdict that must read a record not held yet is `'wait'`: a put is kept but not
shown (flag `FORBIDDEN`), an edit/delete is not applied, and the record is judged again when any record of a
scoped type arrives (`Indexer#waiting`, `#unwait`) and at every decision touching rights (`reauthorize`, which now
also runs for scoped types). A rule met before the gap decides without the gap (rules live in the decision
state, not in the records). Never accepted for a missing chain. A record whose content was dropped here
(budget) waits too: its parent can't be read.
**Cycles and depth**: a loop, or a chain deeper than 64 (`MAX_DEPTH`), counts as "no rule above the break":
the space's roles decide (so a rule met before the break still counts). Admins escape any loop; for the rest, a
loop is only made by moves each needing write at both ends.

**Order of the verdict**: (1) owner/admin (`decide`; for a write already in a log: below the cut recorded when
they lost it) writes; (2) a new write by someone who can't `post` is refused (a log's records passed that
check already); (3) walk from the record itself (edits, deletes) or from the folder (puts) up to the space
key: at each node the rule version in force for *that write* (a version counts for writes at or after the
lengths its decider held per log, `ruleAt`): a `members` entry for the identity decides, else `minRole` by
`rankOf`, else on to the next rule up (a rule naming only other members falls through); (4) top reached: true.
Then a move: the same from the destination folder. For edits/deletes the type's own `editable` rule still
applies first (author, members, permission); for scoped types an admin's edit of another's record is accepted
whatever `editable` says (a restore is an edit). A delete is still the author's (a moderator removes
by decision) but needs write at the record.
**Rule versions**: `setRule` records every log length the decider holds (`cut`), like a role change's cut. Edits of one record are judged oldest first, each
against the parent the record had after the earlier allowed edits, so every peer agrees whatever order the
changes arrived in. A put is judged once, at its own place (its original parent, the version in force at its
seq): a later move or rule doesn't change it.

**String parents (follow-up)**: `scoped.parent` may name a string field (SwarmFS keeps `parent` as a string).
Its value is read by `parentOfValue`: a record id (z32) is a folder; empty or the space key (z32 or hex) is
the top; anything else (`'bin'`, another key, junk) is `BREAK`, which ends the walk as "no rule above" (the
roles decide, like a cycle or depth break), after the record's own and earlier nodes' rules. A move
into or out of a bin therefore needs write at the other end only. The type-conflict check is unchanged: no
in-place upgrade of a space's type to `scoped` or to another parent field.

**FR-005**: edit history already existed only as `inspect({ record })` (a debugging view, "its shape may
change": versions with author, device, stamp, decoded fields, `counts`). Added `recordHistory(id)` on top of
it (newest first, `counts` now follows the folder rules), `NOT_ALLOWED` under `setHistory('hidden')`. No
subtree-at-a-time call: SwarmFS reads each record's history and keeps the last version not after the time (the
parents are in `values`). A deleted record has no row: its history is whatever versions are still held.

**Decided beyond the spec**: rules are keyed by a record id or the space key (`setRule(null, ...)` is the whole
space, so "no rule up to the top" can still be a space-wide default); a rule has at most 256 member overrides and
a role that exists; a decision from a sub-space scope is ignored (rules are the top space's); `FORBIDDEN` is a
new row flag (256), so existing indexes need no rebuild; no cache of effective rules (see perf).
**Perf** (`perf/scenarios/scoped.mjs`, node, local disk E:): put of a member, rule 5 levels up, 10k folders:
1.93 ms against 1.15 ms for an unscoped put (2k folders: 3.12 against 2.8); `canWrite` 0.28 ms. The cost is the
five record reads of the chain, flat in the tree's size, so no cache was built.
**Not covered**: tags and relations on records of a scoped type are not judged by folder rules; `count()`/`sum()`
skip `FORBIDDEN` rows the same way queries do (not tested separately); the "waits then resolves" path of the indexer is
tested as a verdict (unit) but not end to end with a slow replication; a role change of an author after
their write changes the `minRole` comparison for that write (the role is read now, as `limitOf` reads cuts
only for `post`/`decide`).
