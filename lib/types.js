// The app's record types, declared at runtime: fields with kinds
// (numbered by declaration order), links with allowed target types, "one per
// member", who may edit, and app-declared indexes. No build step.

const b4a = require('b4a')
const z32 = require('z32')
const fieldsCodec = require('./fields.js')
const { idFromString, idToString } = require('./encodings.js')
const { HypergraphError } = require('./errors.js')

/**
 * @typedef {import('./fields.js').FieldKind} FieldKind
 * @typedef {import('./fields.js').FieldDecl} FieldDecl
 * @typedef {import('./fields.js').EncodedFields} EncodedFields
 * @typedef {'author' | 'members' | { permission: string }} EditRule Who may edit a record: its author, any member, or members whose role has the permission.
 * @typedef {'members' | { permission: string }} PutRule Who may put one: any member who may write, or members whose role has the permission.
 * @typedef {{ by: 'author' } | { by: 'members' } | { by: 'permission', permission: string }} Rule
 */

/**
 * An app's record type.
 * @typedef {object} TypeDeclaration
 * @property {Record<string, FieldKind>} fields The fields and their kinds, in order: a new app version only adds fields at the end.
 * @property {Record<string, string[]>} [links] Per link field, the types it may link to (any type when absent).
 * @property {boolean} [onePerMember] One record per member, per target of its first link field (votes, reactions).
 * @property {EditRule} [editable='author']
 * @property {PutRule} [put='members']
 * @property {{ parent: string }} [scoped] Records of this type sit in a tree: `parent` names the link or string field holding the parent (a record id; empty or the space key: the top; any other string, such as a bin, ends the chain with no rule above). Per-folder write rules (`space.setRule`) apply to them and everything below.
 * @property {string[][]} [index] Lists of fields to query by (`'stamp'` orders).
 * @property {boolean} [shared=false] In a private top space, every member reads its records, newcomers to a secure
 *   conversation too (sealed with a key from the space's disk key, not a chain): for app state written once, a site
 *   record or a member's name. An ex-member keeps reading them until the space is renewed. No `text` or `bytes`
 *   fields: never for content.
 */

/**
 * @typedef {Record<string, TypeDeclaration>} TypeDeclarations
 * @typedef {{ name: string, fields: FieldDecl[], byName: Map<string, FieldDecl>, links: Record<string, string[]>, onePerMember: boolean, target: string | null, editable: Rule, put: Rule, scoped: string | null, index: string[][], codec: import('./fields.js').FieldCodec, shared: boolean }} RecordType
 * @typedef {{ fields: [string, FieldKind][], links?: Record<string, string[]>, onePerMember?: boolean, editable?: Rule, put?: Rule, scoped?: { parent: string }, index?: string[][], shared?: boolean }} StoredType A type as a space keeps it (Types#describe()).
 * @typedef {Record<string, StoredType>} StoredTypes
 */

const KINDS = new Set(fieldsCodec.KINDS)
const RESERVED = new Set(['id', 'type', 'author', 'device', 'stamp', 'edited', 'futureStamp'])

