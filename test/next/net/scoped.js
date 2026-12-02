// Per-folder write rules between devices: every member reaches the same
// verdicts, a modified peer's forbidden write is ignored by honest ones, and a
// rule changed later leaves older writes standing.

const test = require('brittle')
const testing = require('../../../lib/testing.js')
const { account } = require('../forum/_setup.js')
const { eventually, codeOf } = require('../helpers.js')

const types = {
  folder: { fields: { name: 'string', parent: 'link' }, links: { parent: ['folder'] }, editable: 'members', scoped: { parent: 'parent' } },
  note: { fields: { text: 'string' }, editable: 'members' }
}

// a (owner), b and c (members), with b and c knowing each other's records
async function trio (t) {
  const a = await account(t, 'a', { types })
  const b = await account(t, 'b', { types })
  const c = await account(t, 'c', { types })
  const sa = await a.createSpace({ name: 'files' })
  const sb = await b.redeemInvite(await sa.createInvite())
  const sc = await c.redeemInvite(await sa.createInvite())
  return { a, b, c, sa, sb, sc, all: [sa, sb, sc] }
}

const names = async (s, type = 'folder') => (await s.query(type).latest(50)).items.map((r) => r.name || r.text).sort()
const shown = (all, check) => eventually(async () => {
  for (const s of all) if (!(await check(s))) return false
  return true
}, 10000)

test('a closed folder: members are refused, the rule inherits, owner and admins write, everyone agrees', async (t) => {
  const { a, b, c, sa, sb, sc, all } = await trio(t)
  const root = await sa.put('folder', { name: 'Policies', parent: null })
  const sub = await sa.put('folder', { name: 'HR', parent: root.id })
  const open = await sa.put('folder', { name: 'Projects', parent: null })
  await sa.setRule(root, { minRole: 'admin' })
  t.ok(await shown(all, async (s) => (await s.getRule(root)) !== null), 'the rule reaches everyone')
  t.alike(await sb.getRule(root), { minRole: 'admin', members: [] })
  t.is((await sb.getEffectiveRule(sub)).scope, root.id, 'the effective rule of a record: the nearest one up its chain')
  t.is(await sb.getEffectiveRule(open), null)

  for (const [s, who] of [[sb, b], [sc, c]]) {
    t.is(await s.canWrite(who.identity.publicKey, root), false, 'cannot write in the closed folder')
    t.is(await s.canWrite(who.identity.publicKey, sub), false, 'nor below it')
    t.is(await s.canWrite(who.identity.publicKey, open), true)
    t.is(await s.canWrite(a.identity.publicKey, sub), true, 'the owner always can')
  }
  t.is(await codeOf(sb.put('folder', { name: 'x', parent: sub.id })), 'NOT_ALLOWED', 'a put below is refused here')
  t.is(await codeOf(sb.edit(sub, { name: 'renamed' })), 'NOT_ALLOWED', 'an edit of a record below too')
  t.is(await codeOf(sb.edit(open, { name: 'Projects 2' })), null, 'but not in an open one')
  t.ok(await shown(all, async (s) => (await names(s)).includes('Projects 2')))

  const mine = await sb.put('folder', { name: 'B', parent: open.id })
  t.ok(await shown(all, async (s) => (await s.get(mine.id)).record))
  t.is(await codeOf(sb.edit(mine, { parent: sub.id })), 'NOT_ALLOWED', 'a move needs write at the destination')
  t.is(await codeOf(sa.edit(mine, { parent: sub.id })), null, 'an admin moves it anywhere')
  t.ok(await shown(all, async (s) => (await s.get(mine.id)).record?.parent === sub.id))
  t.is(await codeOf(sb.edit(mine, { parent: open.id })), 'NOT_ALLOWED', 'out of a closed folder needs write there')
  t.is(await codeOf(sb.del(mine)), 'NOT_ALLOWED', 'and so does a delete')

  await sa.setRule(root, { minRole: 'member', members: [{ identity: c.identity.publicKey, write: false }] })
  t.ok(await shown(all, async (s) => (await s.getRule(root)).members.length === 1))
  t.is(await sb.canWrite(b.identity.publicKey, sub), true, 'the rule replaced')
  t.is(await sc.canWrite(c.identity.publicKey, sub), false, 'an override against one member')
  t.is(await codeOf(sb.edit(mine, { name: 'B in HR' })), null)
  t.is(await codeOf(sc.edit(mine, { name: 'C in HR' })), 'NOT_ALLOWED')

  t.is(await codeOf(sb.setRule(root, {})), 'NOT_ALLOWED', 'a member sets no rule')
  t.is(await codeOf(sa.setRule(root, { minRole: 'nope' })), 'NOT_FOUND')
  await sa.setRule(root, {})
  t.is(await sa.getRule(root), null, 'an empty rule removes it')
})

test('a modified peer\'s forbidden write is ignored by honest members', async (t) => {
  const { sa, sb, sc, all } = await trio(t)
  const closed = await sa.put('folder', { name: 'Closed', parent: null })
  const mine = await sb.put('folder', { name: 'Mine', parent: null })
  await sa.setRule(closed, { minRole: 'admin' })
  t.ok(await shown(all, async (s) => (await s.getRule(closed)) !== null && (await s.get(mine.id)).record))

  const bad = await testing.writeRaw(sb, { kind: 'put', type: 'folder', fields: { name: 'Sneaked', parent: closed.id } })
  await testing.writeRaw(sb, { kind: 'edit', type: 'folder', target: mine.id, fields: { name: 'Mine', parent: closed.id } }) // a move in
  const marker = await sb.put('note', { text: 'after' })
  t.ok(await shown(all, async (s) => (await names(s, 'note')).includes('after')), 'b\'s later record arrived everywhere')
  for (const s of [sa, sc]) {
    t.absent((await s.get(bad)).record, 'the put is not shown')
    t.is((await s.get(mine.id)).record.parent, null, 'the move did not apply')
  }
  t.ok(marker)
  const found = await sc.query('folder').latest(50)
  t.absent(found.items.some((r) => r.name === 'Sneaked'), 'nor in a query')
})

