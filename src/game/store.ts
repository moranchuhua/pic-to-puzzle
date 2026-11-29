import { create } from 'zustand'
import { complete, dropPiece, makePieces } from './rules'
import type { Difficulty, Game, Grid, Picture, Point } from './rules'
import { scatter } from './jigsaw'

type Session = {
  game: Game | null
  paused: boolean
  // 当前计时段的起点，使用页面内的单调时钟。暂停或完成时将这段时间计入 game.elapsed。
  since: number | null
  start: (picture: Picture, grid: Grid, difficulty: Difficulty) => void
  restore: (game: Game) => void
  beginDrag: (id: number) => boolean
  drop: (id: number, position: Point) => void
  organize: () => void
  pause: () => void
  resume: () => void
}

// 返回累计用时（毫秒），包含尚未结算的当前计时段。now 可由测试传入。
export function currentElapsed({ game, since }: Pick<Session, 'game' | 'since'>, now = performance.now()) {
  return (game?.elapsed ?? 0) + (since === null ? 0 : Math.max(0, now - since))
}

// 当前局状态与计时规则。画布在移动过程中只更新节点，落下时再提交位置。
export const useGame = create<Session>((set, get) => ({
  game: null, paused: false, since: null,
  start: ({ blob, name, width, height }, { rows, cols }, difficulty) => {
    const grid = { rows, cols }
    const pieces = scatter(makePieces(width, height, grid), width, height, grid)
    set({ game: { blob, name, width, height, ...grid, difficulty, pieces,
      version: 1, moves: 0, elapsed: 0, started: false }, paused: false, since: null })
  },
  restore: game => set({ game, paused: !complete(game), since: null }),
  beginDrag: id => {
    const { game, paused } = get()
    if (!game || paused || !game.pieces[id] || game.pieces[id].locked) return false
    // 第一次成功拿起碎片才开始计时，选图和查看棋盘的时间不计入。
    if (!game.started) set({ game: { ...game, started: true }, since: performance.now() })
    return true
  },
  drop: (id, position) => {
    const { game, paused } = get()
    if (!game?.started || paused || !game.pieces[id] || game.pieces[id].locked) return
    const z = Math.max(...game.pieces.map(p => p.z)) + 1
    const pieces = game.pieces.map(p => p.id === id ? dropPiece(p, position, z) : p)
    const done = pieces.every(p => p.locked)
    set({ game: { ...game, pieces, moves: game.moves + 1,
      elapsed: done ? currentElapsed(get()) : game.elapsed },
    ...(done && { since: null }) })
  },
  organize: () => {
    const { game, paused } = get()
    if (game && !paused && !complete(game)) {
      set({ game: { ...game, pieces: scatter(game.pieces, game.width, game.height, game) } })
    }
  },
  pause: () => {
    const { game, paused, since } = get()
    if (game && !paused && !complete(game)) {
      set({ game: since === null ? game : { ...game, elapsed: currentElapsed({ game, since }) }, paused: true, since: null })
    }
  },
  resume: () => {
    const { game, paused } = get()
    if (game && paused) set({ paused: false, since: game.started ? performance.now() : null })
  },
}))
