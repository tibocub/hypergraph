// Write rules on a tree: the scope/rule decision (who may set one, how
// versions are kept) and the verdict of lib/scoped.js over a parent chain,
// without a network: a map stands for the records.

const test = require('brittle')
const b4a = require('b4a')
const c = require('compact-encoding')
const crypto = require('hypercore-crypto')
const { applyNodes, initProof } = require('../../../lib/decisions/apply.js')
const { State } = require('../../../lib/decisions/state.js')
const { Identity } = require('../../../lib/identity.js')
const { mayWriteIn, mayChangeIn, MAX_DEPTH } = require('../../../lib/scoped.js')
const enc = require('../../../lib/encodings.js')

const hex = (b) => b4a.toString(b, 'hex')

function memoryView () {
  const map = new Map()
  return {
    map,
    async get (key) { return map.has(key) ? { key, value: map.get(key) } : null },
    async put (key, value) { map.set(key, value) },
    async del (key) { map.delete(key) }
  }
}

// A space with a tree of folders: `folder(name, parent)` makes one and
// remembers its parent for the verdicts.
async function space () {
  const owner = await Identity.create({ device: crypto.keyPair() })
  const key = crypto.randomBytes(32)
  const view = memoryView()
  const host = { addWriter: async () => {} }
  let stamp = 1
  const apply = async (writer, d) => {
    await applyNodes([{ from: { key: writer }, value: c.encode(enc.decision, { stamp: stamp++, ...d }) }], view, host, { space: key })
    return State.from(view.map)
  }
  await apply(key, { type: 'space/init', name: 'F', parent: null, private: false, policy: 'auto', version: 1, proof: initProof(owner, key, key) })
  const member = async (role = 'member') => {
    const identity = crypto.randomBytes(32)
    const writer = crypto.randomBytes(32)
    await view.put(`member:${hex(identity)}`, { role, by: '', stamp: 0, writer: hex(writer) })
    if (role !== 'member') await view.put(`writer:${hex(writer)}`, { identity: hex(identity) })
    return { identity, writer }
  }
  /** @type {Map<string, string | null>} */
  const parents = new Map()
  const folder = (parent = null) => {
    const id = enc.idBytes({ log: crypto.randomBytes(32), seq: 1 })
    parents.set(hex(id), parent ? hex(parent) : null)
    return id
  }
  const rule = (scope, r = {}, cut = []) => apply(key, { type: 'scope/rule', scope, members: [], cut, minRole: null, ...r })
  const ctx = () => ({ state: State.from(view.map), spaceHex: hex(key), parentOf: async (id) => parents.get(id) })
  const may = (who, at, ctxOverride) => mayWriteIn(ctxOverride || ctx(), { author: who.identity || who.publicKey, id: null }, at ? hex(at) : null)
  return { owner, key, view, apply, member, folder, rule, parents, ctx, may, state: () => State.from(view.map) }
}

test('no rule: the space\'s roles decide, as before', async (t) => {
  const s = await space()
  const m = await s.member()
  const g = await s.member('guest')
  const f = s.folder()
  t.is(await s.may(m, f), true)
  t.is(await s.may(g, f), true, 'a guest posts too')
  t.is(await s.may({ identity: crypto.randomBytes(32) }, f), false, 'a stranger does not')
})

test('minRole: built-in and custom roles, by rank', async (t) => {
  const s = await space()
  const admin = await s.member('admin')
  const mod = await s.member('moderator')
  const m = await s.member()
  const g = await s.member('guest')
  await s.apply(s.key, { type: 'role/define', name: 'editor', permissions: ['post'] })
  const e = await s.member('editor')
  const f = s.folder()
  await s.rule(f, { minRole: 'moderator' })
  t.is(await s.may(admin, f), true)
  t.is(await s.may(mod, f), true)
  t.is(await s.may(m, f), false)
  t.is(await s.may(g, f), false)
  t.is(await s.may(e, f), false, 'a custom role ranks as a member')
  await s.rule(f, { minRole: 'editor' })
  t.is(await s.may(e, f), true, 'a custom role as the minimum: members and custom roles pass')
  t.is(await s.may(m, f), true)
  t.is(await s.may(g, f), false)
  await s.rule(f, { minRole: 'nope' })
  t.is(await s.may(m, f), true, 'an unknown role is not a rule: the earlier one stays')
})

