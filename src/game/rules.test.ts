import { describe, expect, it } from 'vitest'
import { dropPiece, recommend, toScreen, toWorld, validGrid } from './rules'
import { sampleGame } from './test-fixture'

describe('grid and movement', () => {
  it('covers the image with adjoining integer boundaries', () => {
    const game = sampleGame()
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
    const p = sampleGame().pieces[0]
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
})