test('a rule changed after a write: the old write stands, the next one is judged by the new rule', async (t) => {
  const { sa, sb, sc, all } = await trio(t)
  const f = await sa.put('folder', { name: 'F', parent: null })
  t.ok(await shown(all, async (s) => (await s.get(f.id)).record))
  const before = await sb.put('folder', { name: 'before', parent: f.id })
  t.ok(await shown(all, async (s) => (await s.get(before.id)).record))
  await sa.setRule(f, { minRole: 'admin' })
  t.ok(await shown(all, async (s) => (await s.getRule(f)) !== null))
  const after = await testing.writeRaw(sb, { kind: 'put', type: 'folder', fields: { name: 'after', parent: f.id } })
  await sb.put('note', { text: 'marker' })
  t.ok(await shown(all, async (s) => (await names(s, 'note')).includes('marker')))
  for (const s of [sa, sc]) {
    t.ok((await s.get(before.id)).record, 'the older write stands')
    t.absent((await s.get(after)).record, 'the newer one does not')
  }
})

test('types not declared scoped are untouched; history reads the versions, newest first', async (t) => {
  const { sa, sb, all } = await trio(t)
  const n = await sb.put('note', { text: 'one' })
  await sa.setRule(null, { minRole: 'admin' })
  t.ok(await shown(all, async (s) => (await s.getRule(null)) !== null))
  t.is(await codeOf(sb.edit(n, { text: 'two' })), null, 'a space-wide rule does not touch a note')
  const f = await sa.put('folder', { name: 'F', parent: null })
  t.is(await codeOf(sb.put('folder', { name: 'G', parent: f.id })), 'NOT_ALLOWED', 'but it does a folder')

  t.ok(await shown(all, async (s) => (await s.get(n.id)).record.text === 'two'))
  await sb.edit(n, { text: 'three' })
  const versions = await sb.recordHistory(n)
  t.alike(versions.map((v) => [v.kind, v.values.text]), [['edit', 'three'], ['edit', 'two'], ['put', 'one']], 'newest first')
  t.ok(versions.every((v) => v.author && v.device && v.counts === true && v.stamp > 0))
  t.ok(versions[0].stamp > versions[1].stamp && versions[1].stamp > versions[2].stamp)
  t.is(await codeOf(sb.recordHistory('nope')), 'NOT_FOUND')
})

test('an admin restores an older version: it is an edit', async (t) => {
  const { sa, sb, all } = await trio(t)
  const f = await sb.put('folder', { name: 'good', parent: null })
  await sb.edit(f, { name: 'bad' })
  t.ok(await shown(all, async (s) => (await s.get(f.id)).record?.name === 'bad'))
  const past = (await sa.recordHistory(f)).find((v) => v.values.name === 'good')
  await sa.edit(f, { name: past.values.name })
  t.ok(await shown(all, async (s) => (await s.get(f.id)).record?.name === 'good'), 'an admin\'s edit of another\'s record counts')
})

test('a space that hides its history has no history to read', async (t) => {
  const a = await account(t, 'a', { types })
  const s = await a.createSpace({ name: 'secret', private: true })
  const n = await s.put('note', { text: 'one' })
  t.is((await s.recordHistory(n)).length, 1, 'visible by default')
  await s.setHistory('hidden')
  t.is(await codeOf(s.recordHistory(n)), 'NOT_ALLOWED')
})

test('a string parent: ids, the bin and the top, between devices', async (t) => {
  const z32 = require('z32')
  const strTypes = { file: { fields: { name: 'string', parent: 'string' }, editable: 'members', scoped: { parent: 'parent' } } }
  const a = await account(t, 'a', { types: strTypes })
  const b = await account(t, 'b', { types: strTypes })
  const sa = await a.createSpace({ name: 'files' })
  const sb = await b.redeemInvite(await sa.createInvite())
  const top = z32.encode(sa.keyBytes || Buffer.from(sa.key, 'hex'))
  const closed = await sa.put('file', { name: 'Closed', parent: top })
  const mine = await sb.put('file', { name: 'mine', parent: top })
  t.ok(await shown([sa, sb], async (s) => (await s.get(mine.id)).record))
  await sa.setRule(closed, { minRole: 'admin' })
  t.ok(await shown([sa, sb], async (s) => (await s.getRule(closed)) !== null))
  t.is(await codeOf(sb.put('file', { name: 'x', parent: closed.id })), 'NOT_ALLOWED', 'a record id as parent')
  t.is(await codeOf(sb.edit(mine, { parent: 'bin' })), null, 'into the bin: write at the source only')
  t.ok(await shown([sa, sb], async (s) => (await s.get(mine.id)).record?.parent === 'bin'))
  t.is(await codeOf(sb.edit(mine, { parent: closed.id })), 'NOT_ALLOWED', 'out of the bin into a closed folder')
  t.is(await codeOf(sb.edit(mine, { parent: top })), null, 'out of the bin to the top')
  t.is(await sb.canWrite(b.identity.publicKey, null), true)
})
