// The app's seed rank over a real DHT: three devices, 40 spaces, 8 announce
// slots on one of them. The topics it announces follow the ranks it set, and
// move when a rank changes. Seen from the DHT by another device.

const test = require('brittle')
const b4a = require('b4a')
const { open, eventually } = require('../helpers.js')

const SPACES = 40
const SLOTS = 8

// Does `from` find `announcer`'s key among the announcers of `space`'s topic?
async function announces (from, announcer, space) {
  const key = announcer._network.swarm.keyPair.publicKey
  for await (const res of from._network.swarm.dht.lookup(space.discoveryKey)) {
    if (res.peers.some((p) => b4a.equals(p.publicKey, key))) return true
  }
  return false
}

test('the announced set follows the app\'s ranks, and moves when a rank changes', { timeout: 600000 }, async (t) => {
  const a = await open(t, { label: 'a', maxAnnounced: 64 })
  const bootstrap = a._network.bootstrap
  const b = await open(t, { label: 'b', bootstrap, maxAnnounced: SLOTS })
  const c = await open(t, { label: 'c', bootstrap, maxAnnounced: 64 })
  await a.connectToSwarm()
  await b.connectToSwarm()
  await c.connectToSwarm()

  const mine = []
  const onB = []
  for (let i = 0; i < SPACES; i++) {
    const s = await a.createSpace({ name: 's' + i })
    mine.push(s)
    onB.push(await b.redeemInvite(await s.createInvite()))
  }
  const topicOf = (i) => b._spaces.get(onB[i].hex)
  // the personal space is own: it holds one slot, so SLOTS - 1 go to the ranked ones
  const RANKED = SLOTS - 1
  const announced = () => [...b._network.announced].map((h) => onB.findIndex((s) => s.hex === h)).filter((i) => i >= 0).sort((x, y) => x - y)

  // The last 8 spaces rank best
  for (let i = 0; i < SPACES; i++) b.setSeedRank(onB[i].key, SPACES - i)
  const best = Array.from({ length: RANKED }, (_, i) => SPACES - RANKED + i)
  t.ok(await eventually(() => announced().join() === best.join(), 30000), 'the lowest ranks are announced')

  const inSet = best[RANKED - 1]
  const outSet = 0
  t.ok(await eventually(() => announces(c, b, topicOf(inSet)), 60000), 'seen on the DHT: a ranked-in space')
  t.absent(await announces(c, b, topicOf(outSet)), 'seen on the DHT: a ranked-out space is not')

  // A rank changes: space 0 now first, the worst of the 8 gives up its slot
  b.setSeedRank(onB[outSet].key, -1)
  const expected = [outSet, ...best.slice(1)].sort((x, y) => x - y)
  t.ok(await eventually(() => announced().join() === expected.join(), 30000), 'the set moves')
  t.ok(await eventually(() => announces(c, b, topicOf(outSet)), 60000), 'seen on the DHT: the moved-in space')

  // null: never announced, even with a free slot
  b.setSeedRank(onB[outSet].key, null)
  t.absent(announced().includes(outSet), 'null leaves the slots')
  t.is(announced().length, RANKED, 'its slot went to the next')
  void mine
})

test('a space ranked null is announced only while it is in use', { timeout: 120000 }, async (t) => {
  const a = await open(t, { label: 'a' })
  const b = await open(t, { label: 'b', bootstrap: a._network.bootstrap, maxAnnounced: 8 })
  await a.connectToSwarm()
  await b.connectToSwarm()
  const s = await b.redeemInvite(await (await a.createSpace({ name: 'quiet' })).createInvite())
  const announced = () => b._network.announced.has(s.hex)
  t.ok(announced(), 'a joined space takes a free slot')
  b.setSeedRank(s.key, null)
  t.absent(announced(), 'null: it leaves')
  s._use()
  t.ok(announced(), 'in use: it takes a slot again')
  s._unuse()
  t.absent(announced(), 'use over: it leaves at once, not at the next rank change')
})
