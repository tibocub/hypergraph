// Applying decisions. Runs inside
// Autobase's apply, in the same order on every member, so it must be
// deterministic: it reads only the view and the decision itself, never the
// clock or the network. A decision counts only if its author held the
// permission at that point of the order; anything else, malformed included,
// is skipped.
//
// The view is a Hyperbee (keys: meta, member:<id>, writer:<key>, writers:<id>,
// gone:<id>:<device>, redeemed:<invite>:<id>, uses:<invite>, cut:<id>,
// role:<name>, banned:<id>, mod:<record id>, epochs; subspaces,
// subspace:<key>, and a sub-space's own entries under sub:<key>:…);
// lib/decisions/state.js reads it.
//
// Decision rights follow devices: the writers of the log are
// devices of members whose role has `decide` or `moderate` (a device claims
// its key with `writer/add`); a device removal signed by the identity key
// (`device/remove`) takes its keys away; one device per member with `decide`
// settles the order (an Autobase indexer).
//
// Sub-spaces: a sub-space's decisions are kept in
// its top space's decision log, as `scoped { space, decision }`, so they are
// in one order with the parent's. Inside one, a member's role is their own
// there, else their parent's (for a private sub-space only the owner's and
// admins'), and nobody banned in it or above has any; its own entries
// (members, bans, cuts, moderation, invites, epochs, settings) are kept
// under `sub:<key>:`.

const c = require('compact-encoding')
const b4a = require('b4a')
const crypto = require('hypercore-crypto')
const enc = require('../encodings.js')
const { Identity } = require('../identity.js')
const { verifyInvite, verifyRedemption } = require('../invites.js')
const { ROLES, ACTIONS, OWN, can, permissionsOf, mayAssign, mayInvite, mayRemove, grantable, rankOf } = require('./state.js')
const { validLimit } = require('../limit.js')
const { Types } = require('../types.js')
const { MAX_MEMBERS } = require('../circles.js')

/**
 * @typedef {import('../encodings.js').Decision} Decision
 * @typedef {import('../encodings.js').CutEntry} CutEntry
 * @typedef {import('./state.js').CustomRoles} CustomRoles
 * @typedef {import('autobase').Host} Host
 */

/**
 * A decision log view entry: JSON, its shape set by its key (see the top of this file).
 * @typedef {{ key: string, value: any }} ViewNode
 * @typedef {{ gt?: string, gte?: string, lt?: string, lte?: string, reverse?: boolean, limit?: number }} ViewRange
 */

/**
 * The decision log's view: a Hyperbee of JSON values.
 * @typedef {object} View
 * @property {(key: string) => Promise<ViewNode | null>} get
 * @property {(key: string, value: unknown) => Promise<void>} put
 * @property {(key: string) => Promise<void>} del
 * @property {(range?: ViewRange) => AsyncIterable<ViewNode>} createReadStream
 * @property {(from: number, range?: ViewRange) => AsyncIterable<{ left: ViewNode | null, right: ViewNode | null }>} createDiffStream
 * @property {() => View} snapshot
 * @property {(length: number) => View} checkout
 * @property {() => Promise<void>} ready
 * @property {() => Promise<void>} close
 * @property {import('hypercore')} core
 * @property {number} version
 */

/**
 * What apply writes through: the view, counting writes.
 * @typedef {Pick<View, 'get' | 'createReadStream'>} ViewReader
 * @typedef {ViewReader & Pick<View, 'put' | 'del'> & { writes: number }} ApplyView
 * @typedef {(name: string) => string} Scoper A scope's own view key.
 */

/** @param {Uint8Array} b */
const hex = (b) => b4a.toString(b, 'hex')
const NS_WRITER = b4a.from('hypergraph/writer\0')
const NS_REMOVE = b4a.from('hypergraph/device-remove\0')

/** @param {Uint8Array} writerKey @param {Uint8Array} space */
const writerSignable = (writerKey, space) => b4a.concat([NS_WRITER, writerKey, space])

// What the identity key signs to remove a device from a space: the same
// bytes are a record in an identity log and a decision here.
/** @param {Uint8Array} space @param {Uint8Array} device @param {Uint8Array} cut */
const removalSignable = (space, device, cut) => b4a.concat([NS_REMOVE, space, device, cut])

/**
 * @param {Identity} identity
 * @param {Uint8Array} writerKey
 * @param {Uint8Array} space
 */
function initProof (identity, writerKey, space) {
  return identity.attest(writerSignable(writerKey, space))
}

/** @type {(string | null | undefined)[]} */
const POLICIES = ['auto', 'everything'] // storage policies
/** @type {(string | null | undefined)[]} */
const HISTORY = ['visible', 'hidden'] // a private space's history
const MAX_HELPERS = 8 // helpers per space
const MAX_LISTED = 1000 // logs per logs/list decision
const MAX_TYPES = 32 * 1024 // a types/set declaration's bytes
const MAX_EPOCH_LOGS = 10000 // writer logs per secure epoch
const MAX_RULE_MEMBERS = 256 // per-member overrides in one scope rule

/**
 * @param {unknown[]} list
 * @returns {string[] | null}
 */
function validHelpers (list) {
  if (list.length > MAX_HELPERS || !list.every((k) => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k))) return null
  return /** @type {string[]} */ ([...new Set(list)])
}

const SCOPED = new Set(['member/remove', 'role/set', 'moderate', 'invite/redeem', 'invite/revoke', 'key/rotate', 'settings/set', 'subspace/create'])

/** @param {string | null} scope */
const P = (scope) => (scope ? `sub:${scope}:` : '')

