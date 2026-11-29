import { describe, expect, it } from 'vitest'
import { sampleGame } from '../game/test-fixture'
import { saveQueue, validSave } from './persistence'

describe('save record', () => {
  it('accepts valid records and rejects damaged geometry, stats and IDs', () => {
    const game = sampleGame()
    expect(validSave(game)).toBe(true)
    expect(validSave({ ...game, version: 9 })).toBe(false)
    expect(validSave({ ...game, rows: 10000 })).toBe(false)
    expect(validSave({ ...game, moves: 1 })).toBe(false)
    expect(validSave({ ...game, elapsed: Infinity })).toBe(false)
    expect(validSave({ ...game, pieces: game.pieces.slice(1) })).toBe(false)
    for (const patch of [{ x: NaN }, { id: 8 }, { width: 4 }, { targetX: 1 }, { z: 1 },
      { locked: true, x: 4 }]) {
      expect(validSave({ ...game, moves: 1, started: true,
        pieces: [{ ...game.pieces[0], ...patch }, ...game.pieces.slice(1)] })).toBe(false)
    }
    expect(validSave({ ...game, moves: 1, started: true,
      pieces: [{ ...game.pieces[0], locked: true }, ...game.pieces.slice(1)] })).toBe(true)
  })

  it('writes snapshots serially after a failure', async () => {
    const states: string[] = []
    const names: string[] = []
    let release!: () => void
    const blocked = new Promise<void>(resolve => { release = resolve })
    const queue = saveQueue(state => states.push(state), async game => {
      names.push(game.name)
      if (game.name === 'old') {
        await blocked
        throw new Error('no storage')
      }
    })
    const game = sampleGame()
    const first = queue.flush({ ...game, name: 'old' })
    queue.schedule({ ...game, name: 'superseded' })
    const last = queue.flush({ ...game, name: 'latest' })
    await Promise.resolve()
    expect(names).toEqual(['old'])
    release()
    await Promise.all([first, last])
    expect(names).toEqual(['old', 'latest'])
    expect(states).toEqual(['saving', 'pending', 'saving', 'saved'])
  })
})