test('a member override beats minRole, both ways', async (t) => {
  const s = await space()
  const m = await s.member()
  const other = await s.member()
  const mod = await s.member('moderator')
  const f = s.folder()
  await s.rule(f, { minRole: 'admin', members: [{ identity: m.identity, write: true }] })
  t.is(await s.may(m, f), true, 'allowed though below minRole')
  t.is(await s.may(other, f), false, 'others stay below it')
  await s.rule(f, { minRole: 'member', members: [{ identity: mod.identity, write: false }] })
  t.is(await s.may(mod, f), false, 'refused though above minRole')
  t.is(await s.may(m, f), true)
})

test('owner and admins write everywhere, whatever a rule says', async (t) => {
  const s = await space()
  const admin = await s.member('admin')
  const f = s.folder()
  await s.rule(f, { minRole: 'owner', members: [{ identity: admin.identity, write: false }, { identity: s.owner.publicKey, write: false }] })
  t.is(await s.may(admin, f), true)
  t.is(await s.may(s.owner, f), true)
})

test('an override never gives what the space\'s roles do not', async (t) => {
  const s = await space()
  const stranger = crypto.randomBytes(32)
  const f = s.folder()
  await s.rule(f, { members: [{ identity: stranger, write: true }] })
  t.is(await s.may({ identity: stranger }, f), false, 'not a member')
  const banned = await s.member()
  await s.apply(s.key, { type: 'moderate', action: 'ban', target: banned.identity, reason: '', cut: [] })
  await s.rule(f, { members: [{ identity: banned.identity, write: true }] })
  t.is(await s.may(banned, f), false, 'banned')
})

test('the nearest rule wins; inherited three levels down; the top rule is the space\'s', async (t) => {
  const s = await space()
  const m = await s.member()
  const mod = await s.member('moderator')
  const a = s.folder()
  const b = s.folder(a)
  const c1 = s.folder(b)
  const d = s.folder(c1)
  await s.rule(a, { minRole: 'moderator' })
  t.is(await s.may(m, d), false, 'a rule three levels up applies')
  t.is(await s.may(mod, d), true)
  await s.rule(c1, { minRole: 'member' })
  t.is(await s.may(m, d), true, 'a nearer rule wins, even a looser one')
  t.is(await s.may(m, b), false, 'above it, the farther rule')
  await s.rule(c1, {})
  t.is(await s.may(m, d), false, 'an empty rule removes it')
  await s.rule(s.key, { minRole: 'admin' })
  const top = s.folder()
  t.is(await s.may(m, top), false, 'the space\'s own rule covers what has no folder rule')
  t.is(await s.may(m, null), false)
  t.is(await s.may(m, d), false, 'but a folder\'s rule still wins over it (a looser one)')
  await s.rule(top, { minRole: 'guest' })
  t.is(await s.may(m, top), true)
})

test('a rule with only overrides falls through for everyone else', async (t) => {
  const s = await space()
  const m = await s.member()
  const x = await s.member()
  const a = s.folder()
  const b = s.folder(a)
  await s.rule(a, { minRole: 'admin' })
  await s.rule(b, { members: [{ identity: x.identity, write: true }] })
  t.is(await s.may(x, b), true)
  t.is(await s.may(m, b), false, 'the rule above decides for them')
})

test('only who decides sets a rule; versions are kept with their cut', async (t) => {
  const s = await space()
  const m = await s.member()
  const mod = await s.member('moderator')
  const admin = await s.member('admin')
  const f = s.folder()
  await s.apply(m.writer, { type: 'scope/rule', scope: f, members: [], cut: [], minRole: 'admin' })
  await s.apply(mod.writer, { type: 'scope/rule', scope: f, members: [], cut: [], minRole: 'admin' })
  t.absent(s.state().scopeRules.get(hex(f)), 'a member or a moderator sets none')
  await s.apply(admin.writer, { type: 'scope/rule', scope: f, members: [], cut: [], minRole: 'admin' })
  t.is(s.state().scopeRules.get(hex(f)).length, 1)
  await s.apply(s.key, { type: 'scope/rule', scope: crypto.randomBytes(32), members: [], cut: [], minRole: 'admin' })
  await s.apply(s.key, { type: 'scope/rule', scope: b4a.alloc(3), members: [], cut: [], minRole: 'admin' })
  t.is(s.state().scopeRules.size, 1, 'a scope that is neither the space nor a record id is ignored')
  t.alike(s.state().ruleAt(hex(f), null), { minRole: 'admin', members: new Map() })
})

