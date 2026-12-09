const test = require('brittle')
const { open } = require('../helpers.js')
const { tmpDir, bootstrap } = require('hypergraph/testing')
const { Hypergraph } = require('../../../lib/index.js')
const { Space } = require('../../../lib/space.js')

test('a first open that stopped before the personal space was made starts over', async (t) => {
  const dir = tmpDir(t, 'first-open')
  const real = Space.prototype._open
  Space.prototype._open = async function (opts) {
    if (this.personal) throw new Error('stopped')
    return real.call(this, opts)
  }
  try {
    await t.exception(Hypergraph.open(dir, { bootstrap: await bootstrap(t) }), /stopped/)
  } finally {
    Space.prototype._open = real
  }

  const hg = await open(t, { dir })
  await hg.setSetting('probe', 1)
  t.alike(await hg.settings(), { probe: 1 })
})
