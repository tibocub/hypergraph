# Spec 036: seed rank (the app says which spaces deserve an announce slot)

**Created**: 2026-12-01 · **From**: HyperBrowser spec 032 (seed handler), request B8 · **Status**: draft, to review ·
**Builds on**: [032](../032-seed-handler/spec.md) (seeder count, app-kept flag, announce ranking)

## Why

A device announces about 32 topics (a site takes 2). 032 ranks them: pinned, own and app-kept first, then the others
by seeder count. That is enough for visited sites. A device that holds files spaces for other people (SwarmFS 011:
modes `mirror`, `rare`, `browse`) needs the app to say which spaces matter: a space it mirrors, or one that is rare
and needs a copy, over one it only browses. Hypergraph can't know that; the app can.

## Requirements

- **FR-001** `hg.setSeedRank(key, rank)`: `rank` a number (lower first) or `null`. Per top space, in memory only
  (the app sets it at each start and when its policy changes). A space never given one behaves as in 032.
- **FR-002** Order of the announce ranking and of the seeded set (`rank` in `lib/network.js`, `seedRank` in
  `lib/index.js`, both): pinned, own and app-kept (032) first; then spaces with a rank, lowest first; then the rest
  as 032 (seeder count, fewest first; ties by most recently used). Ties inside a rank: fewest seeders (032's count),
  then most recently used.
- **FR-003** `rank: null` means "not for announcing": the space is not announced and not in the seeded set unless
  it is pinned, own, app-kept, or in use (open now); it still looks up peers while in use, as 032's FR-002 says of
  a well-seeded space. This is SwarmFS's `browse`.
- **FR-004** A sub-space rides with its top space (032 FR-003). Re-ranking runs when a rank changes; a topic moved out
  of the slots goes to look-only, as `#announce` does.
- **FR-005** Circle holding (`lib/holding.js`) is untouched: its announces stay outside the cap (032 FR-020).
- **FR-006** Both rankings use one function, so the seeded set and the announced topics agree (032 FR-001's
  requirement, kept).
- **FR-007** Docs (`docs/next/api.md`, `concepts.md`), tests, a `CHANGELOG.md` entry.

## Tests

`test/next/unit/`: the order (pinned, own, app-kept, ranked lowest first, then 032's order), `null` out of the slots
unless in use, ties by seeder count, sub-spaces ride, `rank` and `seedRank` agree, a space without rank unchanged,
re-ranking on change. `test/next/net/`: three devices, 40 spaces, 8 slots: the announced set follows the ranks, and
moves when a rank changes.

## Perf

Re-ranking with 200 spaces on a rank change: time and DHT requests (must add none).

## Out of scope

How the app computes a rank (SwarmFS 011: from its mode and the space's health); the seeder count itself (032).

## Notes from the build

- Spec 032 is a written spec only, not built: no seeder count, no app-kept flag. 036 builds the rank input and the
  shared order (`lib/seed-rank.js`); the order is pinned/circle, own, ranked, rest, then most recently used. 032 adds
  its app-kept flag to the first tier and its seeder count as the tie-break before last use, in that one function.
- Decided: `setSeedRank(key, undefined)` forgets a rank (not in the spec). An invalid rank throws a `TypeError`.
- Decided: "in use" for `null` is `space._inUse`; a re-rank runs when a rank is set, not when a space stops being
  in use, so a `null` space that was in use keeps its slot until the next join or rank change.
- Decided: the announce order now treats a circle space like a pinned one, as the seeded set already did (one
  function, FR-006).
- Perf: `perf/scenarios/seedrank.mjs` (200 spaces).
