import { describe, expect, it } from 'vitest'
import { dropPiece, makePieces, recommend, toScreen, toWorld, validGrid } from './game'
import type { Game } from './game'
import { saveQueue, validSave } from './persistence'
import { currentElapsed, useGame } from './store'

function sample(): Game {
  return {
    version: 1, difficulty: 'custom', blob: new Blob(['sample'], { type: 'image/png' }),
    name: 'sample.png', width: 101, height: 71, rows: 3, cols: 4,
    pieces: makePieces(101, 71, { rows: 3, cols: 4 }),
    started: false, elapsed: 0, moves: 0,
  }
}

describe('grid and movement', () => {
  it('covers the image with adjoining integer boundaries', () => {
    const game = sample()
    let area = 0
    for (const p of game.pieces) {
      area += p.width * p.height
      const right = p.col + 1 < game.cols ? game.pieces[p.id + 1].targetX : game.width
      const bottom = p.row + 1 < game.rows ? game.pieces[p.id + game.cols].targetY : game.height
      expect(p.targetX + p.width).toBe(right)
      expect(p.targetY + p.height).toBe(bottom)
    }
    expect(area).toBe(game.width * game.height)
  })

  it('limits counts and preserves each square preset on a square image', () => {
    expect(validGrid({ rows: 20, cols: 20 }, 20, 20)).toBe(true)
    for (const grid of [{ rows: 20, cols: 21 }, { rows: 21, cols: 1 }, { rows: 1, cols: 1 },
      { rows: 0, cols: 2 }, { rows: 1.5, cols: 2 }, { rows: NaN, cols: 2 }]) {
      expect(validGrid(grid, 20, 20)).toBe(false)
    }
    expect(validGrid({ rows: 20, cols: 21 }, 100, 100)).toBe(false)
    for (const size of [3, 4, 6, 10, 15]) {
      expect(recommend(size, 100, 100)).toEqual({ rows: size, cols: size })
    }
    const wide = recommend(6, 650, 230)
    expect(wide.cols).toBeGreaterThan(wide.rows)
    expect(validGrid(recommend(15, 20, 1800), 20, 1800)).toBe(true)
  })

  it('snaps only within the inclusive distance to the piece target', () => {
    const p = sample().pieces[0]
    const limit = Math.min(p.width, p.height) * .22
    expect(dropPiece(p, { x: limit, y: 0 }, 20)).toMatchObject({ x: 0, y: 0, locked: true })
    expect(dropPiece(p, { x: limit + .001, y: 0 }, 21).locked).toBe(false)
    expect(dropPiece(p, { x: p.width, y: 0 }, 22).locked).toBe(false)
  })

  it('round trips zoomed and translated coordinates', () => {
    const view = { x: -30, y: 112, scale: 1.75 }
    const world = { x: -48, y: 20 }
    expect(toWorld(toScreen(world, view), view)).toEqual(world)
  })

  it('counts completed drags only and blocks movement while paused', () => {
    const game = sample()
    useGame.getState().restore(game)
    expect(useGame.getState().beginDrag(0)).toBe(false)
    useGame.getState().drop(0, { x: 0, y: 0 })
    expect(useGame.getState().game?.moves).toBe(0)
    useGame.getState().resume()
    expect(useGame.getState().game?.started).toBe(false)
    expect(useGame.getState().beginDrag(0)).toBe(true)
    expect(useGame.getState().game?.moves).toBe(0)
    useGame.getState().drop(0, { x: 0, y: 0 })
    expect(useGame.getState().game?.moves).toBe(1)
    expect(useGame.getState().beginDrag(0)).toBe(false)
    useGame.getState().pause()
    expect(currentElapsed(useGame.getState(), performance.now() + 5000)).toBe(useGame.getState().game?.elapsed)
    expect(useGame.getState().beginDrag(1)).toBe(false)
  })
})

describe('save record', () => {
  it('accepts valid records and rejects damaged geometry, stats and IDs', () => {
    const game = sample()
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
    const game = sample()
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
