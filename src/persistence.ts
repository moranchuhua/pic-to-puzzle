import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { makePieces, validGrid } from './game'
import type { Game } from './game'
import { decode } from './image'

interface PuzzleDB extends DBSchema {
  games: { key: string; value: Game }
}

const key = 'latest'
let database: ReturnType<typeof openDB<PuzzleDB>> | undefined

function db() {
  database ??= openDB<PuzzleDB>('pic-to-puzzle', 1, {
    upgrade(instance) { instance.createObjectStore('games') },
  }).catch(error => {
    database = undefined
    throw error
  })
  return database
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

const integer = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value)
const number = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

export function validSave(value: unknown): value is Game {
  if (!object(value) || value.version !== 1 || !(value.blob instanceof Blob) ||
    value.blob.type !== 'image/png' || value.blob.size === 0 ||
    typeof value.name !== 'string' || !value.name.trim() ||
    !integer(value.width) || !integer(value.height) ||
    Math.min(value.width, value.height) < 20 || Math.max(value.width, value.height) > 1800 ||
    !integer(value.rows) || !integer(value.cols) ||
    !validGrid({ rows: value.rows, cols: value.cols }, value.width, value.height) ||
    (value.difficulty !== 'custom' && (!integer(value.difficulty) || value.difficulty < 0 || value.difficulty > 4)) ||
    !number(value.elapsed) || value.elapsed < 0 || !integer(value.moves) || value.moves < 0 ||
    typeof value.started !== 'boolean' || !Array.isArray(value.pieces)) return false

  // 按工作图尺寸重建网格，逐块校验 ID、裁剪区域和目标位置，避免恢复错位。
  const expected = makePieces(value.width, value.height, { rows: value.rows, cols: value.cols })
  const zValues = new Set<number>()
  let lockedCount = 0
  if (value.pieces.length !== expected.length) return false
  for (const p of expected) {
    const saved: unknown = value.pieces[p.id]
    if (!object(saved) || saved.id !== p.id || saved.row !== p.row || saved.col !== p.col ||
      saved.width !== p.width || saved.height !== p.height ||
      saved.targetX !== p.targetX || saved.targetY !== p.targetY ||
      !number(saved.x) || !number(saved.y) ||
      typeof saved.locked !== 'boolean' || !integer(saved.z) || saved.z < 0 ||
      saved.z > expected.length - 1 + value.moves || zValues.has(saved.z)) return false
    if (saved.locked) {
      if (saved.x !== p.targetX || saved.y !== p.targetY) return false
      lockedCount++
    }
    zValues.add(saved.z)
  }
  return lockedCount <= value.moves && (value.started || (value.moves === 0 && value.elapsed === 0))
}

export async function loadSave() {
  const value = await (await db()).get('games', key)
  if (value === undefined) return null
  if (!validSave(value)) throw new Error('本地存档已损坏或版本不兼容。')
  try {
    const image = await decode(value.blob)
    if (image.naturalWidth !== value.width || image.naturalHeight !== value.height) throw new Error()
  } catch {
    throw new Error('存档中的图片已损坏或尺寸不匹配。')
  }
  return value
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed'

export function saveQueue(status: (value: SaveStatus) => void, write = async (game: Game) => {
  await (await db()).put('games', game, key)
}) {
  // pending 合并防抖期间的更新，tail 让已经入队的 IndexedDB 写入按顺序完成。
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Game | undefined
  let revision = 0
  let tail = Promise.resolve()
  function flush(snapshot?: Game) {
    clearTimeout(timer)
    timer = undefined
    const game = snapshot ?? pending
    if (!game) return tail
    pending = undefined
    const order = ++revision
    status('saving')
    // 较旧的写入可能在下一次排期后才完成，只有最新版本能更新界面上的保存状态。
    tail = tail.then(() => write(game)).then(
      () => { if (revision === order) status('saved') },
      () => { if (revision === order) status('failed') },
    )
    return tail
  }
  return {
    flush,
    schedule(game: Game) {
      revision++
      pending = game
      clearTimeout(timer)
      status('pending')
      timer = setTimeout(() => { void flush() }, 700)
    },
  }
}

export async function deleteSave() {
  await (await db()).delete('games', key)
}
