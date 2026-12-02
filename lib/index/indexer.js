// The local index's writer: logs → gate → rows.
//
// A put becomes a row in `records`. An edit or delete is kept in `changes` by
// its target, because it can arrive before the target (another log, slower);
// whenever either side arrives, the target's current version is the latest
// allowed change (latest wins: lib/stamp.js), and an allowed delete removes
// the row for good and clears the record's blocks. One-per-member types keep
// every row; all but each member's latest are flagged SUPERSEDED, so the
// order of arrival never matters.

const b4a = require('b4a')
const z32 = require('z32')
const safetyCatch = require('safety-catch')
const enc = require('../encodings.js')
const gate = require('../gate.js')
const scoped = require('../scoped.js')
const symbols = require('../symbols.js')
const { compare } = require('../stamp.js')
const { ixCost } = require('../storage.js')
const { derive, WIPED } = require('../activity.js')
const { judge } = require('../limit.js')

// DROPPED: the content was dropped here (the row stays, without
// fields); READ: fetched back by a read (dropped last); UNREADABLE: a record
// written in the clear in a private space (listed, no content).
/**
 * @typedef {import('../directory.js').HeldLog} HeldLog
 * @typedef {import('../space.js').SpaceContext} SpaceContext
 * @typedef {import('../types.js').Types} Types
 * @typedef {import('../decisions/state.js').Touched} Touched
 */

/**
 * A record as the index keeps it (`@hg/records`): its current version's fields, and how it counts.
 * @typedef {object} RecordRow
 * @property {Uint8Array} space
 * @property {Uint8Array} id
 * @property {string} type
 * @property {Uint8Array} author
 * @property {Uint8Array} device
 * @property {Uint8Array} log
 * @property {number} seq
 * @property {number} stamp
 * @property {number} vstamp The current version's stamp.
 * @property {Uint8Array} vdevice The current version's device.
 * @property {Uint8Array} fields
 * @property {Uint8Array[]} links
 * @property {string[]} ix Its index keys (app indexes and tags).
 * @property {number} flags FLAGS
 * @property {boolean} opm One per member.
 * @property {Uint8Array | null} target A one-per-member record's target (EMPTY: none).
 */

/**
 * An edit or a delete, kept by its target (`@hg/changes`).
 * @typedef {{ space: Uint8Array, target: Uint8Array, id: Uint8Array, kind: number, type: string, author: Uint8Array, device: Uint8Array, stamp: number, fields: Uint8Array, links: Uint8Array[] }} ChangeRow
 * @typedef {{ by: 'author', stamp: number, device: string } | Readonly<{ by: 'space' }>} Deletion Who deleted a record.
 * @typedef {{ id: string, type: string, deleted: Deletion | null }} Change A record whose answer changed.
 * @typedef {Map<string, Change>} Changes By record id hex.
 */
const FLAGS = { HIDDEN: 1, REMOVED: 2, SUPERSEDED: 4, EDITED: 8, FLAGGED: 16, DROPPED: 32, READ: 64, UNREADABLE: 128, FORBIDDEN: 256 }
const BATCH = 256 // blocks per transaction
const EMPTY = b4a.alloc(0)
const SUPERSEDED = new Set(['hg/setting', 'hg/heads']) // personal records only the latest of counts

/**
 * The local index's rows, by collection (lib/index/build.js: the schema).
 * @typedef {{ space: Uint8Array, log: Uint8Array, identity: Uint8Array, device: Uint8Array, indexed: number, cut: number | null, refused: boolean | null }} LogRow
 * @typedef {{ key: Uint8Array, ns: string, name: string | null, parent: Uint8Array | null, joined: number | null }} SpaceRow
 * @typedef {{ name: string, value: Uint8Array }} MetaRow
 * @typedef {{ '@hg/records': RecordRow, '@hg/by-type': RecordRow, '@hg/by-ix': RecordRow, '@hg/by-link': RecordRow, '@hg/by-author': RecordRow, '@hg/one-per-member': RecordRow, '@hg/changes': ChangeRow, '@hg/changes-by-id': ChangeRow, '@hg/logs': LogRow, '@hg/spaces': SpaceRow, '@hg/meta': MetaRow, '@hg/activity': import('../activity.js').ActivityRow }} Rows
 */

/**
 * A query on a collection: rows between `gte`/`gt` and `lte`/`lt`.
 * @typedef {{ gte?: object, gt?: object, lte?: object, lt?: object, limit?: number }} Range
 * @typedef {{ reverse?: boolean, limit?: number }} FindOptions
 */

/**
 * @template R
 * @typedef {AsyncIterable<R> & { toArray (): Promise<R[]>, destroy (): Promise<void> }} RowStream
 */

/**
 * The local index as lib/ reads it: a HyperDB on RocksDB.
 * @typedef {object} DbReader
 * @property {<C extends keyof Rows>(collection: C, key: object) => Promise<Rows[C] | null>} get
 * @property {<C extends keyof Rows>(collection: C, range?: Range, opts?: FindOptions) => RowStream<Rows[C]>} find
 * @property {<C extends keyof Rows>(collection: C, range?: Range, opts?: FindOptions) => Promise<Rows[C] | null>} findOne
 */

/**
 * A transaction of the write queue: reads see its own writes.
 * @typedef {DbReader & { insert <C extends keyof Rows>(collection: C, row: Rows[C]): Promise<void>, delete (collection: keyof Rows, key: object): Promise<void>, flush (): Promise<void>, close (): Promise<void> }} Tx
 */

/**
 * @typedef {DbReader & { transaction (): Tx, ready (): Promise<void>, close (): Promise<void>, engine: { db: { compactRange (opts?: object): Promise<void> } } }} Db
 */

// One write queue per instance: every change to the index runs alone, in a
// transaction committed at its end (the spike: HyperDB refuses to commit
// during another insert). A task that throws commits nothing.
class WriteQueue {
  /**
   * @param {Db} db
   */
  constructor (db) {
    this.db = db
    /** @type {Promise<unknown>} */
    this.tail = Promise.resolve()
    // Tests only (lib/testing.js crashAfter): after this many indexing
    // batches, nothing commits any more, as if the process had died.
    this.crashAfter = /** @type {{ [symbols.crashAfter]?: number | null }} */ (WriteQueue)[symbols.crashAfter] ?? null
    // @ts-expect-error a test seam: lib/testing.js sets this static slot
    WriteQueue[symbols.crashAfter] = null
    this.crashed = false
  }

  // `batch`: an indexing batch (counted by the crash seam).
  /**
   * @template T
   * @param {(tx: Tx) => Promise<T>} fn
   * @param {{ batch?: boolean }} [opts]
   * @returns {Promise<T>}
   */
  run (fn, { batch = false } = {}) {
    const task = this.tail.then(async () => {
      if (this.crashAfter !== null && batch && this.crashAfter-- <= 0) this.crashed = true
      if (this.crashed) throw new Error('This instance crashed (a test)')
      const tx = this.db.transaction()
      try {
        const result = await fn(tx)
        if (/** @type {WriteQueue & { slow?: number }} */ (this).slow) await new Promise((resolve) => setTimeout(resolve, /** @type {WriteQueue & { slow?: number }} */ (this).slow)) // tests only (lib/testing.js slowCommits)
        await tx.flush()
        return result
      } catch (err) {
        await tx.close()
        throw err
      }
    })
    this.tail = task.catch(() => {})
    return task
  }