/**
 * @param {import('autobase').Node[]} nodes
 * @param {View} view
 * @param {Host | null} host
 * @param {{ space: Uint8Array }} opts
 */
async function applyNodes (nodes, view, host, { space }) {
  for (const { value, from } of nodes) {
    /** @type {(Decision & { ignored?: boolean }) | null} */
    let d = null
    try { d = c.decode(enc.decision, value) } catch { continue }
    const before = await view.get(`writer:${hex(from.key)}`)
    const counting = countWrites(view)
    let scope = null
    if (d.type === 'scoped') {
      scope = hex(d.space)
      try { d = c.decode(enc.decision, d.decision) } catch { continue }
      if (!SCOPED.has(d.type)) d = { ...d, ignored: true }
    }
    const chain = scope ? await chainOf(view, scope) : []
    // The decision's code: a log made after it carries it, if it
    // lets someone back in (admit()).
    if (!d.ignored && chain) await applyOne(d, from.key, counting, host, space, chain, hex(crypto.hash(b4a.concat([from.key, value]))))
    if (d.type !== 'logs/list') await listDecision(view, d, from.key, before ? before.value : null, counting.writes > 0, scope) // bookkeeping, not a decision people make
  }
}

// A sub-space and the sub-spaces above it, nearest first ([] for the top
// space), or null if it isn't one.
/**
 * @param {ViewReader} view
 * @param {string} scope
 * @returns {Promise<string[] | null>}
 */
async function chainOf (view, scope) {
  /** @type {string[]} */
  const chain = []
  for (let s = scope; s; ) {
    const node = await view.get(`subspace:${s}`)
    if (!node || chain.includes(s)) return null
    chain.push(s)
    s = node.value.parent
  }
  return chain
}

/**
 * @param {ViewReader} view
 * @returns {Promise<{ key: string, parent: string | null, private: boolean }[]>}
 */
async function subspacesOf (view) {
  const node = await view.get('subspaces')
  /** @type {{ key: string, parent: string | null, private: boolean }[]} */
  const out = []
  for (const key of node ? node.value.keys : []) {
    const info = await view.get(`subspace:${key}`)
    if (info) out.push({ key, parent: info.value.parent, private: info.value.private })
  }
  return out
}

/**
 * @param {{ key: string, parent: string | null }[]} subs
 * @param {string} scope
 * @param {string | null} top
 */
function below (subs, scope, top) {
  /** @type {Map<string | null, { key: string, parent: string | null }>} */
  const byKey = new Map(subs.map((s) => [s.key, s]))
  for (let s = byKey.get(scope); s; s = byKey.get(s.parent)) if (s.parent === top) return true
  return false
}

// Someone's member entry as it counts in `chain` (nearest first; [] for the
// top space), or null: banned there or anywhere above, or not a member; in a
// private sub-space, the parent's members count only as owner or admin.
// A top space's members (a circle's, at most MAX_MEMBERS + 1 read).
/**
 * @param {ViewReader} view
 */
async function countMembers (view) {
  let n = 0
  for await (const entry of view.createReadStream({ gte: 'member:', lt: 'member;' })) if (entry && ++n > MAX_MEMBERS) break
  return n
}

/**
 * @param {ViewReader} view
 * @param {string[]} chain
 * @param {string} id
 * @returns {Promise<import('./state.js').Member & { writer?: string | null, writerDevice?: string | null } | null>}
 */
async function memberIn (view, chain, id) {
  for (const s of [...chain, null]) if (await view.get(`${P(s)}banned:${id}`)) return null
  /** @param {number} i @returns {Promise<import('./state.js').Member & { writer?: string | null, writerDevice?: string | null } | null>} */
  const own = async (i) => {
    if (i === chain.length) {
      const node = await view.get(`member:${id}`)
      return node ? node.value : null
    }
    const node = await view.get(`${P(chain[i])}member:${id}`)
    if (node) return node.value
    const up = await own(i + 1)
    if (!up) return null
    const info = await view.get(`subspace:${chain[i]}`)
    if (/** @type {ViewNode} */ (info).value.private && up.role !== 'owner' && up.role !== 'admin') return null
    return up
  }
  return own(0)
}

/**
 * @param {ViewReader} view
 * @param {string[]} chain
 * @param {string} id
 */
async function bannedIn (view, chain, id) {
  for (const s of [...chain, null]) if (await view.get(`${P(s)}banned:${id}`)) return true
  return false
}

/**
 * @param {View} view
 * @returns {ApplyView}
 */
function countWrites (view) {
  /** @type {ApplyView} */
  const out = {
    writes: 0,
    get: (key) => view.get(key),
    createReadStream: (range) => view.createReadStream(range),
    put: (key, value) => { out.writes++; return view.put(key, value) },
    del: (key) => { out.writes++; return view.del(key) }
  }
  return out
}

// The decision list (space.decisions()): every decision in
// the order applied, readable — who (the identity and device of its writer
// key then), what, when (the decider's stamp), why, and whether it counted.
// Kept in the view after every other key (`~log:`), so Autobase's reorders
// rewrite it like the rest, and every member lists the same once settled.
// `space`: the sub-space it was about, or none.
/**
 * @param {Pick<View, 'get' | 'put'>} view
 * @param {Decision} d
 * @param {Uint8Array} writer
 * @param {{ identity: string, device: string } | null} w The writer key's entry before the decision.
 * @param {boolean} counted
 * @param {string | null} [scope]
 */