// Hypergraph's own types: apps can't write them. The
// personal space's (PERSONAL) count there only; removals only in an identity
// log, signed by the identity key (lib/space.js).
/** @type {TypeDeclarations} */
const BUILTIN = {
  'hg/device': { fields: { key: 'bytes', name: 'string' } }, // a device of the identity, written by itself
  'hg/space': { fields: { space: 'space', name: 'string', root: 'space', disk: 'bytes' } }, // a space the identity created or joined (root: a sub-space's top space; disk: a private space's disk key)
  'hg/setting': { fields: { name: 'string', value: 'text' }, index: [['name', 'stamp']] }, // JSON value, latest wins
  'hg/heads': { fields: { heads: 'bytes' } }, // a device's log lengths per space
  'hg/device-remove': { fields: { removed: 'bytes', cut: 'bytes', proof: 'bytes' } }, // a device, cut, signed by the identity
  // The graph: never edited or deleted; `off`
  // undoes an earlier one, the latest wins per (from, to, rel) and (on, tag).
  'hg/relation': { fields: { from: 'link', to: 'link', rel: 'string', value: 'float', data: 'text', off: 'bool' } },
  'hg/tag': { fields: { on: 'link', tag: 'string', off: 'bool' } },
  // An epoch key sealed to one device: to its device key (`prekey` 0, a
  // "keep history" space) or to its prekey n (`prekey` n + 1, a secure one)
  'hg/grant': { fields: { to: 'string', epoch: 'uint', commit: 'bytes', prekey: 'uint', sealed: 'bytes' }, index: [['to']] },
  // A secure conversation's prekey, from its device (lib/private/chains.js):
  // `held`, 1 + the newest epoch it holds keys of (0: none): a decider changes
  // the key for a device that lacks it
  'hg/prekey': { fields: { key: 'bytes', n: 'uint', held: 'uint' } },
  // A member's device asks the author for records it can't open any more:
  // `seqs` of `log` (ranges), answered sealed to `reply`
  'hg/resend': { fields: { log: 'bytes', seqs: 'bytes', reply: 'bytes' } },
  // The answer: those records' message keys, sealed to the asker's reply key
  'hg/resent': { fields: { to: 'string', reply: 'bytes', sealed: 'bytes' }, index: [['to']] },
  // A member's report to the moderators: { on, reason } sealed
  // to each moderator device of the moment (lib/space.js report())
  'hg/report': { fields: { boxes: 'bytes' } },
  // An older epoch key sealed with a newer one: whoever holds `from` opens `to`, back to epoch 0
  'hg/key-link': { fields: { from: 'bytes', to: 'bytes', epoch: 'uint', sealed: 'bytes' } },
  // A device in a circle (lib/holding.js): the key holders trust its
  // hand-offs from, whether it holds; `left`: its person left the circle;
  // `online`: a holding device's own share of hours online, last 30 days, in percent;
  // `share`, `used`: its holding budget and what it holds, bytes (absent in older records: unknown)
  'hg/holder': { fields: { client: 'bytes', on: 'bool', left: 'bool', online: 'uint', share: 'uint', used: 'uint' } }
}
const GRAPH = new Set(['hg/relation', 'hg/tag'])
const PERSONAL = new Set(['hg/device', 'hg/space', 'hg/setting', 'hg/heads'])

class Types {
  /** @param {TypeDeclarations} [declarations] */
  constructor (declarations = {}) {
    /** @type {Map<string, RecordType>} */
    this.types = new Map()
    for (const [name, decl] of Object.entries(declarations)) this.types.set(name, declare(name, decl, declarations))
    for (const [name, decl] of Object.entries(BUILTIN)) this.types.set(name, declare(name, decl, BUILTIN, true))
  }

  /**
   * @param {StoredTypes | null | undefined} stored
   */
  static from (stored) {
    return new Types(declarationsOf(stored))
  }

  /**
   * @param {StoredTypes | null | undefined} stored
   * @param {TypeDeclarations | undefined} declarations
   */
  static adding (stored, declarations) {
    return new Types({ ...declarationsOf(stored), ...declarations })
  }

  /**
   * @param {StoredTypes} stored
   * @returns {StoredTypes}
   */
  over (stored) {
    const out = { ...stored }
    for (const [name, t] of Object.entries(this.describe())) {
      if (!out[name] || t.fields.length >= out[name].fields.length) out[name] = t
    }
    return out
  }

  /**
   * @param {string} name
   */
  has (name) { return this.types.has(name) }

  /**
   * @param {string} name
   * @returns {RecordType}
   */
  get (name) {
    const type = this.types.get(name)
    if (!type) throw new HypergraphError('INVALID_TYPE', `Unknown type "${name}": declare it in Hypergraph.open(dir, { types }), or in one space with space.declareTypes()`)
    return type
  }

  names () { return [...this.types.keys()] }