  idle () {
    return this.tail
  }
}

// App-declared index keys of a record: "forum\0news" per declared index.
// A record whose indexed fields are all empty isn't in that index (all the
// records of an app version that didn't have the field yet).
/**
 * @param {Types} types
 * @param {string} type
 * @param {Record<string, unknown> | null} values
 * @returns {string[]}
 */
function ixKeys (types, type, values) {
  if (!values || !types.has(type)) return []
  return types.get(type).index
    .filter((fields) => fields.some((f) => values[f] !== null && values[f] !== undefined))
    .map((fields) => fields.join(',') + '\0' + fields.map((f) => String(values[f] ?? '')).join('\0'))
}

// The index key of a tag on a record: with the app's keys,
// so tagged lists page by when the record was put, like any query.
/** @param {string} tag */
const tagKey = (tag) => '\0#' + tag
const BY_SPACE = Object.freeze({ by: 'space' }) // gone by the space's decisions or rules

/**
 * @param {Changes} changed
 * @param {{ id: Uint8Array, type: string }} row
 * @param {Deletion | null} [deleted]
 */
function note (changed, row, deleted = null) {
  changed.set(b4a.toString(row.id, 'hex'), { id: enc.idToString(row.id), type: row.type, deleted })
}

/**
 * @param {{ stamp: number, device: Uint8Array }} ch
 * @returns {Deletion}
 */
function byAuthor (ch) {
  return { by: 'author', stamp: ch.stamp, device: z32.encode(ch.device) }
}

// Indexes one space's logs. `space` gives: key, types, state (decisions),
// me (identity), stamper, changed(changes), clear(id). `changes`: a Map of
// the records whose answer changed (note()).
class Indexer {
  /**
   * @param {SpaceContext} space
   * @param {WriteQueue} queue
   */
  constructor (space, queue) {
    this.space = space
    this.queue = queue
    /** @type {Map<string, number>} */
    this.applied = new Map() // record id hex -> moderation applied to its row
    this.blocks = 0 // blocks indexed since opening
    /** @type {Promise<{ changes: boolean, tags: boolean, records: boolean }> | null} */
    this.prior = null // { changes, tags }: held in the index when it opened (#before)
    /** @type {{ changes: boolean, tags: boolean, records: boolean } | null} */
    this.had = null
    /** @type {Set<string>} */
    this.changeTargets = new Set() // targets of edits and deletes indexed since opening (hex)
    /** @type {Set<string>} */
    this.tagged = new Set() // records tagged since opening (hex)
    /** @type {Set<string>} */
    this.waiting = new Set() // records of a scoped type with a change waiting on a folder not held yet (hex)
    /** @type {Set<ReturnType<typeof setTimeout>>} */
    this.timers = new Set()
    /** @type {Set<HeldLog>} */
    this.dirty = new Set() // logs whose counters changed in the running task
    this.closed = false
  }

