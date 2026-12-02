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

(Filled in by the worker: what FR-003 does, the order the verdict uses, whether FR-005 existed.)