  // Checks values against the type; returns them normalized (records → ids,
  // spaces → keys). Throws INVALID_RECORD naming the type and the field. A
  // field passed as undefined is absent, known or not (helpers shared by an
  // older and a newer app version); an unknown field with a value (null
  // included) is a typo.
  /**
   * @param {string} name
   * @param {Record<string, unknown>} values
   * @returns {Record<string, unknown>}
   */
  validate (name, values) {
    const type = this.get(name)
    if (!values || typeof values !== 'object') throw new HypergraphError('INVALID_RECORD', `A ${name} is an object of fields`)
    /** @type {Record<string, unknown>} */
    const out = {}
    for (const [field, value] of Object.entries(values)) {
      if (value === undefined) continue
      const decl = type.byName.get(field)
      if (!decl) throw new HypergraphError('INVALID_RECORD', `${name} has no field "${field}"`)
      if (value === null) continue
      out[field] = checkValue(name, field, decl.kind, value)
    }
    return out
  }

  /**
   * @param {string} name
   * @param {Record<string, unknown>} values
   * @param {EncodedFields | null} [keep]
   * @returns {EncodedFields}
   */
  encode (name, values, keep = null) {
    /** @type {Uint8Array[]} */
    const links = []
    const fields = this.get(name).codec.encode(values, links, keep)
    return { fields, links }
  }

  /**
   * @param {string} name
   * @param {Uint8Array} fields
   * @param {Uint8Array[]} links
   * @returns {import('./fields.js').DecodedFields}
   */
  decode (name, fields, links) {
    return this.get(name).codec.decode(fields, links)
  }

  /**
   * @param {string} name
   * @param {string} field
   * @param {string} targetType
   */
  linkAllowed (name, field, targetType) {
    const allowed = this.get(name).links[field]
    return !allowed || allowed.includes(targetType)
  }

  /** @returns {StoredTypes} */
  describe () {
    /** @type {StoredTypes} */
    const out = {}
    for (const [name, t] of this.types) {
      if (BUILTIN[name]) continue
      out[name] = { fields: t.fields.map(f => [f.name, f.kind]), links: t.links, onePerMember: t.onePerMember, editable: t.editable, put: t.put, ...(t.scoped ? { scoped: { parent: t.scoped } } : {}), index: t.index, ...(t.shared ? { shared: true } : {}) }
    }
    return out
  }

  // Throws INCOMPATIBLE_TYPES unless this declaration only appends fields to
  // `stored`'s types (link fields with their allowed targets), adds types or
  // adds indexes.
  /**
   * @param {StoredTypes | null | undefined} stored
   */
  checkCompatible (stored) {
    if (!stored) return
    for (const [name, old] of Object.entries(stored)) {
      const now = this.types.get(name)
      if (!now) throw incompatible(`type "${name}" was removed; types can only be added`)
      old.fields.forEach(([field, kind], i) => {
        const f = now.fields[i]
        if (!f || f.name !== field) throw incompatible(`${name}: field "${field}" moved or was removed; fields can only be added at the end`)
        if (f.kind !== kind) throw incompatible(`${name}: field "${field}" changed from ${kind} to ${f.kind}`)
        if (kind === 'link' && JSON.stringify((old.links || {})[field] || null) !== JSON.stringify(now.links[field] || null)) {
          throw incompatible(`${name}: the types field "${field}" may link to changed`)
        }
      })
      if (old.onePerMember !== now.onePerMember) throw incompatible(`${name}: onePerMember changed`)
      // One per member groups by the first link field: one appended to a
      // type that had none would group records differently.
      if (now.onePerMember && now.target && !old.fields.some(([, kind]) => kind === 'link')) {
        throw incompatible(`${name}: field "${now.target}" would be its first link, which changes what one per member counts by`)
      }
      if (JSON.stringify(old.editable) !== JSON.stringify(now.editable)) throw incompatible(`${name}: editable changed`)
      if (JSON.stringify(old.put || { by: 'members' }) !== JSON.stringify(now.put)) throw incompatible(`${name}: put changed`)
      if ((old.scoped ? old.scoped.parent : null) !== now.scoped) throw incompatible(`${name}: scoped changed`)
    }
  }

  // Throws INCOMPATIBLE_TYPES if this declaration and `stored` (a
  // space's) disagree on a type both have: on the fields both have, links,
  // one per member, who may edit or put. An older app (fewer types or
  // fields) agrees.
  /**
   * @param {StoredTypes | null | undefined} stored
   */
  conflict (stored) {
    /** @type {StoredTypes} */
    const common = {}
    for (const [name, old] of Object.entries(stored || {})) {
      const now = this.types.get(name)
      if (!now || BUILTIN[name]) continue
      common[name] = { ...old, fields: old.fields.slice(0, now.fields.length) }
    }
    this.checkCompatible(common)
  }

