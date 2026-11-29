import { openDB } from 'idb'
import type { DBSchema } from 'idb'
import { makePieces, validGrid } from '../game/rules'
import type { Game } from '../game/rules'
import { decode } from './image'

interface PuzzleDB extends DBSchema {
  games: { key: string; value: Game | number }
}

const key = 'latest'
const revisionKey = 'latest-revision'
let database: ReturnType<typeof openDB<PuzzleDB>> | undefined

function db() {
  database ??= new Promise<Awaited<ReturnType<typeof openDB<PuzzleDB>>>>((resolve, reject) => {
    let blocked = false
    const opening = openDB<PuzzleDB>('pic-to-puzzle', 2, {
      upgrade(instance, oldVersion) {
        if (oldVersion === 0) instance.createObjectStore('games')
      },
      blocked() {
        blocked = true
        reject(new StorageBlocked('请关闭使用旧版拼图工坊的标签页，再重新加载应用。'))
      },
      blocking() {
        // 当前连接会挡住其他标签页升级。关闭并清除缓存，后续访问时重新连接。
        void opening.then(instance => instance.close())
        if (!blocked) database = undefined
      },
      terminated() { if (!blocked) database = undefined },
    })
    opening.then(instance => {
      if (blocked) instance.close()
      else resolve(instance)
    }, reject)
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

// 校验存档结构和游戏约束。图片能否解码及实际尺寸由 load 另行验证。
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

export class SaveConflict extends Error {}
export class InvalidSave extends Error {}
export class StorageBlocked extends Error {}

// 旧版存档没有修订号，按 0 处理。没有存档也没有修订号时，从 -1 开始。
function savedRevision(revision: Game | number | undefined, hasGame: boolean) {
  return typeof revision === 'number' ? revision : hasGame ? 0 : -1
}

// 每个会话跟踪自己读到的修订号，写入和删除都在同一事务内比较并更新修订号。
export function saveSession() {
  let expected = -1

  async function commit(game?: Game) {
    const tx = (await db()).transaction('games', 'readwrite')
    // 请求失败时，事务本身也会拒绝。提前订阅，保留原始错误供 UI 处理。
    const settled = tx.done.catch(() => undefined)
    try {
      const revision = await tx.store.get(revisionKey)
      const current = savedRevision(revision, revision === undefined && (await tx.store.count(key)) > 0)
      if (current !== expected) throw new SaveConflict('存档已在其他标签页更新。')
      const next = current + 1
      if (game) await tx.store.put(game, key)
      else await tx.store.delete(key)
      await tx.store.put(next, revisionKey)
      await tx.done
      expected = next
    } catch (error) {
      try { tx.abort() } catch { /* 事务可能已由 IndexedDB 中止。 */ }
      await settled
      throw error
    }
  }

  return {
    async load() {
      const tx = (await db()).transaction('games')
      const [value, revision] = await Promise.all([tx.store.get(key), tx.store.get(revisionKey), tx.done])
      // 校验前记下修订号，损坏的存档也能按同样的并发规则删除。
      expected = savedRevision(revision, value !== undefined)
      if (value === undefined) return null
      if (!validSave(value)) throw new InvalidSave('本地存档已损坏或版本不兼容。')
      try {
        const image = await decode(value.blob)
        if (image.naturalWidth !== value.width || image.naturalHeight !== value.height) throw new Error()
        return { game: value, image }
      } catch {
        throw new InvalidSave('存档中的图片已损坏或尺寸不匹配。')
      }
    },
    write: (game: Game) => commit(game),
    remove: () => commit(),
  }
}

export type SaveStatus = 'idle' | 'pending' | 'saving' | 'saved' | 'failed' | 'conflict'

export function saveQueue(status: (value: SaveStatus) => void, write: (game: Game) => Promise<void>) {
  // pending 合并防抖期间的更新，tail 让已经入队的 IndexedDB 写入按顺序完成。
  let timer: ReturnType<typeof setTimeout> | undefined
  let pending: Game | undefined
  let revision = 0
  let tail = Promise.resolve()
  let conflicted = false
  function flush(snapshot?: Game) {
    if (conflicted) return tail
    clearTimeout(timer)
    timer = undefined
    const game = snapshot ?? pending
    if (!game) return tail
    pending = undefined
    const order = ++revision
    status('saving')
    // 较旧的写入可能在下一次排期后才完成，只有最新版本能更新界面上的保存状态。
    tail = tail.then(() => conflicted ? undefined : write(game)).then(
      () => { if (!conflicted && revision === order) status('saved') },
      error => {
        if (error instanceof SaveConflict) {
          // 当前页的快照已过期，停止后续写入，直到重新加载页面并读取最新存档。
          conflicted = true
          clearTimeout(timer)
          pending = undefined
          status('conflict')
        } else if (revision === order) status('failed')
      },
    )
    return tail
  }
  return {
    flush,
    dispose() { clearTimeout(timer) },
    schedule(game: Game) {
      if (conflicted) return
      revision++
      pending = game
      clearTimeout(timer)
      status('pending')
      timer = setTimeout(() => { void flush() }, 700)
    },
  }
}
