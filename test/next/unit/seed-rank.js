// The app's seed rank (hg.setSeedRank): one order for the announce slots and
// the seeded set. Against a fake swarm and fake spaces: pinned, own, ranked
// (lowest first), the rest; null out of the slots unless in use; a sub-space
// rides with its top space; re-ranking moves slots without a new join.

const test = require('brittle')
const b4a = require('b4a')
const { Network } = require('../../../lib/network.js')
const { compare, tier, DECLINED } = require('../../../lib/seed-rank.js')

let n = 0
function fakeSpace ({ own = false, pinned = false, used = 0, top = null } = {}) {
  const key = b4a.alloc(32)
  key.writeUInt32BE(++n)
  return {
    hex: b4a.toString(key, 'hex'),
    key: 'k' + n,
    rootKey: top ? b4a.from(top.hex, 'hex') : null,
    discoveryKey: key,
    opened: true,
    closed: false,
    _own: own,
    _pinned: pinned,
    _used: used,
    _inUse: false,
    directory: { attach () {}, peers: 0 }
  }
}

function world (maxAnnounced) {
  const swarm = {
    joins: [],
    refreshes: [],
    sessions: new Map(),
    keyPair: { publicKey: b4a.alloc(32, 1) },
    on () {},
    join (topic, opts) {
      const hex = b4a.toString(topic, 'hex')
      const session = {
        flushed: async () => {},
        refresh: async (o) => { swarm.refreshes.push({ hex, ...o }) },
        destroy: async () => {}
      }
      swarm.joins.push({ hex, server: opts.server })
      swarm.sessions.set(hex, session)
      return session
    },
    async destroy () {}
  }
  const hg = { _spaces: new Map(), _seedRanks: new Map(), emit () {}, store: { replicate () {} } }
  const net = new Network(hg, { swarm, maxAnnounced, graceMs: 50 })
  const add = (s) => { hg._spaces.set(s.hex, s); return s }
  return { net, swarm, hg, add }
}

const tick = () => new Promise((resolve) => setImmediate(resolve))
const settle = async () => { for (let i = 0; i < 6; i++) await tick() }

test('order: pinned, own, ranked lowest first, then the rest by use', (t) => {
  const { hg, add } = world(4)
  const rest = add(fakeSpace({ used: 9 }))
  const low = add(fakeSpace({ used: 1 }))
  const high = add(fakeSpace({ used: 1 }))
  const own = add(fakeSpace({ own: true }))
  const pinned = add(fakeSpace({ pinned: true }))
  hg._seedRanks.set(low.key, 1)
  hg._seedRanks.set(high.key, 5)
  const sorted = [rest, high, own, low, pinned].sort((a, b) => compare(hg, a, b))
  t.alike(sorted.map((s) => s.hex), [pinned, own, low, high, rest].map((s) => s.hex))
})

test('ties inside a rank: the most recently used first; a space never ranked is unchanged', (t) => {
  const { hg, add } = world(4)
  const old = add(fakeSpace({ used: 1 }))
  const recent = add(fakeSpace({ used: 5 }))
  hg._seedRanks.set(old.key, 2)
  hg._seedRanks.set(recent.key, 2)
  t.ok(compare(hg, recent, old) < 0)
  const x = add(fakeSpace({ used: 3 }))
  const y = add(fakeSpace({ used: 7 }))
  t.ok(compare(hg, y, x) < 0, 'without ranks: by use, as before')
  t.is(tier(hg, x), tier(world(1).hg, x), 'no ranks at all: the same tier')
})

test('null: out of the slots unless pinned, own or in use', (t) => {
  const { hg, add } = world(4)
  const declined = add(fakeSpace())
  const pinned = add(fakeSpace({ pinned: true }))
  const own = add(fakeSpace({ own: true }))
  const open = add(fakeSpace())
  for (const s of [declined, pinned, own, open]) hg._seedRanks.set(s.key, null)
  open._inUse = true
  t.is(tier(hg, declined), DECLINED)
  t.not(tier(hg, pinned), DECLINED)
  t.not(tier(hg, own), DECLINED)
  t.not(tier(hg, open), DECLINED, 'in use')
})

