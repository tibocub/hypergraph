// The app re-ranking an engine's spaces (hg.setSeedRank). Size = spaces held; maxAnnounced 32.
//   seedrank.rerank    one setSeedRank call that moves no topic, with N spaces held (ms)
//   seedrank.requests  DHT requests sent by N such calls on an online engine, (must be 0)

import { context, time, record, sleep } from '../harness.mjs'
import createTestnet from 'hyperdht/testnet.js'
import helpers from '../../test/next/helpers.js'
import next from '../../lib/index.js'

const { Hypergraph } = next

for (const n of [200]) {
  const t = context()
  try {
    const testnet = await createTestnet(20, t.teardown)
    const dir = helpers.tmpDir(t, 'seedrank')
    const hg = await Hypergraph.open(dir, { bootstrap: testnet.bootstrap })
    try {
      const spaces = []
      for (let i = 0; i < n; i++) {
        const s = await hg.createSpace({ name: 'Space ' + i })
        s._own = false // as a space joined from someone else
        spaces.push(s)
      }
      await hg.connectToSwarm()
      await hg._network.swarm.flush()
      for (let i = 0; i < n; i++) hg.setSeedRank(spaces[i].key, i) // the first 32 announce
      await hg._network.swarm.flush()
      const stats = hg._network.swarm.dht.stats.requests
      await sleep(8000) // the joins' own lookups settle
      const before = stats.total
      const rank = n - 1 // the worst: stays far out of the slots as its rank changes
      const samples = await time(async () => hg.setSeedRank(spaces[rank].key, n + 1), 20)
      for (let i = 0; i < n; i++) hg.setSeedRank(spaces[i].key, i) // N calls, none moving a topic
      await hg._network.swarm.flush()
      record('seedrank.rerank', n, 'ms', samples)
      record('seedrank.requests', n, 'requests', [stats.total - before])
    } finally {
      await hg.close()
    }
  } finally {
    await t.close()
  }
}
