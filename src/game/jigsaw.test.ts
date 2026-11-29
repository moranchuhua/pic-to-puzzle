import { expect, it } from 'vitest'
import { makePieces } from './rules'
import { scatter, shapesFor, trace } from './jigsaw'

it('rebuilds complementary tabs with straight edges outside the curved connectors', () => {
  const grid = { rows: 3, cols: 4 }
  const pieces = makePieces(107, 89, grid)
  const shapes = shapesFor(107, 89, grid)
  expect(shapesFor(107, 89, grid)).toEqual(shapes)
  const absolute = (id: number, side: number, reverse = false) => {
    const { targetX, targetY } = pieces[id]
    const translate = ({ x, y }: { x: number; y: number }) =>
      [Number((x + targetX).toFixed(8)), Number((y + targetY).toFixed(8))]
    const segments = shapes[id].sides[side].slice()
    return (reverse ? segments.reverse() : segments).map(({ start, end, controls }) =>
      (reverse ? [end, ...controls?.slice().reverse() ?? [], start] :
        [start, ...controls ?? [], end]).map(translate))
  }
  for (const { id, row, col } of pieces) {
    if (!row) expect(shapes[id].sides[0]).toHaveLength(1)
    if (!col) expect(shapes[id].sides[3]).toHaveLength(1)
    if (row === grid.rows - 1) expect(shapes[id].sides[2]).toHaveLength(1)
    else expect(absolute(id, 2, true)).toEqual(absolute(id + grid.cols, 0))
    if (col === grid.cols - 1) expect(shapes[id].sides[1]).toHaveLength(1)
    else expect(absolute(id, 1)).toEqual(absolute(id + 1, 3, true))
    for (const [sideIndex, side] of shapes[id].sides.entries()) {
      expect(side.map(segment => Boolean(segment.controls))).toEqual(
        side.length === 1 ? [false] : [false, true, true, true, false],
      )
      const axis = sideIndex % 2 === 0 ? 'y' : 'x'
      const first = side[0]
      const last = side[side.length - 1]
      expect(first.end[axis]).toBe(first.start[axis])
      expect(last.start[axis]).toBe(first.start[axis])
      expect(last.end[axis]).toBe(first.start[axis])
    }
    for (const [i, segment] of shapes[id].segments.entries()) {
      expect(segment.end).toEqual(shapes[id].segments[(i + 1) % shapes[id].segments.length].start)
    }
  }
  let curves = 0, closed = false
  trace({
    moveTo() {}, lineTo() {}, closePath() { closed = true },
    bezierCurveTo(...values: number[]) {
      expect(values.every(Number.isFinite)).toBe(true)
      curves++
    },
  }, shapes[0].segments)
  expect(curves).toBe(6)
  expect(closed).toBe(true)
})

it.each([{ rows: 2, cols: 2 }, { rows: 20, cols: 20 }])(
  'scatters a $rows × $cols grid around all four sides with clearance for protrusions',
  grid => {
    const width = 297, height = 163
    const pieces = makePieces(width, height, grid)
    if (pieces.length > 4) pieces[0].locked = true
    const arranged = scatter(pieces, width, height, grid, () => .3)
    if (pieces[0].locked) expect(arranged[0]).toBe(pieces[0])
    const shapes = shapesFor(width, height, grid)
    const bounds = arranged.filter(p => !p.locked).map(p => {
      const b = shapes[p.id].bounds
      return { left: p.x + b.left, right: p.x + b.right, top: p.y + b.top, bottom: p.y + b.bottom }
    })
    expect(shapes.some(s => s.bounds.left < 0)).toBe(true)
    expect(bounds.some(b => b.right < 0)).toBe(true)
    expect(bounds.some(b => b.left > width)).toBe(true)
    expect(bounds.some(b => b.bottom < 0)).toBe(true)
    expect(bounds.some(b => b.top > height)).toBe(true)
    let minClearance = Infinity
    for (const [i, a] of bounds.entries()) {
      expect(a.right < 0 || a.left > width || a.bottom < 0 || a.top > height).toBe(true)
      for (let j = i + 1; j < bounds.length; j++) {
        const b = bounds[j]
        minClearance = Math.min(minClearance, Math.max(
          b.left - a.right, a.left - b.right, b.top - a.bottom, a.top - b.bottom,
        ))
      }
    }
    expect(minClearance).toBeGreaterThan(3.99)
  },
)
