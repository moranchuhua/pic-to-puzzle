import { expect, it } from 'vitest'
import { currentElapsed, useGame } from './store'
import { sampleGame } from './test-fixture'

it('counts completed drags only and blocks movement while paused', () => {
  const game = sampleGame()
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