  /**
   * @template T
   * @param {(tx: Tx) => Promise<T>} fn
   * @param {{ batch?: boolean }} [opts]
   * @returns {Promise<T>}
   */
  #tx (fn, opts) {
    return this.queue.run(async (tx) => {
      const result = await fn(tx)
      for (const log of this.dirty) await tx.insert('@hg/meta', droppedRow(this.space, log))
      this.dirty.clear()
      return result
    }, opts)
  }

  /**
   * @param {{ log: Uint8Array }} row
   * @param {string[]} before
   * @param {string[]} after
   */
  #account (row, before, after) {
    const delta = ixCost(after) - ixCost(before)
    const log = delta && this.space.logOf(row.log)
    if (!log) return
    log.ixBytes = Math.max(0, (log.ixBytes || 0) + delta)
    this.dirty.add(log)
  }

  // Indexes what `log` holds that wasn't looked at yet. A block not held
  // doesn't stop the blocks after it (it's a hole, indexed when it arrives),
  // and a hole known to be wiped (its author deleted it) is done. One run per
  // log at a time; a call during a run makes it go round again.
  /**
   * @param {HeldLog} log
   * @returns {Promise<void>}
   */
  index (log) {
    if (this.closed) return Promise.resolve()
    if (log.indexing) {
      log.again = true
      return log.indexing
    }
    const run = log.from === null ? this.#run(log) : this.space.directory.use(log, () => this.#run(log))
    log.indexing = run.catch((err) => { safetyCatch(err) }).finally(() => {
      log.indexing = null
      log.uncommitted = false
      this.#recheckHoles(log)
    })
    return log.indexing
  }

  // Holes are looked at again after a short wait, growing to 5 s while none
  // fills: a block's arrival can be missed (it raced the scan, or a clear of
  // the block next to it), and a missed hole would stay "missing" for good.
  /**
   * @param {HeldLog} log
   */
  #recheckHoles (log) {
    if (!log.holes.size) {
      log.holeWait = 0
      return
    }
    if (log.holeTimer || this.closed) return
    log.holeWait = Math.min((log.holeWait || 50) * 2, 5000)
    const timer = log.holeTimer = setTimeout(() => {
      this.timers.delete(timer)
      log.holeTimer = null
      for (const seq of log.holes) log.arrived.add(seq)
      this.index(log)
    }, log.holeWait)
    this.timers.add(timer)
    if (timer.unref) timer.unref()
  }

  // A block arrived. Below `scanned` it may be a hole, or about to become one
  // (the scan is looking at it): the run checks.
  /**
   * @param {HeldLog} log
   * @param {number} seq
   */
  arrived (log, seq) {
    if (log.from === null || seq < log.from) return // fetched to check an activity entry, not read
    if (seq < log.scanned) log.arrived.add(seq)
  }

  // Block k's stamp for the write limit: WIPED if known wiped; null if not
  // here (fetched in the background: the hole that waits is looked at again).
  /**
   * @param {HeldLog} log
   * @param {number} k
   * @param {Map<number, number> | null} [stamps]
   * @returns {Promise<number | null>}
   */
  async #stampAt (log, k, stamps = null) {
    const known = (stamps && stamps.get(k)) ?? (log.overStamps && log.overStamps.get(k))
    if (known !== undefined) return known
    const bytes = await this.space.directory.get(log, k, { wait: false }).catch(() => null)
    if (bytes) return stampOf(bytes)
    if (await this.#wipedByAuthor(log, k)) return WIPED
    this.space.directory.get(log, k, { timeout: 10000 }).catch(() => {})
    return null
  }

  // The write limit changed, or block `wiped` of `log` was wiped:
  // the records of `log` from `from` to `to` are judged again; those over
  // it now go. A limit raised or lifted reads the log again from its start,
  // so records refused before come back (their authors hold them).
  /**
   * @param {HeldLog} log
   * @param {{ from?: number, to?: number, again?: boolean }} [opts]
   */
  async rejudge (log, { from = log.from || 1, to = Infinity, again = false } = {}) {
    const limit = this.space.limitFor(log)
    if (log.from === null || this.closed) return
    const end = Math.min(log.scanned, to + 1, log.limit)
    /**
     * @type {number[]}
     */
    const over = []
    if (limit) {
      for (let s = Math.max(from, 1); s < end; s++) {
        const bytes = await this.space.directory.get(log, s, { wait: false }).catch(() => null)
        if (!bytes || unlimited(bytes)) continue
        if (await judge(s, stampOf(bytes), limit, (k) => this.#stampAt(log, k)) === 'over') over.push(s)
      }
    }
    if (over.length) {
      const changed = new Map()
      /** @type {Uint8Array[]} */
      const clears = []
      await this.#tx(async (tx) => {
        for (const s of over) await this.#uncount(tx, log, s, changed, clears)
      })
      for (const s of over) {
        if (!log.overStamps) log.overStamps = new Map()
        log.overStamps.set(s, stampOf(/** @type {Uint8Array} */ (await this.space.directory.get(log, s, { wait: false }))))
        if (!log.own) clears.push(enc.idBytes({ log: log.key, seq: s }))
      }
      for (const id of clears) await this.space.clear(id, { dropped: true })
      this.space.changed(changed)
    }
    if (again && log.from !== null) { // records refused before may count now
      log.overStamps = null
      log.rescanned = true
      log.skip = null
      log.scanned = log.indexed = log.from
      this.space.restart(log)
      this.index(log).catch(safetyCatch)
    }
  }

  /**
   * @param {HeldLog} log
   * @param {number} seq
   */
  isWiped (log, seq) {
    return this.#wipedByAuthor(log, seq)
  }

  /**
   * @param {Uint8Array} id
   * @param {Uint8Array | null} author
   */
  wiped (id, author) {
    const { log: key, seq } = enc.idParts(id)
    const log = this.space.logOf(key)
    if (!log || (author && !b4a.equals(log.identity, author)) || !log.holes.has(seq)) return
    log.holes.delete(seq)
    this.index(log).catch(safetyCatch)
  }

  // The decisions changed: moderation (hide, reveal, flag, take down) reaches
  // the rows it applies to. Rows indexed later get it when inserted.
  // `touched` (lib/decisions/state.js): only the records it names.
  /**
   * @param {Touched | null} [touched]
   */
  async moderate (touched = null) {
    const moderated = this.space.state.moderated
    /** @type {[string, import('../decisions/state.js').Moderation, number][]} */
    const todo = []
    for (const [h, m] of /** @type {Iterable<[string, import('../decisions/state.js').Moderation]>} */ (touched && !touched.all ? [...touched.mods].filter((h) => moderated.has(h)).map((h) => [h, moderated.get(h)]) : moderated)) {
      const sig = modFlags(0, m) | (m.removed ? FLAGS.REMOVED : 0)
      if (this.applied.get(h) !== sig) todo.push([h, m, sig])
    }
    if (!todo.length || this.closed) return
    const changed = new Map()
    /**
     * @type {Uint8Array[]}
     */
    const clears = []
    await this.#tx(async (tx) => {
      for (const [h, m] of todo) {
        const id = b4a.from(h, 'hex')
        const row = await tx.get('@hg/records', { space: this.space.key, id })
        if (m.removed) {
          clears.push(id)
          if (row) await this.#takeDown(tx, row, changed, clears)
          continue
        }
        if (!row) continue
        const flags = modFlags(row.flags, m)
        if (flags === row.flags) continue
        row.flags = flags
        await tx.insert('@hg/records', row)
        note(changed, row)
        if (row.type === 'hg/tag') await this.#retagged(tx, row, changed)
      }
    })
    for (const [h, m, sig] of todo) {
      this.applied.set(h, sig)
      if (m.removed) this.wiped(b4a.from(h, 'hex'), null)
    }
    for (const id of clears) await this.space.clear(id)
    this.space.changed(changed)
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {Changes} changed
   * @param {Uint8Array[]} clears
   */
  async #takeDown (tx, row, changed, clears) {
    await tx.delete('@hg/records', { space: row.space, id: row.id })
    this.#account(row, row.ix, [])
    note(changed, row, BY_SPACE)
    if (row.opm) await this.#regroup(tx, row)
    if (row.type === 'hg/tag') await this.#retagged(tx, row, changed)
    const all = await tx.find('@hg/changes', { gte: { space: row.space, target: row.id }, lte: { space: row.space, target: row.id } }).toArray()
    for (const ch of all) clears.push(ch.id)
  }

  /**
   * @param {string} type
   * @param {Record<string, unknown> | null} values
   * @param {Uint8Array} id
   * @param {{ identity: Uint8Array, device: Uint8Array }} log
   * @param {number} stamp
   */
  #brokenRule (type, values, id, log, stamp) {
    if (!values || !this.space.rules.length || !this.space.types.has(type) || type.startsWith('hg/')) return null
    const record = { ...values, id: enc.idToString(id), type, author: z32.encode(log.identity), device: z32.encode(log.device), stamp }
    return gate.brokenRule(this.space.rules, record, { space: z32.encode(this.space.key) })
  }

  // Did this space's index hold edits or tags when it opened? If not (a new
  // space, or an index being rebuilt), a record arriving needs no lookup for
  // edits or tags that came before it, unless one came since (iterators were
  // most of a rebuild's time).
  #before () {
    if (!this.prior) {
      const space = this.space.key
      const db = this.queue.db
      this.prior = Promise.all([
        db.findOne('@hg/changes', { gte: { space }, lte: { space } }),
        db.findOne('@hg/by-type', { gte: { space, type: 'hg/tag' }, lte: { space, type: 'hg/tag' } }),
        db.findOne('@hg/records', { gte: { space }, lte: { space } })
      ]).then(([change, tag, record]) => ({ changes: !!change, tags: !!tag, records: !!record }))
    }
    return this.prior
  }

  /**
   * @param {HeldLog} log
   */
  async #run (log) {
    this.had = await this.#before()
    if (log.from === null) return // not read here yet (a big space's log outside the periods read)
    do {
      log.again = false
      for (;;) {
        if (this.closed) return
        /** @type {[number, Uint8Array][]} */
        const batch = []
        const stamps = new Map() // the batch's record stamps, for activity entries
        // Until this batch is committed, what it looked at isn't in the index:
        // the log counts as missing something (lib/replication.js), so no read
        // says "complete" in between (found by bench/next/first-page.js).
        log.uncommitted = true
        // A copy: a block announced again while it is read (a peer back online)
        // waits for the next batch, else it would be in this one twice (a vote
        // indexed twice hid itself).
        for (const seq of [...log.arrived]) {
          if (batch.length >= BATCH) break
          log.arrived.delete(seq)
          const bytes = log.holes.has(seq) ? await /** @type {import('hypercore')} */ (log.core).get(seq, { wait: false }) : null
          if (bytes) batch.push([seq, bytes])
        }
        const end = Math.min(log.length, log.limit)
        while (batch.length < BATCH && log.scanned < end) {
          if (log.skip && log.scanned >= log.skip.from) { // done before the horizon widened
            if (log.scanned < log.skip.to) log.scanned = Math.min(log.skip.to, end)
            log.skip = null
            continue
          }
          const seq = log.scanned++
          const bytes = await /** @type {import('hypercore')} */ (log.core).get(seq, { wait: false })
          if (bytes) batch.push([seq, bytes])
          else if (!(await this.#wipedByAuthor(log, seq))) log.holes.add(seq)
        }
        // A private space's record whose epoch key isn't held here stays a
        // hole (missing for "complete") until the key arrives.
        for (const [seq, bytes] of batch) if (seq > 0) stamps.set(seq, stampOf(bytes))
        for (let i = batch.length - 1; i >= 0; i--) {
          if (batch[i][0] > 0 && this.space.locked(batch[i][1], log)) {
            log.holes.add(batch[i][0])
            batch.splice(i, 1)
          } else {
            log.holes.delete(batch[i][0])
          }
        }
        // An open space's write limit: a record beyond it
        // counts for nobody, and its block goes (not from this device's own
        // log); its stamp is remembered, as later judgments need it.
        /** @type {Uint8Array[]} */
        const overs = []
        const limit = this.space.limitFor(log)
        if (limit) {
          for (let i = batch.length - 1; i >= 0; i--) {
            const [seq, bytes] = batch[i]
            if (seq === 0 || unlimited(bytes)) continue
            const v = await judge(seq, stamps.get(seq), limit, (k) => this.#stampAt(log, k, stamps))
            if (v === 'ok') continue
            batch.splice(i, 1)
            if (v === 'wait') {
              log.holes.add(seq)
              continue
            }
            log.holes.delete(seq)
            if (!log.overStamps) log.overStamps = new Map()
            log.overStamps.set(seq, stamps.get(seq))
            if (!log.own) overs.push(enc.idBytes({ log: log.key, seq }))
          }
        }
        if (!batch.length && (log.holes.size ? lowest(log.holes) : log.scanned) === log.indexed) {
          log.uncommitted = false
          await this.#derive(log, stamps)
          // A whole batch of locked records indexes nothing, but the log goes
          // on: the grant with their key may be further on.
          if (log.scanned >= end && !log.arrived.size) break
          continue
        }
        const changed = new Map()
        /** @type {Uint8Array[]} */
        const clears = []
        /** @type {[Uint8Array, Uint8Array][]} */
        const wiped = []
        /** @type {[{ removed: Uint8Array, cut: Uint8Array, proof: Uint8Array }, Uint8Array][]} */
        const removals = []
        let indexed = log.indexed
        await this.#tx(async (tx) => {
          // a record asked of its author (its key lost) stays a hole: the key's arrival indexes it
          for (const [s, bytes] of batch) if (s > 0 && await this.#one(tx, log, s, bytes, changed, clears, wiped, removals)) log.holes.add(s)
          indexed = log.holes.size ? lowest(log.holes) : log.scanned
          await tx.insert('@hg/logs', logRow(this.space, log, indexed))
        }, { batch: true })
        this.blocks += batch.length
        log.indexed = indexed
        log.uncommitted = false
        for (const id of clears) await this.space.clear(id)
        for (const id of overs) await this.space.clear(id, { dropped: true }) // not wiped: its author holds it
        for (const [id, author] of wiped) this.wiped(id, author)
        for (const [values, identity] of removals) this.space.removed(values, identity)
        this.space.changed(changed)
        await this.#derive(log, stamps)
      }
    } while (log.again)
  }

  // Activity entries: the first record of each
  // period, from the blocks looked at, in order; stops at a block not held
  // (and not known to be wiped). New ones (or lower starts) are kept in the
  // index and passed on (space.activityKept).
  /**
   * @param {HeldLog} log
   * @param {Map<number, number>} stamps
   */
  async #derive (log, stamps) {
    if (log.from === null || this.closed) return
    const end = Math.min(log.scanned, log.limit, log.length)
    const act = log.act
    /** @type {number[]} */
    const got = []
    for (let seq = act.next; seq < end; seq++) {
      let s = stamps.get(seq) ?? (log.overStamps && log.overStamps.get(seq))
      if (s === undefined) {
        const bytes = await this.space.directory.get(log, seq, { wait: false }).catch(() => null)
        s = bytes ? stampOf(bytes) : (await this.#wipedByAuthor(log, seq) ? WIPED : null)
      }
      if (s === null) break
      got.push(s)
    }
    if (!got.length) return
    const res = derive((seq) => got[seq - act.next], { from: act.next, end: act.next + got.length, last: act.last, period: act.period })
    log.act = { next: res.next, last: res.last, period: res.period }
    /** @type {import('../activity.js').ActivityRow[]} */
    const kept = []
    await this.#tx(async (tx) => {
      this.dirty.add(log)
      for (const e of res.entries) {
        const row = { space: this.space.key, period: e.period, log: log.key, start: e.start }
        const old = await tx.get('@hg/activity', row)
        if (old && old.start <= e.start) continue
        await tx.insert('@hg/activity', row)
        kept.push(row)
      }
    })
    if (kept.length) this.space.activityKept(kept)
  }

  /**
   * @param {HeldLog} log
   * @param {number} seq
   * @returns {Promise<boolean>}
   */
  async #wipedByAuthor (log, seq) {
    if (seq === 0) return false
    const target = enc.idBytes({ log: log.key, seq })
    if (this.space.state.isRemoved(target)) return true
    const changes = await this.queue.db.find('@hg/changes', { gte: { space: this.space.key, target }, lte: { space: this.space.key, target } }).toArray()
    return changes.some((ch) => ch.kind === enc.DELETE && b4a.equals(ch.author, log.identity))
  }

  // `log` lost the right to write: what is past `limit` no longer counts.
  // Its rows and changes go (an edit undone brings back the version before,
  // a vote undone the member's earlier vote), its blocks are cleared.
  /**
   * @param {HeldLog} log
   * @param {number} limit
   */
  async cut (log, limit) {
    log.limit = limit
    const upto = Math.max(log.scanned, log.indexed)
    for (const s of log.holes) if (s >= limit) log.holes.delete(s)
    if (log.scanned > limit) log.scanned = limit
    const changed = new Map()
    /**
     * @type {never[]}
     */
    const clears = []
    await this.#tx(async (tx) => {
      for (let seq = Math.max(limit, log.from || 1, 1); seq < upto; seq++) await this.#uncount(tx, log, seq, changed, clears)
      log.indexed = log.holes.size ? lowest(log.holes) : log.scanned
      log.cut = limit
      await tx.insert('@hg/logs', logRow(this.space, log, log.indexed))
    })
    for (const id of clears) await this.space.clear(id)
    this.space.changed(changed)
  }

  // The log's history before `below` was trimmed: what it did to
  // the index is undone, and reading starts at `below` (never fetched again).
  // `keep(seq)`: a block that stays (a private space's keys).
  /**
   * @param {HeldLog} log
   * @param {number} below
   * @param {(seq: number) => boolean | Promise<boolean>} [keep]
   */
  async trim (log, below, keep = () => false) {
    const changed = new Map()
    /**
     * @type {never[]}
     */
    const clears = []
    await this.#tx(async (tx) => {
      for (let seq = 1; seq < Math.min(below, Math.max(log.scanned, log.indexed)); seq++) if (!(await keep(seq))) await this.#uncount(tx, log, seq, changed, clears)
      for (const s of log.holes) if (s < below) log.holes.delete(s)
      log.from = Math.max(log.from || 1, below)
      if (log.scanned < below) log.scanned = below
      if (log.indexed < below) log.indexed = log.holes.size ? lowest(log.holes) : log.scanned
      if (log.act.next < below) log.act = { next: below, last: below - 1, period: -1 }
      await tx.insert('@hg/logs', logRow(this.space, log, log.indexed))
      await tx.insert('@hg/meta', droppedRow(this.space, log))
    })
    for (const id of clears) await this.space.clear(id)
    this.space.changed(changed)
  }

  /**
   * @param {Tx} tx
   * @param {HeldLog} log
   * @param {number} seq
   * @param {Changes} changed
   * @param {Uint8Array[]} clears
   */
  async #uncount (tx, log, seq, changed, clears) {
    const space = this.space.key
    const id = enc.idBytes({ log: log.key, seq })
    const row = await tx.get('@hg/records', { space, id })
    if (row) {
      await tx.delete('@hg/records', { space, id })
      this.#account(row, row.ix, [])
      note(changed, row, BY_SPACE)
      if (row.opm) await this.#regroup(tx, row)
      if (row.type === 'hg/tag') await this.#retagged(tx, row, changed)
      return
    }
    const change = await tx.findOne('@hg/changes-by-id', { gte: { space, id }, lte: { space, id } })
    if (!change) return
    await tx.delete('@hg/changes', { space, target: change.target, id })
    const target = await tx.get('@hg/records', { space, id: change.target })
    if (!target) return // a delete that already wiped it: nothing to bring back
    note(changed, target, await this.#resettle(tx, target, clears))
  }

  // A put of a scoped type that its folders' rules did not allow (or that waits
  // for one not held yet) is kept but not shown, on every member; judged where
  // it was put, so a later move or rule does not change it.
  /**
   * @param {Tx} tx
   * @param {RecordRow} row A row holding the put's own fields.
   */
  async #putRuled (tx, row) {
    const verdict = await scoped.mayPutIn(this.space.types, this.#scopeCtx(tx), { author: row.author, id: row.id }, row)
    if (verdict === 'wait') this.waiting.add(b4a.toString(row.id, 'hex'))
    row.flags = verdict === true ? row.flags & ~FLAGS.FORBIDDEN : row.flags | FLAGS.FORBIDDEN
  }

  // A folder arrived: the records whose changes waited for one are judged again.
  /**
   * @param {Tx} tx
   * @param {Changes} changed
   * @param {Uint8Array[]} clears
   */
  async #unwait (tx, changed, clears) {
    const ids = [...this.waiting]
    this.waiting.clear()
    for (const h of ids) {
      const row = await tx.get('@hg/records', { space: this.space.key, id: b4a.from(h, 'hex') })
      if (row) note(changed, row, await this.#resettle(tx, row, clears))
    }
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {Uint8Array[]} clears
   * @returns {Promise<Deletion | null>}
   */
  async #resettle (tx, row, clears) {
    const before = row.ix
    const log = this.space.logOf(row.log)
    const bytes = log ? await this.space.directory.get(log, row.seq, { wait: false }) : null
    if (bytes) {
      const put = this.space.unseal(/** @type {HeldLog} */ (log), row.seq, enc.decodeRecord(bytes)) || { stamp: row.stamp, fields: EMPTY, links: [] }
      let values = null
      try { values = this.space.types.has(row.type) ? this.space.types.decode(row.type, put.fields, put.links) : null } catch {}
      row.vstamp = put.stamp
      row.vdevice = row.device
      row.fields = put.fields
      row.links = put.links
      row.ix = await this.#ix(tx, row, values)
      row.flags &= ~FLAGS.EDITED
      if (scoped.isScoped(this.space.types, row.type)) await this.#putRuled(tx, row)
    } else {
      // Its first version's content was dropped here: back to it,
      // without content, unless an edit gives it again.
      row.vstamp = row.stamp
      row.vdevice = row.device
      row.fields = EMPTY
      row.flags = (row.flags | FLAGS.DROPPED) & ~FLAGS.EDITED
    }
    const changes = await tx.find('@hg/changes', { gte: { space: row.space, target: row.id }, lte: { space: row.space, target: row.id } }).toArray()
    const settled = await this.#settle(tx, row, changes, clears, true)
    if (settled && settled.deleted) {
      await tx.delete('@hg/records', { space: row.space, id: row.id })
      this.#account(row, before, [])
      return settled.deleted
    }
    await tx.insert('@hg/records', row)
    this.#account(row, before, row.ix)
    return null
  }

  /**
   * @param {Tx} tx
   * @param {HeldLog} log
   * @param {number} seq
   * @param {Uint8Array} bytes
   * @param {Changes} changed
   * @param {Uint8Array[]} clears
   * @param {[Uint8Array, Uint8Array][]} wiped
   * @param {[{ removed: Uint8Array, cut: Uint8Array, proof: Uint8Array }, Uint8Array][]} removals A device removal's values, and its identity.
   * @returns {Promise<boolean | undefined>} true: its key isn't here yet (a hole)
   */
  async #one (tx, log, seq, bytes, changed, clears, wiped, removals) {
    if (seq >= log.limit) return // cut while this batch waited
    const { types, key: space } = this.space
    const res = gate.checkRecord(bytes, types, (r) => this.space.unseal(log, seq, r))
    if (!res.ok) return !!res.locked
    const { record, values } = res
    if (b4a.equals(log.identity, this.space.me)) this.space.stamper.seen(record.stamp)
    // Hypergraph's own types only where they belong; removals signed by the
    // identity key (lib/space.js).
    if (!this.space.allowed(log, record, values) || !gate.builtinValid(record, values)) return
    if (record.type === 'hg/device-remove') removals.push([/** @type {{ removed: Uint8Array, cut: Uint8Array, proof: Uint8Array }} */ (values), log.identity]) // allowed() checked it
    const id = enc.idBytes({ log: log.key, seq })

    if (record.kind !== enc.PUT) {
      // An edit of a record taken down, or breaking the app's rules: not kept
      // (by others: a member's own records are never dropped).
      if (this.space.state.isRemoved(/** @type {Uint8Array} */ (record.target))) {
        clears.push(id)
        return
      }
      if (record.kind === enc.EDIT && this.#brokenRule(record.type, values, /** @type {Uint8Array} */ (record.target), log, record.stamp)) {
        if (!log.own) clears.push(id)
        return
      }
      /** @type {ChangeRow} */
      const change = { space, target: /** @type {Uint8Array} */ (record.target), id, kind: record.kind, type: record.type, author: log.identity, device: log.device, stamp: record.stamp, fields: record.fields, links: record.links }
      await tx.insert('@hg/changes', change)
      this.changeTargets.add(b4a.toString(/** @type {Uint8Array} */ (record.target), 'hex'))
      const row = await tx.get('@hg/records', { space, id: record.target })
      if (row && scoped.isScoped(types, row.type)) note(changed, row, await this.#resettle(tx, row, clears))
      else {
        const settled = row && await this.#settle(tx, row, [change], clears)
        if (settled) note(changed, row, settled.deleted || null)
      }
      if (!row && record.kind === enc.DELETE) wiped.push([/** @type {Uint8Array} */ (record.target), log.identity])
      return
    }

    // Indexed before? (blocks past `indexed` are looked at again after a
    // restart, or after reading a log from earlier on.) Not if the
    // index held no records of this space when it opened: within one run each
    // block is looked at once.
    if ((/** @type {{ records: boolean }} */ (this.had).records || log.rescanned) && await tx.get('@hg/records', { space, id })) return

    // A record is kept whatever its links point at: a link field's allowed
    // targets are judged when read (lib/space.js), so no
    // order of arrival can make members differ.
    // Records taken down, or breaking the app's rules, are neither indexed
    // nor kept (a member's own are never dropped: others fetch them
    // from it, check them and drop them, so they leave no hole for anyone).
    if (this.space.state.isRemoved(id)) {
      clears.push(id)
      return
    }
    if (this.#brokenRule(record.type, values, id, log, record.stamp)) {
      if (!log.own) clears.push(id)
      return
    }

    const decl = types.has(record.type) && !record.unreadable ? types.get(record.type) : null
    const opm = !!(decl && decl.onePerMember)
    const row = {
      space,
      id,
      type: record.type,
      author: log.identity,
      device: log.device,
      log: log.key,
      seq,
      stamp: record.stamp,
      vstamp: record.stamp,
      vdevice: log.device,
      fields: record.fields,
      links: record.links,
      ix: ixKeys(types, record.type, values),
      flags: modFlags(0, this.space.state.moderation(id)) | (record.unreadable ? FLAGS.UNREADABLE : 0),
      opm,
      target: opm ? (decl.target && /** @type {import('../fields.js').DecodedFields} */ (values)[decl.target] ? enc.idBytes(/** @type {import('../fields.js').DecodedFields} */ (values)[decl.target]) : EMPTY) : null
    }
    row.ix = row.ix.concat(await this.#tagKeys(tx, row))
    if (scoped.isScoped(types, record.type)) await this.#putRuled(tx, row)

    const mayHave = /** @type {{ changes: boolean }} */ (this.had).changes || this.changeTargets.has(b4a.toString(id, 'hex'))
    const pending = mayHave ? await tx.find('@hg/changes', { gte: { space, target: id }, lte: { space, target: id } }).toArray() : []
    const settled = pending.length ? await this.#settle(tx, row, pending, clears, true) : null
    if (settled && settled.deleted) {
      note(changed, row, settled.deleted)
      return
    }
    if (opm) await this.#onePerMember(tx, row)
    if (this.space.personal && SUPERSEDED.has(row.type) && await this.#supersede(tx, row, log, clears)) return
    await tx.insert('@hg/records', row)
    this.#account(row, [], row.ix)
    note(changed, row)
    if (this.waiting.size && scoped.isScoped(types, record.type)) await this.#unwait(tx, changed, clears)
    if (record.type === 'hg/tag' && values) {
      this.tagged.add(b4a.toString(enc.idBytes(values.on), 'hex'))
      await this.#retag(tx, enc.idBytes(values.on), changed)
    }
  }

  // Superseded personal-space records:
  // of the settings of one name, and of the heads of one device, only the
  // latest row is kept; the older ones' blocks are cleared, except in this
  // device's own logs, which stay whole (the other devices fetch and
  // check them, so none meets a hole nobody can fill). True if `row` itself
  // is the older one (then it isn't inserted).
  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {HeldLog} log
   * @param {Uint8Array[]} clears
   */
  async #supersede (tx, row, log, clears) {
    const space = row.space
    let others
    if (row.type === 'hg/setting') {
      const prefix = { space, type: row.type, ix: row.ix[0] }
      others = await tx.find('@hg/by-ix', { gte: prefix, lte: prefix }).toArray()
    } else {
      const prefix = { space, type: row.type }
      others = (await tx.find('@hg/by-type', { gte: prefix, lte: prefix }).toArray()).filter((r) => b4a.equals(r.device, row.device))
    }
    let newest = row
    for (const o of others) if (compare(o, newest) > 0) newest = o
    /** @param {Uint8Array} key */
    const own = (key) => { const l = this.space.logOf(key); return !!(l && l.own) }
    for (const o of others) {
      if (o === newest || b4a.equals(o.id, row.id)) continue
      await tx.delete('@hg/records', { space, id: o.id })
      this.#account(o, o.ix, [])
      if (!own(o.log)) clears.push(o.id)
    }
    if (newest === row) return false
    if (!log.own) clears.push(row.id)
    return true
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @returns {Promise<string[]>}
   */
  async #tagKeys (tx, row) {
    if (row.type.startsWith('hg/')) return []
    if (this.had && !this.had.tags && !this.tagged.has(b4a.toString(row.id, 'hex'))) return [] // never tagged
    const prefix = { space: row.space, target: row.id, type: 'hg/tag' }
    const best = new Map()
    for (const t of await tx.find('@hg/by-link', { gte: prefix, lte: prefix }).toArray()) {
      if (t.flags & (FLAGS.HIDDEN | FLAGS.REMOVED)) continue
      let v = null
      try { v = this.space.types.decode('hg/tag', t.fields, t.links) } catch { continue }
      if (!v.on || !b4a.equals(enc.idBytes(/** @type {string} */ (v.on)), row.id)) continue
      if (!gate.mayEdit(this.space.types, { author: t.author, id: t.id }, row, this.space.state)) continue
      const prev = best.get(v.tag)
      if (!prev || compare(t, prev.t) > 0) best.set(v.tag, { t, off: !!v.off })
    }
    return [...best].filter(([, b]) => !b.off).map(([tag]) => tagKey(tag)).sort()
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {Record<string, unknown> | null} values
   */
  async #ix (tx, row, values) {
    return ixKeys(this.space.types, row.type, values).concat(await this.#tagKeys(tx, row))
  }

  /**
   * @param {Tx} tx
   * @param {Uint8Array} id
   * @param {Changes} changed
   */
  async #retag (tx, id, changed) {
    const row = await tx.get('@hg/records', { space: this.space.key, id })
    if (!row) return
    let values = null
    try { values = this.space.types.has(row.type) ? this.space.types.decode(row.type, row.fields || EMPTY, row.links || []) : null } catch {}
    const ix = await this.#ix(tx, row, values)
    if (ix.join('\n') === (row.ix || []).join('\n')) return
    this.#account(row, row.ix, ix)
    row.ix = ix
    await tx.insert('@hg/records', row)
    note(changed, row)
  }

  /**
   * @param {{ fields: Uint8Array, links: Uint8Array[] }} row
   * @returns {Uint8Array | null}
   */
  #tagged (row) {
    try { return enc.idBytes(/** @type {string} */ (this.space.types.decode('hg/tag', row.fields, row.links).on)) } catch { return null }
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {Changes} changed
   */
  async #retagged (tx, row, changed) {
    const on = this.#tagged(row)
    if (on) await this.#retag(tx, on, changed)
  }

  // Edit rights changed (a permission given, or taken away
  // with a cut): edits of types editable by a permission, and tags on their
  // records, are judged again. Runs only when the members' rights over those
  // permissions changed. `touched` (lib/decisions/state.js): only
  // the rights of the identities it names are looked at again.
  /**
   * @param {Touched | null} [touched]
   */
  async reauthorize (touched = null) {
    const types = this.space.types
    const shared = new Set(types.names().filter((n) => types.get(n).editable.by === 'permission'))
    const trees = types.names().some((n) => scoped.isScoped(types, n)) // their rules change with any decision touching rights
    if ((!shared.size && !trees) || this.closed) return
    const perms = [...new Set([...shared].map((n) => /** @type {{ permission: string }} */ (types.get(n).editable).permission))].sort()
    const state = this.space.state
    /** @param {string} id */
    const rightsOf = (id) => { // what this identity holds of those permissions, and its cuts of them
      const held = perms.filter((p) => state.can(id, p))
      const cut = state._editcut(id)
      return held.length || cut ? JSON.stringify([held, cut || null]) : null
    }
    const key = perms.join()
    let moved = false
    if (touched && !touched.all && this.rights && this.rights.key === key) {
      for (const id of touched.ids) {
        const r = rightsOf(id)
        if (r === (this.rights.of.get(id) ?? null)) continue
        moved = true
        if (r === null) this.rights.of.delete(id)
        else this.rights.of.set(id, r)
      }
    } else {
      const of = new Map()
      for (const id of [...state.members.keys(), ...state.editcuts.keys()]) {
        const r = rightsOf(id)
        if (r !== null) of.set(id, r)
      }
      moved = !this.rights || this.rights.key !== key || of.size !== this.rights.of.size || [...of].some(([id, r]) => /** @type {{ of: Map<string, string> }} */ (this.rights).of.get(id) !== r)
      /** @type {{ key: string, of: Map<string, string> } | undefined} */
      this.rights = { key, of }
    }
    if (!moved && !trees) return
    const changed = new Map()
    /**
     * @type {never[]}
     */
    const clears = []
    await this.#tx(async (tx) => {
      const space = this.space.key
      const targets = new Map()
      for (const ch of await tx.find('@hg/changes', { gte: { space }, lte: { space } }).toArray()) {
        if (shared.has(ch.type) || scoped.isScoped(types, ch.type)) targets.set(b4a.toString(ch.target, 'hex'), ch.target)
      }
      for (const t of await tx.find('@hg/by-type', { gte: { space, type: 'hg/tag' }, lte: { space, type: 'hg/tag' } }).toArray()) {
        const on = this.#tagged(t)
        if (on) targets.set(b4a.toString(on, 'hex'), on)
      }
      for (const id of targets.values()) {
        const row = await tx.get('@hg/records', { space, id })
        if (!row || !(shared.has(row.type) || scoped.isScoped(types, row.type))) continue
        note(changed, row, await this.#resettle(tx, row, clears))
      }
    })
    for (const id of clears) await this.space.clear(id)
    this.space.changed(changed)
  }

  // The changes of a record of a scoped type that its folders' rules allow,
  // oldest first: each is judged against the parent the record had after the
  // changes before it, so every peer judges the same. An admin's edit counts
  // whoever wrote the record (a restore is an edit). A change waiting on a
  // folder not held yet is judged again when it arrives.
  /**
   * @param {{ get: Tx['get'] }} db A transaction, or the database to read.
   * @param {RecordRow} row
   * @param {ChangeRow[]} changes
   * @param {string | null | undefined} [from] The parent the record starts with (its put's); by default the row's, which is the put's while settling.
   * @returns {Promise<ChangeRow[]>}
   */
  async scopedAllowed (db, row, changes, from = scoped.parentOfRow(this.space.types, row, b4a.toString(this.space.key, 'hex'))) {
    const { types, state } = this.space
    const ctx = this.#scopeCtx(db)
    let parent = from
    const out = []
    for (const ch of [...changes].sort(compare)) {
      const base = gate.mayChange(types, ch, row, state) || (ch.kind === enc.EDIT && ch.type === row.type && state.can(ch.author, 'decide'))
      if (!base) continue
      const to = ch.kind === enc.EDIT ? scoped.parentOfRow(types, ch, ctx.spaceHex) : undefined
      const verdict = await scoped.mayChangeIn(ctx, { author: ch.author, id: ch.id }, row, ch.kind, parent, to)
      if (verdict === 'wait') this.waiting.add(b4a.toString(row.id, 'hex'))
      if (verdict !== true) continue
      out.push(ch)
      if (to !== undefined) parent = to
    }
    return out
  }

  /**
   * @param {{ get: Tx['get'] }} db
   */
  #scopeCtx (db) {
    const space = this.space.key
    return { state: this.space.state, spaceHex: b4a.toString(space, 'hex'), parentOf: scoped.parentReader(this.space.types, (id) => db.get('@hg/records', { space, id }), b4a.toString(space, 'hex')) }
  }

  // Applies the allowed changes among `changes` to `row`. Returns
  // { deleted } if the row was deleted (or, for a new row, must not be
  // inserted), { edited: true } if an edit became its latest version, else
  // null (both are changes reads see).
  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   * @param {ChangeRow[]} changes
   * @param {Uint8Array[]} clears
   * @param {boolean} [fresh]
   * @returns {Promise<{ deleted: Deletion } | { edited: true, deleted?: undefined } | null>}
   */
  async #settle (tx, row, changes, clears, fresh = false) {
    const state = this.space.state
    const allowed = scoped.isScoped(this.space.types, row.type) ? await this.scopedAllowed(tx, row, changes) : changes.filter((ch) => gate.mayChange(this.space.types, ch, row, state))
    let del = null
    for (const ch of allowed) if (ch.kind === enc.DELETE && (!del || compare(ch, del) > 0)) del = ch
    if (del) {
      if (!fresh) {
        await tx.delete('@hg/records', { space: row.space, id: row.id })
        this.#account(row, row.ix, [])
      }
      clears.push(row.id)
      const all = await tx.find('@hg/changes', { gte: { space: row.space, target: row.id }, lte: { space: row.space, target: row.id } }).toArray()
      for (const ch of all) if (ch.kind === enc.EDIT) clears.push(ch.id)
      return { deleted: byAuthor(del) }
    }
    let best = null
    for (const ch of allowed) if (!best || compare(ch, best) > 0) best = ch
    if (best && compare(best, { stamp: row.vstamp, device: row.vdevice }) > 0) {
      let values = null
      try { values = this.space.types.has(row.type) ? this.space.types.decode(row.type, best.fields, best.links) : null } catch {}
      row.vstamp = best.stamp
      row.vdevice = best.device
      row.fields = best.fields
      row.links = best.links
      const before = row.ix
      row.ix = await this.#ix(tx, row, values)
      row.flags = (row.flags | FLAGS.EDITED) & ~FLAGS.DROPPED // the edit's content is here
      if (!fresh) {
        await tx.insert('@hg/records', row)
        this.#account(row, before, row.ix)
      }
      return { edited: true }
    }
    return null
  }

  /**
   * @param {Tx} tx
   * @param {RecordRow} gone
   */
  async #regroup (tx, gone) {
    const key = { space: gone.space, type: gone.type, target: gone.target, author: gone.author }
    const rows = await tx.find('@hg/one-per-member', { gte: key, lte: key }).toArray()
    let best = null
    for (const r of rows) if (!b4a.equals(r.id, gone.id) && (!best || compare(r, best) > 0)) best = r
    for (const r of rows) {
      if (b4a.equals(r.id, gone.id)) continue
      const superseded = r !== best
      if (!!(r.flags & FLAGS.SUPERSEDED) === superseded) continue
      r.flags ^= FLAGS.SUPERSEDED
      await tx.insert('@hg/records', r)
    }
  }

  // Of a member's records of a one-per-member type for one target, only the
  // latest counts.
  /**
   * @param {Tx} tx
   * @param {RecordRow} row
   */
  async #onePerMember (tx, row) {
    const key = { space: row.space, type: row.type, target: row.target, author: row.author }
    for (const other of await tx.find('@hg/one-per-member', { gte: key, lte: key }).toArray()) {
      if (b4a.equals(other.id, row.id)) continue
      if (other.flags & FLAGS.SUPERSEDED) continue
      if (compare({ stamp: row.stamp, device: row.device }, { stamp: other.stamp, device: other.device }) > 0) {
        other.flags |= FLAGS.SUPERSEDED
        await tx.insert('@hg/records', other)
      } else {
        row.flags |= FLAGS.SUPERSEDED
      }
    }
  }


  // Drops the content of `rows` (chosen by the space, oldest first): their
  // rows stay (counts, links, tags and edits are unchanged), flagged DROPPED,
  // without fields; their blocks are cleared. Only below a log's `indexed`,
  // so downloads (which start there) never fetch them again. Returns
  // { logs, bytes }: the logs touched and the bytes of blocks dropped.
  /**
   * @param {{ space: Uint8Array, id: Uint8Array }[]} rows
   * @returns {Promise<{ logs: HeldLog[], bytes: number }>}
   */
  async drop (rows) {
    /** @type {Uint8Array[]} */
    const clears = []
    const touched = new Set()
    let dropped = 0
    if (this.closed) return { logs: [], bytes: 0 }
    await this.#tx(async (tx) => {
      for (const r of rows) {
        const row = await tx.get('@hg/records', { space: r.space, id: r.id })
        if (!row || (row.flags & FLAGS.DROPPED)) continue
        const log = this.space.logOf(row.log)
        if (!log || log.own || row.seq >= log.indexed) continue
        const bytes = await this.space.directory.get(log, row.seq, { wait: false })
        row.fields = EMPTY
        row.flags = (row.flags | FLAGS.DROPPED) & ~FLAGS.READ
        await tx.insert('@hg/records', row)
        if (!bytes) continue // an edited record whose first version went already
        log.dropped += bytes.byteLength
        log.droppedBlocks++
        dropped += bytes.byteLength
        clears.push(row.id)
        touched.add(log)
      }
      for (const log of touched) this.dirty.add(log)
    })
    for (const id of clears) await this.space.clear(id, { dropped: true })
    return { logs: [...touched], bytes: dropped }
  }

  // A dropped record's content is back (fetched for a read, or to hold
  // everything again): `fields` are its current version's, `size` the bytes
  // of its block fetched again (0: taken from its latest edit). The row, or
  // null if it isn't a dropped one any more.
  /**
   * @param {Uint8Array} id
   * @param {Uint8Array} fields
   * @param {{ read?: boolean, size?: number }} [opts]
   * @returns {Promise<RecordRow | null>}
   */
  async restore (id, fields, { read = true, size = 0 } = {}) {
    let out = null
    if (this.closed) return null
    await this.#tx(async (tx) => {
      const row = await tx.get('@hg/records', { space: this.space.key, id })
      if (!row || !(row.flags & FLAGS.DROPPED)) return
      row.fields = fields
      row.flags = (row.flags & ~FLAGS.DROPPED) | (read ? FLAGS.READ : 0)
      await tx.insert('@hg/records', row)
      const log = this.space.logOf(row.log)
      if (log && size) {
        log.dropped = Math.max(0, log.dropped - size)
        log.droppedBlocks = Math.max(0, log.droppedBlocks - 1)
        this.dirty.add(log)
      }
      out = row
    })
    return out
  }

  close () {
    this.closed = true
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
  }
}

