export type Point = { x: number; y: number }
export type View = Point & { scale: number }
export type Grid = { rows: number; cols: number }
export type Picture = { blob: Blob; name: string; width: number; height: number }
// 碎片位置和尺寸以工作图像素为单位。targetX、targetY 同时是基础裁剪区域的左上角。
export type Piece = Point & {
  id: number; row: number; col: number; width: number; height: number
  targetX: number; targetY: number; locked: boolean; z: number
}
export type Difficulty = 0 | 1 | 2 | 3 | 4 | 'custom'
export type Game = Picture & Grid & {
  version: 1; difficulty: Difficulty; pieces: Piece[]
  elapsed: number; moves: number; started: boolean
}

export const presets = [
  { label: '入门', size: 3 }, { label: '简单', size: 4 },
  { label: '普通', size: 6 }, { label: '困难', size: 10 },
  { label: '专家', size: 15 },
] as const

// 按工作图像素校验网格。行列不能超过对应边长，保证每块至少分到一个像素。
export function validGrid({ rows, cols }: Grid, width: number, height: number) {
  return Number.isInteger(rows) && Number.isInteger(cols) &&
    rows >= 1 && cols >= 1 && rows <= height && cols <= width &&
    rows * cols >= 2 && rows * cols <= 400
}

// size 是正方形图片的参考边长（以块为单位）。目标块数为 size²，实际行列随图片比例调整。
export function recommend(size: number, width: number, height: number): Grid {
  let best = { rows: 1, cols: 2 }
  let bestScore = Infinity
  for (let rows = 1; rows <= Math.min(height, 400); rows++) {
    for (let cols = 1; cols <= Math.min(width, 400 / rows); cols++) {
      if (rows * cols < 2) continue
      // 用对数衡量比例偏差，让同倍率的偏大和偏小得分相同。块数偏差的权重更高。
      const score = Math.abs(Math.log(width * rows / (height * cols))) +
        2 * Math.abs(Math.log(rows * cols / (size * size)))
      if (score < bestScore) {
        bestScore = score
        best = { rows, cols }
      }
    }
  }
  return best
}

export function makePieces(width: number, height: number, { rows, cols }: Grid): Piece[] {
  return Array.from({ length: rows * cols }, (_, id) => {
    const row = Math.floor(id / cols)
    const col = id % cols
    // 分别取相邻边界的整数坐标，末端恰好落在图片边缘，余下的像素也能被覆盖。
    const x = Math.floor(col * width / cols)
    const y = Math.floor(row * height / rows)
    return {
      id, row, col, x, y, targetX: x, targetY: y, z: id, locked: false,
      width: Math.floor((col + 1) * width / cols) - x,
      height: Math.floor((row + 1) * height / rows) - y,
    }
  })
}

// position 是碎片在工作图坐标系中的落点。吸附容差按碎片短边计算，与视图缩放无关。
export function dropPiece(piece: Piece, position: Point, z: number): Piece {
  const locked = Math.hypot(position.x - piece.targetX, position.y - piece.targetY)
    <= Math.min(piece.width, piece.height) * 0.22
  return { ...piece, ...position, z, locked, ...(locked && { x: piece.targetX, y: piece.targetY }) }
}

// 画布内的屏幕坐标与工作图坐标互转。平移和缩放只影响显示。
export const toWorld = (p: Point, view: View): Point => ({
  x: (p.x - view.x) / view.scale, y: (p.y - view.y) / view.scale,
})
export const toScreen = (p: Point, view: View): Point => ({
  x: p.x * view.scale + view.x, y: p.y * view.scale + view.y,
})
export const complete = (game: Game) => game.pieces.every(p => p.locked)
