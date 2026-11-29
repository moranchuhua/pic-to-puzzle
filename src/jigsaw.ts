import { makePieces } from './game'
import type { Grid, Piece, Point } from './game'

export type Bounds = { left: number; top: number; right: number; bottom: number }
type Segment = { start: Point; end: Point; controls?: [Point, Point] }
type Trace = Pick<CanvasRenderingContext2D, 'moveTo' | 'lineTo' | 'bezierCurveTo' | 'closePath'>

const point = (x: number, y: number): Point => ({ x, y })

// 共享边统一按从左到右或从上到下生成。沿碎片外圈反向描边时，段顺序和控制点也要反转。
export function edge(start: Point, end: Point, depth: number, reverse = false): Segment[] {
  const dx = end.x - start.x
  const dy = end.y - start.y
  const length = Math.hypot(dx, dy)
  const at = (along: number, across: number) => point(
    start.x + along * dx - across * depth * dy / length,
    start.y + along * dy + across * depth * dx / length,
  )
  const tabStart = at(.40, 0)
  const tabEnd = at(.60, 0)
  // 接口两侧沿格线直走，曲线首尾的切线也沿格线，避免接缝处出现折角。
  const segments: Segment[] = depth === 0 ? [{ start, end }] : [
    { start, end: tabStart },
    { start: tabStart, controls: [at(.49, 0), at(.29, .17)], end: at(.35, .60) },
    { start: at(.35, .60), controls: [at(.39, 1.12), at(.61, 1.12)], end: at(.65, .60) },
    { start: at(.65, .60), controls: [at(.71, .17), at(.51, 0)], end: tabEnd },
    { start: tabEnd, end },
  ]
  return reverse ? segments.reverse().map(s => ({
    start: s.end, end: s.start,
    controls: s.controls && [s.controls[1], s.controls[0]],
  })) : segments
}

export function shapesFor(width: number, height: number, grid: Grid) {
  const pieces = makePieces(width, height, grid)
  return pieces.map(p => {
    const { id, row, col, width: w, height: h } = p
    // 由边界索引决定凹凸方向，用两侧格子的短边限制深度。外框没有相邻格，深度为零。
    const horizontal = (boundary: number, neighbor: Piece | undefined) =>
      neighbor ? Math.min(w, h, neighbor.height) * .24 * ((boundary * 13 + col * 7) % 2 ? 1 : -1) : 0
    const vertical = (boundary: number, neighbor: Piece | undefined) =>
      neighbor ? Math.min(h, w, neighbor.width) * .24 * ((row * 7 + boundary * 11 + 1) % 2 ? 1 : -1) : 0
    const sides = [
      edge(point(0, 0), point(w, 0), horizontal(row, pieces[id - grid.cols])),
      edge(point(w, 0), point(w, h), vertical(col + 1, col + 1 < grid.cols ? pieces[id + 1] : undefined)),
      edge(point(0, h), point(w, h), horizontal(row + 1, pieces[id + grid.cols]), true),
      edge(point(0, 0), point(0, h), vertical(col, col > 0 ? pieces[id - 1] : undefined), true),
    ]
    const segments = sides.flat()
    // 贝塞尔曲线落在端点和控制点构成的凸包内，可用这些点计算保守的包围盒。
    const bounds = segments.reduce<Bounds>((box, s) => {
      for (const { x, y } of [s.start, s.end, ...s.controls ?? []]) {
        box.left = Math.min(box.left, x)
        box.top = Math.min(box.top, y)
        box.right = Math.max(box.right, x)
        box.bottom = Math.max(box.bottom, y)
      }
      return box
    }, { left: 0, top: 0, right: w, bottom: h })
    return { sides, segments, bounds }
  })
}

export function trace(ctx: Trace, segments: Segment[]) {
  ctx.moveTo(segments[0].start.x, segments[0].start.y)
  for (const { end, controls } of segments) {
    if (controls) ctx.bezierCurveTo(controls[0].x, controls[0].y, controls[1].x, controls[1].y, end.x, end.y)
    else ctx.lineTo(end.x, end.y)
  }
  ctx.closePath()
}

export function scatter(pieces: Piece[], width: number, height: number, grid: Grid, random = Math.random) {
  const shapes = shapesFor(width, height, grid)
  const loose = pieces.filter(p => !p.locked)
  for (let i = loose.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[loose[i], loose[j]] = [loose[j], loose[i]]
  }
  const spacing = Math.max(4, Math.min(width / grid.cols, height / grid.rows) * .18)
  const cellWidth = Math.max(...shapes.map(s => s.bounds.right - s.bounds.left)) + spacing
  const cellHeight = Math.max(...shapes.map(s => s.bounds.bottom - s.bounds.top)) + spacing
  // 两侧交替填充，按列向外排。用包围盒偏移对齐每块碎片的实际轮廓。
  const rows = Math.max(1, Math.min(Math.ceil(loose.length / 2), Math.round(Math.max(height / cellHeight,
    Math.sqrt(loose.length * cellWidth / cellHeight / 3)))))
  const positions = new Map(loose.map((p, index) => {
    const side = index % 2
    const column = Math.floor(index / 2 / rows)
    const row = Math.floor(index / 2) % rows
    const box = shapes[p.id].bounds
    const left = side ? width + spacing + column * cellWidth : -spacing - (column + 1) * cellWidth
    return [p.id, { x: left - box.left + spacing / 2,
      y: (height - rows * cellHeight) / 2 + row * cellHeight - box.top + spacing / 2 }]
  }))
  return pieces.map(p => p.locked ? p : { ...p, ...positions.get(p.id) })
}