test('a rule changed after a write: the old write stands, a new one is judged by the new rule', async (t) => {
  const s = await space()
  const m = await s.member()
  const f = s.folder()
  const log = crypto.randomBytes(32)
  const at = (seq) => enc.idBytes({ log, seq })
  const writer = (seq) => ({ author: m.identity, id: at(seq) })
  // the decider held 5 blocks of this log when it closed the folder
  await s.rule(f, { minRole: 'admin' }, [{ log, length: 5 }])
  const ctx = s.ctx()
  t.is(await mayWriteIn(ctx, writer(3), hex(f)), true, 'a write before the cut stands')
  t.is(await mayWriteIn(ctx, writer(5), hex(f)), false, 'the first after it is judged by the rule')
  t.is(await mayWriteIn(ctx, writer(9), hex(f)), false)
  t.is(await mayWriteIn(ctx, { author: m.identity, id: enc.idBytes({ log: crypto.randomBytes(32), seq: 1 }) }, hex(f)), false, 'a log the decider did not hold is after it')
  await s.rule(f, { minRole: 'member' }, [{ log, length: 8 }])
  const later = s.ctx()
  t.is(await mayWriteIn(later, writer(6), hex(f)), false, 'between the two cuts: the first rule')
  t.is(await mayWriteIn(later, writer(2), hex(f)), true, 'before both: no rule')
  t.is(await mayWriteIn(later, writer(8), hex(f)), true, 'after both: the second')
})

test('an unknown ancestor waits, then resolves; never accepted for the missing chain', async (t) => {
  const s = await space()
  const m = await s.member()
  const z = s.folder()
  const a = s.folder(z)
  const b = s.folder(a)
  await s.rule(z, { minRole: 'admin' })
  s.parents.delete(hex(a)) // a is not held yet: the rule on z may or may not apply to b
  t.is(await mayWriteIn(s.ctx(), { author: m.identity, id: null }, hex(b)), 'wait')
  s.parents.set(hex(a), hex(z))
  t.is(await mayWriteIn(s.ctx(), { author: m.identity, id: null }, hex(b)), false, 'the rule above applies once a arrives')
  s.parents.delete(hex(a))
  const admin = await s.member('admin')
  t.is(await mayWriteIn(s.ctx(), { author: admin.identity, id: null }, hex(b)), true, 'an admin needs no chain')
  await s.rule(a, { minRole: 'member' })
  t.is(await mayWriteIn(s.ctx(), { author: m.identity, id: null }, hex(b)), true, 'a rule met before the gap decides without it')
})

test('a cycle, or a chain deeper than the limit, has no rule above the break', async (t) => {
  const s = await space()
  const m = await s.member()
  const x = enc.idBytes({ log: crypto.randomBytes(32), seq: 1 })
  const y = enc.idBytes({ log: crypto.randomBytes(32), seq: 1 })
  s.parents.set(hex(x), hex(y))
  s.parents.set(hex(y), hex(x))
  t.is(await s.may(m, x), true, 'a loop: the space\'s roles decide')
  await s.rule(x, { minRole: 'admin' })
  t.is(await s.may(m, y), false, 'a rule met before the loop closes still counts')
  let top = s.folder()
  await s.rule(top, { minRole: 'admin' })
  for (let i = 0; i < MAX_DEPTH + 5; i++) top = s.folder(top)
  t.is(await s.may(m, top), true, 'too deep to reach the rule at the top of the chain')
  let near = s.folder()
  await s.rule(near, { minRole: 'admin' })
  for (let i = 0; i < MAX_DEPTH - 2; i++) near = s.folder(near)
  t.is(await s.may(m, near), false, 'within the limit, found')
})

test('a move needs write at the source and at the destination', async (t) => {
  const s = await space()
  const m = await s.member()
  const open = s.folder()
  const closed = s.folder()
  await s.rule(closed, { minRole: 'admin' })
  const file = s.folder(open)
  const row = { id: file }
  const who = { author: m.identity, id: null }
  const ctx = s.ctx()
  t.is(await mayChangeIn(ctx, who, row, enc.EDIT, hex(open), undefined), true, 'an edit in place')
  t.is(await mayChangeIn(ctx, who, row, enc.EDIT, hex(open), hex(closed)), false, 'into a closed folder')
  const inside = s.folder(closed)
  t.is(await mayChangeIn(s.ctx(), who, { id: inside }, enc.EDIT, hex(closed), hex(open)), false, 'out of a closed folder')
  t.is(await mayChangeIn(s.ctx(), who, { id: inside }, enc.DELETE, hex(closed), undefined), false, 'a delete needs write at the source')
  t.is(await mayChangeIn(s.ctx(), who, { id: file }, enc.EDIT, hex(open), null), true, 'to the top (no rule there)')
  t.is(await mayChangeIn(s.ctx(), who, { id: file }, enc.EDIT, undefined, null), 'wait', 'its own content is not held: wait')
  const bin = s.folder()
  await s.rule(bin, { minRole: 'admin' })
  t.is(await mayChangeIn(s.ctx(), who, { id: file }, enc.EDIT, hex(open), hex(bin)), false, 'to a closed bin')
  const open2 = s.folder()
  t.is(await mayChangeIn(s.ctx(), who, { id: file }, enc.EDIT, hex(open), hex(open2)), true)
})