async function listDecision (view, d, writer, w, counted, scope = null) {
  const node = await view.get('~count')
  const seq = node ? node.value : 0
  /** @type {Record<string, unknown>} */
  const entry = { type: d.type, at: d.stamp, writer: hex(writer), by: w ? w.identity : null, device: w ? w.device : null, counted, ...details(d) }
  if (scope) entry.space = scope
  if (d.type === 'space/init' && counted) {
    const meta = await view.get('meta')
    entry.by = /** @type {ViewNode} */ (meta).value.owner
    const info = await view.get(`writer:${hex(writer)}`)
    entry.device = info ? info.value.device : null
  }
  await view.put(DECISION_KEY + String(seq).padStart(12, '0'), entry)
  await view.put('~count', seq + 1)
}

const DECISION_KEY = '~log:'

/**
 * @param {Decision} d
 * @returns {Record<string, unknown>}
 */
function details (d) {
  switch (d.type) {
    case 'space/init': return { name: d.name, policy: d.policy }
    case 'member/add': case 'member/remove': return { identity: hex(d.identity) }
    case 'role/define': return { name: d.name, permissions: d.permissions }
    case 'role/set': return { identity: hex(d.identity), role: d.role }
    case 'moderate': return { action: d.action, target: hex(d.target), reason: d.reason, ...(d.drop ? { drop: d.drop } : {}) }
    case 'invite/redeem': {
      try {
        const r = c.decode(enc.redemption, d.redemption)
        return { identity: hex(r.identity), role: r.invite.role, invite: hex(r.invite.id), maker: hex(r.invite.maker) }
      } catch { return {} }
    }
    case 'invite/revoke': {
      try {
        const inv = c.decode(enc.invite, d.invite)
        return { invite: hex(inv.id), role: inv.role, maker: hex(inv.maker) }
      } catch { return {} }
    }
    case 'settings/set': return { policy: d.policy, rules: d.rules, history: d.history, helpers: d.helpers, ...(d.public != null ? { public: d.public } : {}), ...(d.disappearing != null ? { disappearing: d.disappearing } : {}) }
    case 'types/set': return { version: d.version }
    case 'writer/add': return { key: hex(d.key) }
    case 'device/remove': return { removed: hex(d.device) }
    case 'subspace/create': return { key: hex(d.key), name: d.name, private: d.private }
    case 'key/rotate': return { epoch: d.epoch, devices: d.logs.length }
    case 'space/renewed': return { from: hex(d.from), last: d.last }
    case 'space/moved': return { devices: d.boxes.length }
    case 'history/trim': return { before: d.before, logs: d.logs.length }
    case 'scope/rule': return { scope: hex(d.scope), minRole: d.minRole || null, members: d.members.length }
    default: return {}
  }
}

/**
 * @param {Decision} d
 * @param {Uint8Array} writer
 * @param {ApplyView} view
 * @param {Host | null} host
 * @param {Uint8Array} space
 * @param {string[]} [chain]
 * @param {string | null} [code]
 */
