// What a folder rule costs a write: a member puts a folder five levels below the rule, on a tree of N folders,
// against a put of a type that is not scoped.
//   scoped.put-unscoped   a member's put of a plain type (ms). Must not move with the tree
//   scoped.put-rule-5     a member's put five levels below the folder holding the rule (ms)
//   scoped.can-write      canWrite() of a folder five levels below the rule (ms)

import { context, time, record, eventually, sizes } from '../harness.mjs'
import setup from '../../test/next/forum/_setup.js'

const types = {
  folder: { fields: { name: 'string', parent: 'link' }, links: { parent: ['folder'] }, editable: 'members', scoped: { parent: 'parent' } },
  note: { fields: { text: 'string' } }
}

for (const n of sizes([2000, 10000])) {
  const t = context()
  try {
    const a = await setup.account(t, 'a', { types })
    const b = await setup.account(t, 'b', { types })
    const sa = await a.createSpace({ name: 'Tree' })
    const sb = await b.redeemInvite(await sa.createInvite())
    // a chain six deep, the rule on its top; the rest of the tree hangs off the chain's first levels
    const chain = [await sa.put('folder', { name: 'top', parent: null })]
    for (let i = 1; i <= 5; i++) chain.push(await sa.put('folder', { name: 'level' + i, parent: chain[i - 1].id }))
    for (let i = 6; i < n; i++) await sa.put('folder', { name: 'f' + i, parent: chain[i % 3].id })
    await sa.setRule(chain[0], { minRole: 'member' })
    const last = chain[5]
    if (!await eventually(async () => (await sb.get(last.id)).record && await sb.getRule(chain[0]), 240000, 50)) throw new Error('the member never caught up')

    record('scoped.put-unscoped', n, 'ms', await time(() => sb.put('note', { text: 'x' }), 10, { batch: 10, warmup: 10 }))
    record('scoped.put-rule-5', n, 'ms', await time(() => sb.put('folder', { name: 'new', parent: last.id }), 10, { batch: 10, warmup: 10 }))
    const me = b.identity.publicKey
    record('scoped.can-write', n, 'ms', await time(() => sb.canWrite(me, last), 10, { batch: 20, warmup: 20 }))
  } finally {
    await t.close()
  }
}