test('a type is declared scoped by a link field; changing it later is incompatible', (t) => {
  const { Types } = require('../../../lib/types.js')
  const decl = { fields: { name: 'string', parent: 'link' }, scoped: { parent: 'parent' } }
  const types = new Types({ folder: decl })
  t.alike(types.get('folder').scoped, 'parent')
  t.alike(Types.from(types.describe()).describe(), types.describe(), 'it survives describe()')
  t.exception(() => new Types({ folder: { fields: { n: 'int' }, scoped: { parent: 'n' } } }), /scoped/, 'a link or string field')
  t.exception(() => new Types({ folder: { fields: { name: 'string' }, scoped: { parent: 'nope' } } }), /scoped/)
  t.exception(() => new Types({ folder: { fields: { name: 'string', parent: 'link' } } }).checkCompatible(types.describe()), /scoped changed/)
  t.exception(() => types.checkCompatible(new Types({ folder: { fields: { name: 'string', parent: 'link' } } }).describe()), /scoped changed/)
})

test('a string parent: a record id, the space key or empty is the top, anything else (a bin) ends the chain', async (t) => {
  const { parentOfValue } = require('../../../lib/scoped.js')
  const z32 = require('z32')
  const s = await space()
  const f = s.folder()
  const spaceHex = hex(s.key)
  t.is(parentOfValue(enc.idToString(f), spaceHex), hex(f), 'a record id')
  t.is(parentOfValue(null, spaceHex), null)
  t.is(parentOfValue('', spaceHex), null)
  t.is(parentOfValue(z32.encode(s.key), spaceHex), null, 'the space key, z32')
  t.is(parentOfValue(spaceHex, spaceHex), null, 'and hex')
  t.is(parentOfValue('bin', spaceHex), 'break')
  t.is(parentOfValue(z32.encode(crypto.randomBytes(32)), spaceHex), 'break', 'another key')
  t.is(parentOfValue(z32.encode(b4a.from('abc')), spaceHex), 'break')

  const m = await s.member()
  await s.rule(s.key, { minRole: 'admin' })
  const file = s.folder()
  const open = s.folder()
  await s.rule(open, { minRole: 'member' })
  const who = { author: m.identity, id: null }
  const row = { id: file }
  t.is(await mayChangeIn(s.ctx(), who, row, enc.EDIT, 'break', undefined), true, 'a file in the bin: no rule above it, the roles decide')
  t.is(await mayChangeIn(s.ctx(), who, row, enc.EDIT, hex(open), 'break'), true, 'into the bin: write at the source only')
  t.is(await mayChangeIn(s.ctx(), who, row, enc.EDIT, 'break', hex(open)), true, 'out of the bin: write at the destination')
  const closed = s.folder()
  await s.rule(closed, { minRole: 'admin' })
  t.is(await mayChangeIn(s.ctx(), who, row, enc.EDIT, 'break', hex(closed)), false, 'out of the bin into a closed folder')
  t.is(await mayChangeIn({ ...s.ctx() }, who, { id: s.folder(closed) }, enc.EDIT, hex(closed), 'break'), false, 'out of a closed folder into the bin')
  await s.rule(file, { minRole: 'admin' })
  t.is(await mayChangeIn(s.ctx(), who, row, enc.EDIT, 'break', undefined), false, 'its own rule still counts in the bin')
  t.is(await mayWriteIn(s.ctx(), who, 'break'), true, 'writing into the bin')
})

test('a type may name a string field as its parent', (t) => {
  const { Types } = require('../../../lib/types.js')
  const types = new Types({ file: { fields: { name: 'string', parent: 'string' }, scoped: { parent: 'parent' } } })
  t.is(types.get('file').scoped, 'parent')
  t.exception(() => new Types({ file: { fields: { name: 'string', n: 'int' }, scoped: { parent: 'n' } } }), /scoped/)
})