async function applyOne (d, writer, view, host, space, chain = [], code = null) {
  const scope = chain[0] || null
  /** @param {string} name */
  const K = (name) => P(scope) + name // this scope's own keys
  if (d.type === 'space/init') {
    if (await view.get('meta')) return
    if (!b4a.equals(writer, space)) return // the space's first writer only
    const info = Identity.verify(d.proof, writerSignable(writer, space))
    if (!info) return
    const owner = hex(info.identity)
    await view.put('meta', { name: d.name, owner, policy: d.policy, private: d.private, version: d.version, parent: d.parent ? hex(d.parent) : null, stamp: d.stamp, ...(d.circle ? { circle: true } : {}) })
    await view.put(`member:${owner}`, { role: 'owner', by: owner, stamp: d.stamp })
    await view.put(`writer:${hex(writer)}`, { identity: owner, device: hex(info.device), indexer: true })
    await view.put(`writers:${owner}`, { keys: [hex(writer)] })
    return
  }

  if (d.type === 'space/renewed') return applyRenewed(d, writer, view, space)

  const writerNode = await view.get(`writer:${hex(writer)}`)
  if (!writerNode) return
  const author = writerNode.value.identity
  /** @param {string} id */
  const memberOf = (id) => memberIn(view, chain, id)
  /** @param {string} id @returns {Promise<string | null>} */
  const roleOf = async (id) => {
    const m = await memberOf(id)
    return m ? m.role : null
  }
  /** @type {CustomRoles} */
  const custom = new Map()
  /** @param {(string | null)[]} names */
  const load = async (...names) => {
    for (const name of names) {
      if (!name || ROLES[name] || custom.has(name)) continue
      const node = await view.get(`role:${name}`)
      if (node) custom.set(name, node.value.permissions)
    }
  }
  const authorRole = await roleOf(author)
  await load(authorRole)

  switch (d.type) {
    case 'member/add': {
      if (scope || !can(authorRole, 'decide', custom)) return
      const id = hex(d.identity)
      if (await roleOf(id) || await view.get(`banned:${id}`)) return // already in: never a step down
      await view.put(`member:${id}`, { role: 'member', by: author, stamp: d.stamp })
      await admit(view, K, id, 'member', custom, code)
      return
    }
    case 'member/remove': {
      const id = hex(d.identity)
      const role = await roleOf(id)
      await load(role)
      if (!role || !mayRemove(authorRole, role, 'decide', custom)) return
      if (!(await view.get(K(`member:${id}`)))) return // inside a sub-space: what it gave only
      await view.del(K(`member:${id}`))
      await dropBelow(view, scope, id) // removed here: out of every sub-space below
      const after = await roleOf(id)
      await load(after)
      if (can(role, 'post', custom) && !can(after, 'post', custom)) await recordCut(view, K(`cut:${id}`), d.cut, d.stamp)
      await recordEditCuts(view, K(`editcut:${id}`), lostPermissions(role, after, custom), d.cut)
      await settle(view, host, id, custom)
      return
    }
    case 'role/define': {
      const name = d.name
      if (scope || !can(authorRole, 'roles', custom) || !name || ROLES[name]) return
      const permissions = [...new Set(d.permissions.filter((p) => typeof p === 'string' && p))]
      const node = await view.get(`role:${name}`)
      // Taking `post` or an app's permission (records aren't ordered against
      // decisions) from a role would need a cut for each holder: refused
      // (give holders another role instead). Hypergraph's
      // own decision rights may go: decisions are checked at their point.
      if (node && node.value.permissions.some((/** @type {string} */ p) => !OWN.includes(p) && !permissions.includes(p))) return
      if (!grantable(authorRole, permissions, custom)) return
      await view.put(`role:${name}`, { permissions, by: author, stamp: d.stamp })
      return
    }
    case 'role/set': {
      const id = hex(d.identity)
      if (await bannedIn(view, chain, id)) return
      const member = await memberOf(id)
      const current = member ? member.role : null
      await load(current, d.role)
      if (!mayAssign(authorRole, current, d.role, custom)) return
      const next = { role: d.role, by: author, stamp: d.stamp, writer: member ? member.writer || null : null, writerDevice: member ? member.writerDevice || null : null }
      await view.put(K(`member:${id}`), next)
      await admit(view, K, id, d.role, custom, code)
      if (current && can(current, 'post', custom) && !can(d.role, 'post', custom)) await recordCut(view, K(`cut:${id}`), d.cut, d.stamp)
      if (current) await recordEditCuts(view, K(`editcut:${id}`), lostPermissions(current, d.role, custom), d.cut)
      if (next.writer && mayWrite(d.role, custom)) await addKey(view, host, id, next.writer, next.writerDevice)
      await settle(view, host, id, custom)
      return
    }
    case 'moderate': {
      if (!ACTIONS.includes(d.action) || !can(authorRole, 'moderate', custom)) return
      if (d.action === 'ban') {
        if (d.target.byteLength !== 32) return
        const id = hex(d.target)
        if (await view.get(K(`banned:${id}`))) {
          if (d.drop === 'all') await dropAll(view, scope, id, d.cut, d.stamp)
          return
        }
        const role = await roleOf(id)
        await load(role)
        if (!mayRemove(authorRole, role, 'moderate', custom)) return
        await view.put(K(`banned:${id}`), { by: author, reason: d.reason, stamp: d.stamp, ...(d.drop === 'all' ? { drop: 'all' } : {}) })
        // Someone with no role here may write in a sub-space below (a guest):
        // the cut the moderator held for their logs there counts.
        if (!role) {
          if (d.cut.length) await recordCut(view, K(`cut:${id}`), d.cut, d.stamp)
          if (d.drop === 'all') await dropAll(view, scope, id, d.cut, d.stamp)
          await settle(view, host, id, custom)
          return
        }
        await view.del(K(`member:${id}`))
        if (can(role, 'post', custom)) await recordCut(view, K(`cut:${id}`), d.cut, d.stamp)
        await recordEditCuts(view, K(`editcut:${id}`), lostPermissions(role, null, custom), d.cut)
        if (d.drop === 'all') await dropAll(view, scope, id, d.cut, d.stamp)
        await settle(view, host, id, custom)
        return
      }
      if (d.action === 'unban') {
        // Lifts the ban (this scope's own: a ban above stays); its cut stays,
        // so what they wrote during it never counts: let back in, they write
        // in a new log.
        if (d.target.byteLength !== 32) return
        const id = hex(d.target)
        const ban = await view.get(K(`banned:${id}`))
        if (!ban) return
        const byRole = await roleOf(ban.value.by)
        await load(byRole)
        if (authorRole !== 'owner' && byRole && rankOf(byRole) > rankOf(/** @type {string} */ (authorRole))) return // not below who banned
        await view.del(K(`banned:${id}`))
        return
      }
      try { c.decode(enc.recordId, d.target) } catch { return }
      const key = K(`mod:${hex(d.target)}`)
      const node = await view.get(key)
      const m = node ? { ...node.value } : { flagged: false, hidden: false, removed: false }
      if (m.removed) return // for good
      if (d.action === 'flag') m.flagged = true
      else if (d.action === 'hide') m.hidden = true
      else if (d.action === 'reveal') m.hidden = false
      else if (d.action === 'remove') m.removed = true
      await view.put(key, m)
      return
    }
    case 'invite/redeem': {
      if (!can(authorRole, 'decide', custom)) return
      let r = null
      try { r = c.decode(enc.redemption, d.redemption) } catch { return }
      const signer = verifyRedemption(r, space)
      if (!signer) return
      const inv = r.invite
      if (!b4a.equals(inv.space, scope ? b4a.from(scope, 'hex') : space)) return
      const id = hex(r.identity)
      const inviteId = hex(inv.id)
      if (await bannedIn(view, chain, id)) return
      if (await view.get(K(`redeemed:${inviteId}:${id}`))) return // the same person counts once
      if (await view.get(K(`revoked:${inviteId}`))) return
      if (inv.expires && d.stamp > inv.expires) return // the recorder's stamp: a writer's
      const usesNode = await view.get(K(`uses:${inviteId}`))
      const used = usesNode ? usesNode.value.count : 0
      if (inv.uses && used >= inv.uses) return
      const makerRole = await roleOf(hex(inv.maker))
      await load(makerRole, inv.role)
      if (!mayInvite(makerRole, inv.role, custom)) return
      const member = await memberOf(id)
      if (member) await load(member.role)
      if (!scope && /** @type {ViewNode} */ (await view.get('meta')).value.circle) { // owner and admins invite, 50 at most
        if (makerRole !== 'owner' && makerRole !== 'admin') return
        if (!member && await countMembers(view) >= MAX_MEMBERS) return
      }
      if (!member || rankOf(member.role) < rankOf(inv.role)) { // never a step down
        const next = { role: inv.role, by: hex(inv.maker), stamp: d.stamp, writer: hex(r.writer), writerDevice: hex(signer.device) }
        await view.put(K(`member:${id}`), next)
        await admit(view, K, id, inv.role, custom, code)
        if (mayWrite(inv.role, custom)) await addKey(view, host, id, next.writer, next.writerDevice)
        await settle(view, host, id, custom)
      }
      const subs = await subspacesOf(view)
      for (const key of inv.subspaces.map(hex)) {
        if (!below(subs, key, scope)) continue
        const subChain = await chainOf(view, key)
        if (!subChain || await bannedIn(view, subChain, id)) continue
        const makerThere = await memberIn(view, subChain, hex(inv.maker))
        if (!makerThere || !mayInvite(makerThere.role, inv.role, custom)) continue
        const there = await memberIn(view, subChain, id)
        if (there && rankOf(there.role) >= rankOf(inv.role)) continue
        const own = await view.get(`sub:${key}:member:${id}`)
        if (own && rankOf(own.value.role) >= rankOf(inv.role)) continue
        await view.put(`sub:${key}:member:${id}`, { role: inv.role, by: hex(inv.maker), stamp: d.stamp })
        await admit(view, (name) => `sub:${key}:${name}`, id, inv.role, custom, code)
      }
      await view.put(K(`redeemed:${inviteId}:${id}`), { at: d.stamp, by: author })
      await view.put(K(`uses:${inviteId}`), { count: used + 1 })
      return
    }
    case 'invite/revoke': {
      let inv = null
      try { inv = c.decode(enc.invite, d.invite) } catch { return }
      if (!b4a.equals(inv.space, scope ? b4a.from(scope, 'hex') : space) || !verifyInvite(inv, space)) return
      if (!can(authorRole, 'decide', custom) && author !== hex(inv.maker)) return
      if (await view.get(K(`revoked:${hex(inv.id)}`))) return
      await view.put(K(`revoked:${hex(inv.id)}`), { by: author, stamp: d.stamp })
      return
    }
    case 'writer/add': {
      // A device's claim: this key writes decisions for my identity. Any
      // writer may record it; it counts for a member who may decide or
      // moderate (in the space or one of its sub-spaces), from a device not
      // removed.
      if (scope) return
      const info = Identity.verify(d.proof, writerSignable(d.key, space))
      if (!info || b4a.equals(info.device, info.identity)) return
      const id = hex(info.identity)
      if (!(await writesAnywhere(view, id, custom))) return
      if (await addKey(view, host, id, hex(d.key), hex(info.device))) await settle(view, host, id, custom)
      return
    }
    case 'settings/set': {
      if (!can(authorRole, 'decide', custom)) return
      const policy = POLICIES.includes(d.policy) ? d.policy : null
      const rules = Array.isArray(d.rules) ? [...new Set(d.rules.filter((r) => typeof r === 'string'))].sort() : null
      // The write limit of an open space; records 0 lifts it
      const limit = d.writeLimit ? (d.writeLimit.records === 0 ? false : validLimit(d.writeLimit) ? { records: d.writeLimit.records, periodMs: d.writeLimit.periodMs } : null) : null
      const history = HISTORY.includes(d.history) ? d.history : null
      // the helpers, by the owner only for now (loosen here), of a
      // top space (sub-spaces use their top space's)
      const helpers = Array.isArray(d.helpers) && authorRole === 'owner' && !scope ? validHelpers(d.helpers) : null
      // public, one-way (false never counts: nothing orders a log
      // header against this log, so the door can't be closed again); never a
      // private scope's: whoever joins would be granted its key
      const meta = await view.get(K('meta'))
      const info = scope ? await view.get(`subspace:${scope}`) : meta
      const pub = d.public === true && !(info && info.value.private)
      // disappearing messages: ms, 0 off; a private scope's only
      const disappearing = Number.isSafeInteger(d.disappearing) && /** @type {number} */ (d.disappearing) >= 0 && info && info.value.private ? /** @type {number} */ (d.disappearing) : null
      if (!policy && !rules && limit === null && !history && !helpers && !pub && disappearing === null) return
      const next = { ...(meta ? meta.value : {}), ...(policy ? { policy } : {}), ...(rules ? { rules } : {}), ...(history ? { history } : {}), ...(helpers ? { helpers } : {}), ...(pub ? { public: true } : {}) }
      if (limit) next.writeLimit = limit
      else if (limit === false) delete next.writeLimit
      if (disappearing) next.disappearing = disappearing
      else if (disappearing === 0) delete next.disappearing
      await view.put(K('meta'), next)
      return
    }
    case 'types/set': {
      // the space's record types, recorded by a decider's app at
      // open; each version kept (types:<n>, never changed), the next one
      // only adding to the current (types and fields added, indexes added).
      if (scope || !can(authorRole, 'decide', custom)) return
      if (typeof d.types !== 'string' || b4a.byteLength(d.types) > MAX_TYPES) return
      const current = await view.get('types')
      const version = current ? current.value.version : 0
      if (d.version !== version + 1) return
      let next = null
      try {
        next = Types.from(JSON.parse(d.types))
        if (version) next.checkCompatible(JSON.parse(/** @type {ViewNode} */ (await view.get('types:' + version)).value))
      } catch {
        return
      }
      await view.put('types:' + d.version, JSON.stringify(next.describe()))
      await view.put('types', { version: d.version })
      return
    }
    case 'logs/list': {
      // Logs a member who records decisions holds, so others find
      // them on a helper; each is checked by the gate like any other key.
      if (scope || !mayWrite(authorRole, custom)) return
      for (const { space: s, log } of d.logs.slice(0, MAX_LISTED)) {
        const k = `listed:${hex(log)}`
        if (!(await view.get(k))) await view.put(k, { space: hex(s) })
      }
      return
    }
    case 'subspace/create': {
      if (!can(authorRole, 'decide', custom)) return
      const key = hex(d.key)
      if (b4a.equals(d.key, space) || await view.get(`subspace:${key}`)) return
      const writeRoles = [...new Set(d.writeRoles.filter((r) => typeof r === 'string' && r))]
      await view.put(`subspace:${key}`, { name: d.name, private: d.private, writeRoles, parent: scope, by: author, stamp: d.stamp })
      const list = await view.get('subspaces')
      await view.put('subspaces', { keys: [...(list ? list.value.keys : []), key] })
      return
    }
    case 'key/rotate': {
      // A private space's next key: epoch = the current one + 1,
      // with the commitment grants must open to; by who may decide or
      // moderate there. Of two rotations at once, the first in the order
      // becomes current; the other's key stays readable (`others`): its
      // author may have sealed records with it before the order settled.
      if (!mayWrite(authorRole, custom)) return
      const meta = scope ? /** @type {ViewNode} */ (await view.get(`subspace:${scope}`)).value : /** @type {ViewNode} */ (await view.get('meta')).value
      if (!meta.private) return
      const node = await view.get(K('epochs'))
      const epochs = node ? node.value : { current: -1, commits: {}, others: {} }
      const commit = hex(d.commit)
      // a secure conversation's epoch: the writer logs it is for (a record
      // sealed in it from any other log doesn't count)
      const logs = Array.isArray(d.logs) && d.logs.length <= MAX_EPOCH_LOGS ? [...new Set(d.logs.map(hex))] : []
      let counts = false
      if (d.epoch === epochs.current + 1) {
        await view.put(K('epochs'), { ...epochs, current: d.epoch, commits: { ...epochs.commits, [d.epoch]: commit } })
        counts = true
      } else if (d.epoch >= 0 && d.epoch <= epochs.current && epochs.commits[d.epoch] !== commit && !(epochs.others || {})[commit]) {
        await view.put(K('epochs'), { ...epochs, others: { ...(epochs.others || {}), [commit]: d.epoch } })
        counts = true
      }
      if (counts && logs.length) await view.put(K(`keylogs:${commit}`), { epoch: d.epoch, logs, stamp: d.stamp })
      return
    }
    case 'space/moved': {
      // The space renewed into another (a new key and disk key, sealed
      // to each current device); by who may decide in the top space. The first
      // in the order counts; this space is read-only from here on.
      if (scope || !can(authorRole, 'decide', custom) || await view.get('moved')) return
      const meta = /** @type {ViewNode} */ (await view.get('meta')).value
      if (!meta.private) return
      await view.put('moved', { by: author, stamp: d.stamp, hash: hex(d.hash), boxes: d.boxes.map((b) => ({ to: hex(b.to), sealed: hex(b.sealed) })) })
      return
    }
    case 'history/trim': {
      // Records before a point go, in every log named, by who may
      // decide in the top space; a log's history never grows back.
      if (scope || !can(authorRole, 'decide', custom)) return
      for (const { log, length } of d.logs) {
        if (length < 1) continue
        const key = `trim:${hex(log)}`
        const node = await view.get(key)
        if (!node || node.value.below < length) await view.put(key, { below: length, stamp: d.stamp })
      }
      return
    }
    case 'scope/rule': {
      // Who writes in a scope (a record id; the space key for the top) and
      // below it. Each version is kept with the lengths the decider held, so
      // a write is judged by the version in force where it was written.
      if (scope || !can(authorRole, 'decide', custom)) return
      const at = hex(d.scope)
      if (!b4a.equals(d.scope, space)) {
        if (d.scope.length <= 32) return
        try { enc.idParts(d.scope) } catch { return }
      }
      if (d.minRole) {
        await load(d.minRole)
        if (!ROLES[d.minRole] && !custom.has(d.minRole)) return
      }
      if (d.members.length > MAX_RULE_MEMBERS) return
      const members = new Map()
      for (const m of d.members) members.set(hex(m.identity), m.write)
      /** @type {Record<string, number>} */
      const cut = {}
      for (const { log, length } of d.cut || []) cut[hex(log)] = length
      const node = await view.get(`rule:${at}`)
      const versions = node ? node.value.versions : []
      await view.put(`rule:${at}`, { versions: [...versions, { minRole: d.minRole || null, members: [...members], cut, stamp: d.stamp }] })
      return
    }
    case 'device/remove': {
      // The identity key's signed removal (the same bytes as the record in an
      // identity log): the device's writer keys stop counting, for good.
      if (scope) return
      const info = Identity.verify(d.proof, removalSignable(space, d.device, d.cut))
      if (!info || !b4a.equals(info.device, info.identity)) return
      const id = hex(info.identity)
      const device = hex(d.device)
      if (await view.get(`gone:${id}:${device}`)) return
      await view.put(`gone:${id}:${device}`, { by: author, stamp: d.stamp })
      const dropped = []
      for (const key of await writersOf(view, id)) {
        const node = await view.get(`writer:${key}`)
        if (node && node.value.device === device) dropped.push(key)
      }
      for (const key of dropped) await forget(view, id, key)
      await settle(view, host, id, custom) // another device of theirs settles, if one did
      for (const key of dropped) await removeFromBase(host, key)
    }
  }
}

