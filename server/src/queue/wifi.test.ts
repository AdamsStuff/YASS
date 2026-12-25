import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, it } from 'node:test'

import { parseWifi, WifiStore } from './wifi.js'

describe('wifi', () => {
  it('is remembered across a restart, and forgotten when cleared', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'yass-wifi-'))
    try {
      const path = join(dir, 'config', 'wifi.json')
      const store = await WifiStore.open(path)
      assert.equal(store.value, null)
      await store.set({ name: 'Home', password: 'long enough' })
      assert.deepEqual((await WifiStore.open(path)).value, { name: 'Home', password: 'long enough' })
      await store.set(null)
      assert.equal((await WifiStore.open(path)).value, null)
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  })

  it('takes only what a phone could join', () => {
    assert.ok(parseWifi({ name: 'Café', password: '' }))
    assert.equal(parseWifi({ name: '', password: 'long enough' }), null)
    assert.equal(parseWifi({ name: 'Home', password: 'short' }), null)
    assert.equal(parseWifi({ name: 'é'.repeat(17), password: '' }), null)
    assert.equal(parseWifi({ name: 'Home' }), null)
  })
})
