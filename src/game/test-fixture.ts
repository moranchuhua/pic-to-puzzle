import { makePieces } from './rules'
import type { Game } from './rules'

export function sampleGame(): Game {
  return {
    version: 1, difficulty: 'custom', blob: new Blob(['sample'], { type: 'image/png' }),
    name: 'sample.png', width: 101, height: 71, rows: 3, cols: 4,
    pieces: makePieces(101, 71, { rows: 3, cols: 4 }),
    started: false, elapsed: 0, moves: 0,
  }
}