  // The types whose records the local index may hold with what it derives
  // from their declaration out of date: types it didn't know (no one per
  // member, indexes or checks) and types that gained an index. Link targets
  // derive nothing: they are judged when read.
  /**
   * @param {StoredTypes | null | undefined} stored
   * @returns {string[]}
   */
  stale (stored) {
    if (!stored) return []
    const out = []
    for (const [name, now] of this.types) {
      if (BUILTIN[name]) continue
      const old = stored[name]
      if (!old) {
        out.push(name)
        continue
      }
      if (old.index !== undefined && JSON.stringify(old.index) !== JSON.stringify(now.index)) out.push(name)
    }
    return out
  }
}

/**
 * @param {StoredTypes | null | undefined} stored
 * @returns {TypeDeclarations}
 */
function declarationsOf (stored) {
  /** @type {TypeDeclarations} */
  const decl = {}
  for (const [name, t] of Object.entries(stored || {})) {
    if (!t || !Array.isArray(t.fields)) throw new HypergraphError('INVALID_TYPE', `Type "${name}": not a stored declaration`)
    const by = (/** @type {Rule | undefined} */ rule, /** @type {'author' | 'members'} */ plain) => (rule && rule.by === 'permission' ? { permission: rule.permission } : (rule ? rule.by : plain))
    decl[name] = { fields: Object.fromEntries(t.fields), links: t.links || {}, onePerMember: !!t.onePerMember, editable: by(t.editable, 'author'), put: /** @type {PutRule} */ (by(t.put, 'members')), ...(t.scoped ? { scoped: { parent: t.scoped.parent } } : {}), index: t.index || [], ...(t.shared ? { shared: true } : {}) }
  }
  return decl
}

/**
 * @param {string} name
 * @param {TypeDeclaration} decl
 * @param {TypeDeclarations} all
 * @returns {RecordType}
 */
function declare (name, decl, all, builtin = false) {
  const bad = (/** @type {string} */ msg) => new HypergraphError('INVALID_TYPE', `Type "${name}": ${msg}`)
  if (name.startsWith('hg/') && !builtin) throw bad('names starting with "hg/" are hypergraph\'s own')
  if (!decl || typeof decl !== 'object' || !decl.fields || typeof decl.fields !== 'object') throw bad('declare its fields: { fields: { name: kind } }')

  const fields = Object.entries(decl.fields).map(([field, kind]) => {
    if (RESERVED.has(field)) throw bad(`field "${field}": that name is taken by the record itself (${[...RESERVED].join(', ')})`)
    if (!KINDS.has(kind)) throw bad(`field "${field}" has unknown kind "${kind}" (kinds: ${[...KINDS].join(', ')})`)
    return { name: field, kind }
  })
  const byName = new Map(fields.map(f => [f.name, f]))

  /** @type {Record<string, string[]>} */
  const links = {}
  for (const [field, targets] of Object.entries(decl.links || {})) {
    const f = byName.get(field)
    if (!f || f.kind !== 'link') throw bad(`links.${field}: "${field}" is not a link field`)
    if (!Array.isArray(targets)) throw bad(`links.${field}: a list of type names`)
    for (const target of targets) if (!all[target]) throw bad(`links.${field}: unknown type "${target}"`)
    links[field] = [...targets]
  }

  /** @type {Rule} */
  let editable
  const e = decl.editable === undefined ? 'author' : decl.editable
  if (e === 'author') editable = { by: 'author' }
  else if (e === 'members') editable = { by: 'members' }
  else if (e && typeof e === 'object' && typeof e.permission === 'string' && e.permission) editable = { by: 'permission', permission: e.permission }
  else throw bad('editable is "author", "members" or { permission: name }')

  // who may put one: any member who may write (the
  // default), or members whose role has a permission (hypergraph's own
  // included: { permission: 'decide' } is the owner and admins).
  /** @type {Rule} */
  let put
  if (decl.put === undefined || decl.put === 'members') put = { by: 'members' }
  else if (decl.put && typeof decl.put === 'object' && typeof decl.put.permission === 'string' && decl.put.permission) put = { by: 'permission', permission: decl.put.permission }
  else throw bad('put is "members" or { permission: name }')

  let scoped = null
  if (decl.scoped !== undefined) {
    const parent = decl.scoped && typeof decl.scoped === 'object' ? decl.scoped.parent : null
    const f = typeof parent === 'string' ? byName.get(parent) : null
    if (!f || (f.kind !== 'link' && f.kind !== 'string')) throw bad('scoped is { parent: name of a link or string field }')
    scoped = f.name
  }

  const index = []
  for (const keys of decl.index || []) {
    if (!Array.isArray(keys) || !keys.length) throw bad('index is a list of field lists, e.g. [[\'forum\', \'stamp\']]')
    for (const k of keys) if (k !== 'stamp' && !byName.has(k)) throw bad(`index: unknown field "${k}"`)
    index.push(keys.filter(k => k !== 'stamp'))
  }

  if (decl.shared !== undefined && typeof decl.shared !== 'boolean') throw bad('shared is true or false')
  // shared records are read by ex-members until a renew: app state, never content
  if (decl.shared && fields.some((f) => f.kind === 'text' || f.kind === 'bytes')) throw bad('a shared type holds no text or bytes fields: those are content, kept to members')

  const firstLink = fields.find(f => f.kind === 'link')
  return {
    name,
    fields,
    byName,
    links,
    onePerMember: !!decl.onePerMember,
    target: decl.onePerMember && firstLink ? firstLink.name : null,
    editable,
    put,
    scoped,
    index,
    codec: fieldsCodec.codec(fields),
    shared: !!decl.shared
  }
}