// The state of the space this one renews, copied in by its first
// writer (the renewer) right after space/init, in chunks: every view entry
// but the old decision log's writer keys (each device claims its own here) and
// the decision list; members keep no writer key either. The last chunk marks
// the space renewed ({ from, hash }), and no chunk counts after it.
// Only while every decision so far is space/init or a chunk: the renewer
// can't rewrite the state later. Not copied either: where the old space moved
// to, and the logs it listed (the new space lists its own).
const NOT_COPIED = ['writer:', 'writers:', '~', 'moved', 'listed:']
/**
 * @param {Extract<Decision, { type: 'space/renewed' }>} d
 * @param {Uint8Array} writer
 * @param {ApplyView} view
 * @param {Uint8Array} space
 */
async function applyRenewed (d, writer, view, space) {
  if (!b4a.equals(writer, space)) return
  const meta = await view.get('meta')
  const count = await view.get('~count')
  if (!meta || meta.value.renewed || (count ? count.value : 0) !== 1 + (meta.value.renewChunks || 0)) return
  let entries = null
  try { entries = JSON.parse(d.entries) } catch { return }
  if (!Array.isArray(entries)) return
  let next = meta.value
  for (const entry of entries) {
    if (!Array.isArray(entry) || typeof entry[0] !== 'string' || NOT_COPIED.some((p) => entry[0].startsWith(p))) continue
    let [key, value] = entry
    if (value && typeof value === 'object' && /(^|:)member:/.test(key)) value = { role: value.role, by: value.by, stamp: value.stamp }
    if (key === 'meta') next = { ...value }
    else await view.put(key, value)
  }
  next = { ...next, renewChunks: (meta.value.renewChunks || 0) + 1 }
  delete next.renewed // a renewed space renewed again: its own mark only
  if (d.last) {
    next.renewed = { from: hex(d.from), hash: hex(d.hash) }
    delete next.renewChunks
  }
  await view.put('meta', next)
}

