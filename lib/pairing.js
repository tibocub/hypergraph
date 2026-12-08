// Join by code: blind-pairing (Holepunch's pairing library)
// over the instance's own swarm. A device already in shows a code; the new
// device, opened with it, sends its device key and name, and receives the
// identity and its recovery phrase in blind-pairing's reply, which is
// encrypted to it, with the personal space's key and encryption key. It then
// proves itself from the phrase, as a restore does. A code works once, until
// it expires. blind-pairing doesn't tell a refused candidate (it keeps
// asking), so joining has its own time limit.

const BlindPairing = require('blind-pairing')
const b4a = require('b4a')
const c = require('compact-encoding')
const crypto = require('hypercore-crypto')
const z32 = require('z32')
const safetyCatch = require('safety-catch')
const enc = require('./encodings.js')
const { HypergraphError } = require('./errors.js')

const POLL_MS = 1000 // how often each side looks on the DHT while pairing
const ADD_MS = 10 * 60 * 1000 // a code nobody used expires
const JOIN_MS = 60000
// Six digits both devices show, from the new device's key and the code: the person compares them before saying yes.
/** @param {Uint8Array} device @param {Uint8Array} invite */
const shortCode = (device, invite) => String(b4a.readUInt32LE(crypto.hash(b4a.concat([device, invite])), 0) % 1e6).padStart(6, '0')
const LINGER_MS = 5000 // the adding side stays a moment after confirming, for the reply to go out

/** @type {import('./encodings.js').StructCodec<{ device: Uint8Array, name: string }>} */
const request = enc.struct([['device', c.fixed32], ['name', c.string]])
/** @type {import('./encodings.js').StructCodec<{ identity: Uint8Array, phrase: string }>} */
const reply = enc.struct([['identity', c.fixed32], ['phrase', c.string]])

/**
 * @typedef {{ publicKey: string, name: string }} AddedDevice
 */
class Pairing {
  /**
   * @param {import('hyperswarm')} swarm
   */
  constructor (swarm) {
    this.blind = new BlindPairing(swarm, { poll: POLL_MS })
    /** @type {Set<ReturnType<typeof setTimeout>>} */
    this.timers = new Set()
    /** @type {Set<() => void>} */
    this.waiting = new Set() // resolve(null) of codes not used yet
    /** @type {(() => Promise<void>) | null} */
    this.current = null // closes the latest code's listener (a new code replaces it)
    this.closed = false
  }

  // A code for a new device. `added` resolves to { publicKey, name } once a
  // device used it, or null when it expires or the instance closes.
  // `confirm({ publicKey, name, short })` is asked when a device connects: false (or a throw) refuses it, and a
  // refused code is spent. Without it the first device to use the code is let in.
  // One code at a time (blind-pairing listens once per account): a new code
  // replaces the previous one, whose `added` resolves to null if unused.
  /**
   * @param {{ key: Uint8Array, encryptionKey: Uint8Array, identity: Uint8Array, phrase: string, timeout?: number, confirm?: (device: AddedDevice & { short: string }) => Promise<boolean> | boolean }} opts
   * @returns {Promise<{ code: string, added: Promise<AddedDevice | null> }>}
   */
  async add ({ key, encryptionKey, identity, phrase, timeout = ADD_MS, confirm }) {
    if (this.current) await this.current()
    const { invite, publicKey, discoveryKey, seed } = BlindPairing.createInvite(key)
    let used = false
    /** @type {((result: AddedDevice | null) => void) | null} */
    let done = null
    const added = /** @type {Promise<AddedDevice | null>} */ (new Promise((resolve) => { done = resolve }))
    /** @param {AddedDevice | null} result @param {number} linger */
    const finish = (result, linger) => {
      if (!done) return
      const resolve = done
      done = null
      this.waiting.delete(expire)
      clearTimeout(expiry)
      this.#later(() => member.close().catch(safetyCatch), linger)
      resolve(result)
    }
    const expire = () => finish(null, 0)
    const member = this.blind.addMember({
      discoveryKey,
      /** @param {any} candidate blind-pairing's (untyped) */
      onadd: async (candidate) => {
        const userData = candidate.open(publicKey)
        /** @type {{ device: Uint8Array, name: string } | null} */
        let req = null
        try { req = c.decode(request, userData) } catch {}
        if (used || !req) return candidate.deny()
        used = true
        if (confirm) {
          let yes = false
          try { yes = await confirm({ publicKey: z32.encode(req.device), name: req.name, short: shortCode(req.device, invite) }) } catch {}
          if (!yes) {
            candidate.deny()
            return finish(null, 0)
          }
        }
        const data = c.encode(reply, { identity, phrase })
        candidate.confirm({ key, encryptionKey, additional: { data, signature: crypto.sign(data, crypto.keyPair(seed).secretKey) } })
        finish({ publicKey: z32.encode(req.device), name: req.name }, LINGER_MS)
      }
    })
    const expiry = this.#later(expire, timeout)
    this.waiting.add(expire)
    const replace = this.current = async () => {
      if (this.current === replace) this.current = null
      finish(null, 0) // unused: resolves null; used: its reply already went out
      await member.close().catch(safetyCatch)
    }
    await member.flushed().catch(safetyCatch)
    return { code: z32.encode(invite), added }
  }

  /**
   * @param {string} code
   * @param {{ device: Uint8Array, name?: string, timeout?: number, onRequest?: (info: { short: string }) => void }} opts
   * @returns {Promise<{ identity: Uint8Array, phrase: string, key: Uint8Array, encryptionKey: Uint8Array }>}
   */
  async join (code, { device, name = '', timeout = JOIN_MS, onRequest }) {
    /** @type {Uint8Array | null} */
    let invite = null
    try {
      invite = z32.decode(code)
      BlindPairing.decodeInvite(invite)
    } catch {
      throw new HypergraphError('INVITE_INVALID', 'Not a device code')
    }
    onRequest?.({ short: shortCode(device, /** @type {Uint8Array} */ (invite)) })
    const candidate = this.blind.addCandidate({ invite, userData: c.encode(request, { device, name }), onadd: async () => {} })
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null
    const paired = await Promise.race([candidate.pairing, new Promise((resolve) => { timer = setTimeout(resolve, timeout, null) })])
    clearTimeout(timer)
    await candidate.close().catch(safetyCatch)
    if (!paired || !paired.data) {
      throw new HypergraphError('INVITE_INVALID', `No device of the account answered within ${Math.round(timeout / 1000)} s (the code may be used or expired, or the device offline)`)
    }
    const { identity, phrase } = c.decode(reply, paired.data)
    return { identity, phrase, key: paired.key, encryptionKey: paired.encryptionKey }
  }

  /**
   * @param {() => void} fn
   * @param {number} ms
   */
  #later (fn, ms) {
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      fn()
    }, ms)
    this.timers.add(timer)
    return timer
  }

  async close () {
    this.closed = true
    for (const expire of [...this.waiting]) expire()
    for (const timer of this.timers) clearTimeout(timer)
    this.timers.clear()
    await this.blind.close().catch(safetyCatch)
  }
}

module.exports = { Pairing }