/**
 * @param {string} type
 * @param {string} field
 * @param {FieldKind} kind
 * @param {any} value App input of any shape, checked here field by field.
 */
function checkValue (type, field, kind, value) {
  const bad = (/** @type {string} */ what) => new HypergraphError('INVALID_RECORD', `${type}.${field} must be ${what}`)
  switch (kind) {
    case 'string':
    case 'text':
      if (typeof value !== 'string') throw bad('a string')
      return value
    case 'int':
      if (!Number.isSafeInteger(value)) throw bad('an integer')
      return value
    case 'uint':
      if (!Number.isSafeInteger(value) || value < 0) throw bad('a positive integer or 0')
      return value
    case 'float':
      if (typeof value !== 'number') throw bad('a number')
      return value
    case 'bool':
      if (typeof value !== 'boolean') throw bad('true or false')
      return value
    case 'bytes':
      if (!b4a.isBuffer(value)) throw bad('bytes')
      return value
    case 'ref':
      if (!value || typeof value !== 'object' || !Array.isArray(value.src) || !value.src.every(/** @param {unknown} s */ s => typeof s === 'string')) throw bad('a reference { src: [addresses], size, type, digest }')
      if (value.size !== undefined && (!Number.isSafeInteger(value.size) || value.size < 0)) throw bad('a reference with a positive size')
      return { src: value.src, size: value.size || 0, type: value.type || '', digest: value.digest || '', mutable: !!value.mutable }
    case 'link': {
      const id = typeof value === 'string' ? value : (value && typeof value.id === 'string' ? value.id : null)
      if (!id) throw bad('a record or its id')
      try { return idToString(idFromString(id)) } catch { throw bad('a record or its id') }
    }
    case 'space': {
      const key = typeof value === 'string' ? value : (value && value.key) || null
      let bytes = null
      try { bytes = typeof key === 'string' ? z32.decode(key) : key } catch {}
      if (!b4a.isBuffer(bytes) || bytes.byteLength !== 32) throw bad('a space or its key')
      return z32.encode(bytes)
    }
  }
  throw bad(`a known kind (not ${kind})`)
}

/**
 * @param {string} msg
 */
function incompatible (msg) {
  return new HypergraphError('INCOMPATIBLE_TYPES', `${msg}. Between app versions, only adding fields at the end of a type and adding types is allowed.`)
}

module.exports = { Types, BUILTIN, PERSONAL, GRAPH }