/**
 * @param {number} flags
 * @param {import('../decisions/state.js').Moderation} m
 */
function modFlags (flags, m) {
  flags &= ~(FLAGS.HIDDEN | FLAGS.FLAGGED)
  if (m.hidden) flags |= FLAGS.HIDDEN
  if (m.flagged) flags |= FLAGS.FLAGGED
  return flags
}

// A log's counters, kept with the index's own settings (the `log` schema is
// compact and can't grow): how much content was dropped from it,
// and what its rows' index entries cost (`ix`);
// its length, size and header's admission code (`len`, `size`, `adm`), so it
// opens closed, and what was handed to helpers (`hand`, `to`: lib/helpers.js).
/**
 * @param {{ key: Uint8Array }} space
 * @param {HeldLog} log
 */
function droppedRow (space, log) {
  const name = droppedName(space.key, log.key)
  return { name, value: b4a.from(JSON.stringify({ bytes: log.dropped, blocks: log.droppedBlocks, ix: log.ixBytes || 0, from: log.from, act: log.act, len: log.length, size: log.byteLength, adm: log.admitted, hand: log.handed, to: log.handedTo })) }
}

// Records the write limit never refuses (they still take their place in the
// log): deletes (taking one's own record down is always allowed), grants and
// key links, prekeys and resent keys (a private space's keys) and device removals.
const UNLIMITED = new Set(['hg/grant', 'hg/key-link', 'hg/device-remove', 'hg/prekey', 'hg/resent'])
/**
 * @param {Uint8Array} bytes
 */
function unlimited (bytes) {
  try {
    const r = enc.decodeRecord(bytes)
    return r.kind === enc.DELETE || UNLIMITED.has(r.type)
  } catch {
    return false
  }
}

// A record block's stamp (activity entries); WIPED for one that doesn't
// decode (no stamp anyone can read).
/**
 * @param {Uint8Array} bytes
 * @returns {number}
 */
function stampOf (bytes) {
  try { return enc.decodeRecord(bytes).stamp } catch { return WIPED }
}

/**
 * @param {Iterable<number>} set
 */
function lowest (set) {
  let min = Infinity
  for (const n of set) if (n < min) min = n
  return min
}

/** @param {Uint8Array} space @param {Uint8Array} log */
const droppedName = (space, log) => `dropped:${b4a.toString(space, 'hex')}:${b4a.toString(log, 'hex')}`

/**
 * @param {{ key: Uint8Array }} space
 * @param {HeldLog} log
 * @param {number} indexed
 */
function logRow (space, log, indexed) {
  return { space: space.key, log: log.key, identity: log.identity, device: log.device, indexed, cut: log.cut, refused: false }
}

module.exports = { WriteQueue, Indexer, FLAGS, ixKeys, tagKey, droppedName, droppedRow }