/** @param {string | null} role @param {CustomRoles} custom */
const mayWrite = (role, custom) => can(role, 'decide', custom) || can(role, 'moderate', custom)

// Removed from `scope` (null: the top space): their own entries in every
// sub-space below it go too (a parent's removal applies below).
/**
 * @param {ApplyView} view
 * @param {string | null} scope
 * @param {string} id
 */
async function dropBelow (view, scope, id) {
  const subs = await subspacesOf(view)
  for (const s of subs) {
    if (!below(subs, s.key, scope)) continue
    if (await view.get(`sub:${s.key}:member:${id}`)) await view.del(`sub:${s.key}:member:${id}`)
  }
}

/**
 * @param {ViewReader} view
 * @param {string} id
 * @param {CustomRoles} custom
 * @returns {Promise<boolean>}
 */
async function writesAnywhere (view, id, custom) {
  const roles = [await roleIn(view, [], id)]
  for (const s of await subspacesOf(view)) {
    const chain = await chainOf(view, s.key)
    if (chain) roles.push(await roleIn(view, chain, id))
  }
  for (const role of roles) {
    if (!role) continue
    if (!ROLES[role] && !custom.has(role)) {
      const node = await view.get(`role:${role}`)
      if (node) custom.set(role, node.value.permissions)
    }
    if (mayWrite(role, custom)) return true
  }
  return false
}