test('a sub-space rides with its top space', (t) => {
  const { hg, add } = world(4)
  const top = add(fakeSpace())
  const sub = add(fakeSpace({ top }))
  const other = add(fakeSpace({ used: 100 }))
  hg._seedRanks.set(top.key, 1)
  t.is(tier(hg, sub), tier(hg, top))
  t.ok(compare(hg, sub, other) < 0, 'ahead of an unranked space')
  hg._seedRanks.set(top.key, null)
  t.is(tier(hg, sub), DECLINED)
})

test('the announced set follows the ranks, and a rank change moves it', async (t) => {
  const { net, swarm, hg, add } = world(2)
  await net.connect()
  const spaces = []
  for (let i = 0; i < 5; i++) spaces.push(add(fakeSpace({ used: i })))
  spaces.forEach((s, i) => hg._seedRanks.set(s.key, 10 - i)) // the last is first
  for (const s of spaces) net.join(s)
  await settle()
  await settle()
  t.alike([...net.announced].sort(), [spaces[3].hex, spaces[4].hex].sort(), 'the two lowest ranks')

  swarm.refreshes.length = 0
  net.rerank()
  t.is(swarm.refreshes.length, 0, 'nothing changed: no request')

  hg._seedRanks.set(spaces[0].key, 0)
  net.rerank()
  await tick()
  t.ok(net.announced.has(spaces[0].hex), 'now announced')
  t.is(net.announced.size, 2)
  t.ok(swarm.refreshes.some((r) => r.hex === spaces[0].hex && r.server === true))
  t.ok(swarm.refreshes.some((r) => r.server === false), 'the one moved out only looks')

  const gone = [...net.announced].find((h) => h !== spaces[0].hex)
  const goneSpace = hg._spaces.get(gone)
  hg._seedRanks.set(goneSpace.key, null)
  net.rerank()
  t.absent(net.announced.has(gone), 'null: not announced')
  t.is(net.announced.size, 2, 'its slot goes to the next ranked')
  await net.close()
})

test('a space with null is not announced even with room, unless in use', async (t) => {
  const { net, swarm, hg, add } = world(5)
  await net.connect()
  const a = add(fakeSpace())
  const b = add(fakeSpace())
  hg._seedRanks.set(a.key, null)
  net.join(a)
  net.join(b)
  await settle()
  await settle()
  t.alike(swarm.joins.map((j) => [j.hex, j.server]), [[a.hex, false], [b.hex, true]], 'a only looks')
  a._inUse = true
  net.rerank()
  t.ok(net.announced.has(a.hex), 'in use: it takes a slot')
  await net.close()
})

test('hg.setSeedRank: the seeded set follows it; null leaves it; validation', async (t) => {
  const { open } = require('../helpers.js')
  const hg = await open(t, { label: 'rank', maxAnnounced: 2 })
  const spaces = []
  for (let i = 0; i < 4; i++) {
    const s = await hg.createSpace({ name: 's' + i })
    s._own = false // as a space joined from someone else
    spaces.push(s)
  }
  const seeded = () => spaces.filter((s) => s._seeded).map((s) => s.name)
  hg.setSeedRank(spaces[0].key, 5)
  hg.setSeedRank(spaces[1].key, 1)
  t.alike(seeded().sort(), ['s0', 's1'], 'the ranked two')
  hg.setSeedRank(spaces[2].key, 0)
  t.alike(seeded().sort(), ['s1', 's2'], 're-ranked on change')
  hg.setSeedRank(spaces[2].key, null)
  t.ok(!spaces[2]._seeded, 'null: not seeded')
  hg.setSeedRank(spaces[1].key, undefined)
  t.is(seeded().length, 2, 'forgotten: the cap holds')
  t.ok(spaces[1]._seeded || spaces[0]._seeded, 'the other ranked one stays')
  const throws = (fn) => { try { fn() } catch (err) { return err instanceof TypeError } return false }
  t.ok(throws(() => hg.setSeedRank(spaces[0].key, 'x')), 'a rank that is not a number')
  t.ok(throws(() => hg.setSeedRank(null, 1)), 'not a key')
})
