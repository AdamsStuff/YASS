/**
 * The network guests should join, if the host has said.
 *
 * Kept apart from the queue on purpose: the queue is sent to every browser that
 * opens the app, some of them through a tunnel from outside the house, and this
 * is a password. The queue only carries a number that changes when this does;
 * the details are asked for separately, and `homeOnly` decides who gets them.
 *
 * In a file of its own, readable by this user only where the system has a
 * notion of that. It is plain text all the same, which is what it is for.
 */

import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import type { Wifi } from '@shared/types.js'
import { wifiFilePath } from '../core/paths.js'

export class WifiStore {
  #path: string
  #value: Wifi | null

  constructor(path: string, value: Wifi | null = null) {
    this.#path = path
    this.#value = value
  }

  static async open(path = wifiFilePath()): Promise<WifiStore> {
    try {
      return new WifiStore(path, parseWifi(JSON.parse(await readFile(path, 'utf8'))))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.warn(`[wifi] could not read ${path}:`, error)
      }
      return new WifiStore(path)
    }
  }

  get value(): Wifi | null {
    return this.#value
  }

  /** Like the queue, a failed save is logged and tonight carries on from memory. */
  async set(value: Wifi | null): Promise<void> {
    this.#value = value
    try {
      if (value === null) return await rm(this.#path, { force: true })
      await mkdir(dirname(this.#path), { recursive: true })
      await writeFile(this.#path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 })
      // The mode above only applies to a file that wasn't there yet.
      await chmod(this.#path, 0o600)
    } catch (error) {
      console.error(`[wifi] could not save ${this.#path}:`, error)
    }
  }
}

/** Null for anything a phone couldn't join. An empty password is an open network. */
export function parseWifi(raw: unknown): Wifi | null {
  if (typeof raw !== 'object' || raw === null) return null
  const { name, password } = raw as Record<string, unknown>
  if (typeof name !== 'string' || typeof password !== 'string') return null
  if (name === '' || Buffer.byteLength(name) > 32) return null
  if (password !== '' && (password.length < 8 || password.length > 63)) return null
  return { name, password }
}