/**
 * @param {ViewReader} view
 * @param {string[]} chain
 * @param {string} id
 * @returns {Promise<string | null>}
 */
async function roleIn (view, chain, id) {
  const m = await memberIn(view, chain, id)
  return m ? m.role : null
}

/**
 * @param {ViewReader} view
 * @param {string} id
 * @returns {Promise<string[]>}
 */
async function writersOf (view, id) {
  const node = await view.get(`writers:${id}`)
  return node ? node.value.keys : []
}

/**
 * @param {ApplyView} view
 * @param {Host | null} host
 * @param {string} id
 * @param {string} key
 * @param {string | null} device
 */
async function addKey (view, host, id, key, device) {
  if (await view.get(`writer:${key}`)) return false
  if (device && await view.get(`gone:${id}:${device}`)) return false
  await view.put(`writer:${key}`, { identity: id, device, indexer: false })
  await view.put(`writers:${id}`, { keys: [...(await writersOf(view, id)), key] })
  if (host) await host.addWriter(b4a.from(key, 'hex'), { indexer: false })
  return true
}

/**
 * @param {ApplyView} view
 * @param {string} id
 * @param {string} key
 */
async function forget (view, id, key) {
  await view.del(`writer:${key}`)
  const keys = (await writersOf(view, id)).filter((k) => k !== key)
  if (keys.length) await view.put(`writers:${id}`, { keys })
  else await view.del(`writers:${id}`)
}

// Autobase never removes its last settler: that key stays one for it, but
// nothing it writes counts here any more (it has no `writer:` entry).
/**
 * @param {Host | null} host
 * @param {string} key
 */
async function removeFromBase (host, key) {
  const bytes = b4a.from(key, 'hex')
  if (host && host.removeable(bytes)) await host.removeWriter(bytes)
}

// After any change to a member's roles or keys: unable to decide or moderate
// anywhere (the space or its sub-spaces), their keys go; with `decide` in the
// top space, exactly one of their keys (the first) settles the order;
// otherwise none does.
/**
 * @param {ApplyView} view
 * @param {Host | null} host
 * @param {string} id
 * @param {CustomRoles} custom
 */
