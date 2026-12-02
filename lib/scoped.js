// Write rules on a tree (`scoped` types, `space.setRule`): may this identity
// write in a folder? The nearest rule up the parent chain decides.

const b4a = require('b4a')
const z32 = require('z32')
const enc = require('./encodings.js')
const { rankOf } = require('./decisions/state.js')

const MAX_DEPTH = 64 // a chain longer than this, or one that loops, has no rule above the break

/**
 * @typedef {import('./types.js').Types} Types
 * @typedef {import('./decisions/state.js').AnyState} AnyState
 * @typedef {{ type: string, fields: Uint8Array, links: Uint8Array[] }} Row
 * @typedef {(id: string) => Promise<string | null | undefined>} ParentOf The hex id of a record's parent: null for the top, undefined while the record is not held.
 * @typedef {{ author: Uint8Array, id: Uint8Array | null }} Writer `id`: where the write sits (a record's id); null for one about to be written.
 */

/**
 * @param {Types} types
 * @param {string} type
 */
const isScoped = (types, type) => types.has(type) && !!types.get(type).scoped

const BREAK = 'break' // a parent that is neither a record nor the top (a bin): no rule above it

/**
 * What a parent field's value names: a record's hex id, null for the top (empty, or the space key as
 * z32 or hex), BREAK for anything else.
 * @param {unknown} value
 * @param {string} spaceHex
 * @returns {string | null}
 */
function parentOfValue (value, spaceHex) {
  if (!value) return null
  if (typeof value !== 'string') return BREAK
  if (value === spaceHex) return null
  try {
    if (b4a.toString(z32.decode(value), 'hex') === spaceHex) return null
  } catch {}
  try {
    const bytes = enc.idBytes(value)
    const hex = b4a.toString(bytes, 'hex')
    if (hex === spaceHex) return null
    if (bytes.length <= 32) return BREAK
    enc.idParts(bytes)
    return hex
  } catch {
    return BREAK
  }
}

/**
 * The parent a record of a scoped type names (see parentOfValue); undefined
 * when its fields are not here (content dropped).
 * @param {Types} types
 * @param {Row} row
 * @param {string} spaceHex
 * @returns {string | null | undefined}
 */
function parentOfRow (types, row, spaceHex) {
  if (!isScoped(types, row.type)) return null
  try {
    return parentOfValue(types.decode(row.type, row.fields, row.links)[/** @type {string} */ (types.get(row.type).scoped)], spaceHex)
  } catch {
    return undefined
  }
}

/**
 * @param {Types} types
 * @param {(id: Uint8Array) => Promise<Row | null>} rowOf
 * @param {string} spaceHex
 * @returns {ParentOf}
 */
function parentReader (types, rowOf, spaceHex) {
  return async (id) => {
    const row = await rowOf(b4a.from(id, 'hex'))
    return row ? parentOfRow(types, row, spaceHex) : undefined
  }
}

/**
 * May `who` write in the folder `start` (a record id in hex, or null for the top)?
 * `first`: the record itself, with the parent it has in the version being
 * judged (its own rule counts too); without it the walk starts at `start`.
 * true | false | 'wait' (a record up the chain is not held yet).
 * @param {{ state: AnyState, spaceHex: string, parentOf: ParentOf }} ctx
 * @param {Writer} who
 * @param {string | null} start
 * @param {{ id: string, parent: string | null } | null} [first]
 * @returns {Promise<boolean | 'wait'>}
 */
async function mayWriteIn ({ state, spaceHex, parentOf }, who, start, first = null) {
  const at = who.id ? enc.idParts(who.id) : null
  // a write already in a log counts below the cut recorded when its author lost the right (as for edits of a shared type)
  if (at ? at.seq < state.editLimit(who.author, 'decide', at.log) : state.can(who.author, 'decide')) return true // owner and admins write everywhere
  if (!at && !state.can(who.author, 'post')) return false // a rule never grants what the space's roles don't (a log's records passed that check)
  const me = b4a.toString(who.author, 'hex')
  const role = state.roleOf(who.author)
  if (start === BREAK) return true
  const seen = new Set()
  /** @type {string | null} */
  let id = first ? first.id : start
  let parent = first ? first.parent : undefined
  for (let depth = 0; depth <= MAX_DEPTH; depth++) {
    const node = id || spaceHex
    if (seen.has(node)) return true
    seen.add(node)
    const rule = state.ruleAt(node, at)
    if (rule) {
      if (rule.members.has(me)) return /** @type {boolean} */ (rule.members.get(me))
      if (rule.minRole) return rankOf(role) >= rankOf(rule.minRole)
    }
    if (node === spaceHex) return true
    if (parent === undefined) parent = await parentOf(node)
    if (parent === undefined) return 'wait'
    if (parent === BREAK) return true
    id = parent
    parent = undefined
  }
  return true
}

/**
 * May `who` edit or delete the record `row` (of a scoped type), which sits
 * in `parent` in the version being judged? Needs write at the record itself
 * and up from its parent; a move (`newParent` given and different: null is the
 * top) needs write at the destination too.
 * @param {{ state: AnyState, spaceHex: string, parentOf: ParentOf }} ctx
 * @param {Writer} who
 * @param {{ id: Uint8Array }} row
 * @param {number} kind
 * @param {string | null | undefined} parent
 * @param {string | null | undefined} newParent
 * @returns {Promise<boolean | 'wait'>}
 */
async function mayChangeIn (ctx, who, row, kind, parent, newParent) {
  if (parent === undefined) return 'wait'
  const source = await mayWriteIn(ctx, who, null, { id: b4a.toString(row.id, 'hex'), parent })
  if (source !== true || kind !== enc.EDIT || newParent === undefined || newParent === parent) return source
  return mayWriteIn(ctx, who, newParent)
}

/**
 * May `who` have put `row` (of a scoped type) where it sits?
 * @param {Types} types
 * @param {{ state: AnyState, spaceHex: string, parentOf: ParentOf }} ctx
 * @param {Writer} who
 * @param {Row} row
 * @returns {Promise<boolean | 'wait'>}
 */
async function mayPutIn (types, ctx, who, row) {
  const parent = parentOfRow(types, row, ctx.spaceHex)
  return parent === undefined ? 'wait' : mayWriteIn(ctx, who, parent)
}

module.exports = { mayChangeIn, mayPutIn, isScoped, parentOfValue, parentOfRow, parentReader, mayWriteIn, MAX_DEPTH }
