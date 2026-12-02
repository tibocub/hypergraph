// The one order for announce slots and the seeded set. Lower comes first:
// pinned (and circle) spaces, own, spaces the app ranked (lowest rank first),
// the rest; a space the app ranked `null` is last and only counts while in use.
// A sub-space takes its top space's rank. Ties: most recently used.

const b4a = require('b4a')

const PINNED = 0
const OWN = 1
const RANKED = 2
const REST = 3
const DECLINED = 4

/**
 * @typedef {{ hex: string, key?: unknown, rootKey?: Uint8Array | null, _pinned?: boolean, _circle?: boolean, _own?: boolean, _used?: number, _inUse?: boolean }} Ranked
 */

/**
 * The app's rank for `space`'s top space: a number, `null`, or undefined.
 * @param {{ _seedRanks?: Map<string, number | null>, _spaces: Map<string, Ranked> }} hg
 * @param {Ranked} space
 */
function appRank (hg, space) {
  if (!hg._seedRanks || !hg._seedRanks.size) return undefined
  const top = space.rootKey ? hg._spaces.get(b4a.toString(space.rootKey, 'hex')) || space : space
  return typeof top.key === 'string' ? hg._seedRanks.get(top.key) : undefined
}

/**
 * @param {Parameters<typeof appRank>[0]} hg
 * @param {Ranked} space
 * @returns {number}
 */
function tier (hg, space) {
  if (space._pinned || space._circle) return PINNED
  if (space._own) return OWN
  const r = appRank(hg, space)
  if (r === undefined) return REST
  if (r === null) return space._inUse ? REST : DECLINED
  return RANKED
}

/**
 * @param {Parameters<typeof appRank>[0]} hg
 * @param {Ranked} a
 * @param {Ranked} b
 * @returns {number} negative when `a` goes first
 */
function compare (hg, a, b) {
  const ta = tier(hg, a)
  const tb = tier(hg, b)
  if (ta !== tb) return ta - tb
  if (ta === RANKED) {
    const d = /** @type {number} */ (appRank(hg, a)) - /** @type {number} */ (appRank(hg, b))
    if (d) return d
  }
  return (b._used || 0) - (a._used || 0)
}

module.exports = { compare, tier, appRank, DECLINED }