async function settle (view, host, id, custom) {
  const keys = await writersOf(view, id)
  if (!(await writesAnywhere(view, id, custom))) {
    for (const key of keys) {
      await forget(view, id, key)
      await removeFromBase(host, key)
    }
    return
  }
  const role = await roleIn(view, [], id)
  const nodes = []
  for (const key of keys) nodes.push([key, /** @type {ViewNode} */ (await view.get(`writer:${key}`)).value])
  const settler = nodes.find(([, w]) => w.indexer)
  if (can(role, 'decide', custom)) {
    if (settler || !nodes.length) return
    const [key, w] = nodes[0]
    await view.put(`writer:${key}`, { ...w, indexer: true })
    if (host) await host.addWriter(b4a.from(key, 'hex'), { indexer: true })
  } else if (settler) {
    const [key, w] = settler
    await view.put(`writer:${key}`, { ...w, indexer: false })
    if (host && host.removeable(b4a.from(key, 'hex'))) await host.addWriter(b4a.from(key, 'hex'), { indexer: false })
  }
}

// A ban with `drop: 'all'`: nothing they wrote counts, in
// `scope` (null: the top space) and every sub-space below. Every log the
// decision names, and every log a cut of theirs names there already, counts
// up to 0, overriding earlier cuts (unlike recordCut); their permission cuts
// likewise. Logs nobody named count nothing for a banned person anyway.
/**
 * @param {ApplyView} view
 * @param {string | null} scope
 * @param {string} id
 * @param {CutEntry[]} entries
 * @param {number} stamp
 */
async function dropAll (view, scope, id, entries, stamp) {
  const subs = await subspacesOf(view)
  const scopes = [scope, ...subs.filter((s) => below(subs, s.key, scope)).map((s) => s.key)]
  const named = (entries || []).map(({ log }) => hex(log))
  for (const s of scopes) {
    const key = `${P(s)}cut:${id}`
    const node = await view.get(key)
    /** @type {Record<string, number>} */
    const logs = {}
    for (const log of [...named, ...Object.keys(node ? node.value.logs : {})]) logs[log] = 0
    if (s === scope || node) await view.put(key, { logs, stamp })
    const edits = await view.get(`${P(s)}editcut:${id}`)
    if (!edits) continue
    /** @type {Record<string, Record<string, number>>} */
    const perms = {}
    for (const [p, l] of Object.entries(edits.value.perms)) perms[p] = Object.fromEntries(Object.keys(l).map((log) => [log, 0]))
    await view.put(`${P(s)}editcut:${id}`, { perms })
  }
  await view.del(`${P(scope)}admit:${id}`)
}

// Someone just lost the right to write: their logs count up to the lengths
// the decider held. A log cut earlier keeps its first cut.
// `key`: cut:<id>, or a sub-space's own.
/**
 * @param {ApplyView} view
 * @param {string} key
 * @param {CutEntry[]} entries
 * @param {number} stamp
 */
async function recordCut (view, key, entries, stamp) {
  const node = await view.get(key)
  /** @type {Record<string, number>} */
  const logs = {}
  for (const { log, length } of entries || []) logs[hex(log)] = length
  if (node) Object.assign(logs, node.value.logs)
  await view.put(key, { logs, stamp })
  const at = key.lastIndexOf('cut:')
  await view.del(key.slice(0, at) + 'admit:' + key.slice(at + 4)) // let back in later: a new code
}

// Someone with a cut is let back in (they may post again): the decision's
// code, which every log they make from now on carries in its header. A log
// prepared during a ban, which no cut names, counts for nothing, as its
// maker couldn't know the code. Kept until their next cut.
/**
 * @param {ApplyView} view
 * @param {Scoper} K
 * @param {string} id
 * @param {string} role
 * @param {CustomRoles} custom
 * @param {string | null} code
 */
async function admit (view, K, id, role, custom, code) {
  if (!code || !can(role, 'post', custom) || !(await view.get(K(`cut:${id}`))) || await view.get(K(`admit:${id}`))) return
  await view.put(K(`admit:${id}`), { code })
}

// The permissions a role change, a removal or a ban takes away, but `post`
// (its own cut): an app's (e.g. 'edit-pages') and hypergraph's
// own too (a type only owners and admins put: `put: { permission: 'decide' }`).
/**
 * @param {string | null} before
 * @param {string | null} after
 * @param {CustomRoles} custom
 * @returns {string[]}
 */
function lostPermissions (before, after, custom) {
  const now = permissionsOf(after, custom) || []
  return (permissionsOf(before, custom) || []).filter((p) => p !== 'post' && !now.includes(p))
}

// Someone lost app permissions: their records relying on them (edits of a
// shared type, relations and tags on it) count up to the lengths the decider
// held. A log's first cut per permission stays.
/**
 * @param {ApplyView} view
 * @param {string} key
 * @param {string[]} lost
 * @param {CutEntry[]} entries
 */
async function recordEditCuts (view, key, lost, entries) {
  if (!lost.length) return
  const node = await view.get(key)
  const perms = node ? { ...node.value.perms } : {}
  for (const p of lost) {
    /** @type {Record<string, number>} */
    const logs = {}
    for (const { log, length } of entries || []) logs[hex(log)] = length
    perms[p] = { ...logs, ...(perms[p] || {}) }
  }
  await view.put(key, { perms })
}

module.exports = { POLICIES, DECISION_KEY, applyNodes, initProof, writerSignable, removalSignable }
