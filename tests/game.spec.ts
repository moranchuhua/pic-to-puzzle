import { Buffer } from 'node:buffer'
import { open, unlink } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import { makePieces } from '../src/game'
import type { Game, Piece } from '../src/game'

const workspace = (page: Page) => page.getByTestId('puzzle-canvas')
const firstBuiltinPicture = (gallery: Locator) =>
  gallery.getByRole('region', { name: '内置图片' }).getByRole('button').first()
const savedLabel = (page: Page) => page.getByRole('status').filter({ hasText: /^已保存$/ })
const statValue = (page: Page, label: string) =>
  page.getByRole('region', { name: '游戏信息' }).getByText(label, { exact: true }).locator('..').getByRole('definition')
const pageErrors = new WeakMap<Page, string[]>()
test.beforeEach(({ page }) => {
  const errors: string[] = []
  pageErrors.set(page, errors)
  page.on('pageerror', error => errors.push(error.message))
})
test.afterEach(({ page }) => { expect(pageErrors.get(page)).toEqual([]) })

async function canvasImage(page: Page, width = 361, height = 241, format = 'png') {
  const mimeType = 'image/' + format
  const encoded = await page.evaluate(({ width, height, mimeType }) => {
    const c = document.createElement('canvas')
    c.width = width
    c.height = height
    const ctx = c.getContext('2d')!
    const gradient = ctx.createLinearGradient(0, 0, width, height)
    gradient.addColorStop(0, '#e48849')
    gradient.addColorStop(.38, '#efcb75')
    gradient.addColorStop(.72, '#719b79')
    gradient.addColorStop(1, '#3c666c')
    ctx.fillStyle = gradient
    ctx.fillRect(0, 0, width, height)
    ctx.fillStyle = '#fff2bc'
    ctx.beginPath()
    ctx.arc(width * .33, height * .33, height / 6, 0, 2 * Math.PI)
    ctx.fill()
    ctx.fillStyle = '#365c56'
    ctx.beginPath()
    ctx.moveTo(0, height * .87)
    ctx.lineTo(width * .33, height * .56)
    ctx.lineTo(width * .65, height * .90)
    ctx.lineTo(width * .86, height * .52)
    ctx.lineTo(width, height * .65)
    ctx.lineTo(width, height)
    ctx.lineTo(0, height)
    ctx.fill()
    return c.toDataURL(mimeType).split(',')[1]
  }, { width, height, mimeType })
  return { buffer: Buffer.from(encoded, 'base64'), name: `山色.${format === 'jpeg' ? 'jpg' : format}`, mimeType }
}

async function importImage(page: Page) {
  await page.getByLabel('选择图片文件').setInputFiles(await canvasImage(page))
  await expect(page.getByRole('dialog', { name: '设置拼图' })).toBeVisible()
}

async function selectGrid(page: Page, rows: string, cols: string) {
  await page.getByText('自定义', { exact: true }).click()
  await page.getByRole('textbox', { name: '行数' }).fill(rows)
  await page.getByRole('textbox', { name: '列数' }).fill(cols)
}

async function start(page: Page, rows = 2, cols = 2) {
  await importImage(page)
  await selectGrid(page, String(rows), String(cols))
  await page.getByRole('button', { name: '开始拼图' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  await expect(savedLabel(page)).toBeVisible()
}

async function record(page: Page): Promise<Game> {
  await expect(savedLabel(page)).toBeVisible()
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open('pic-to-puzzle')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
    try {
      return await new Promise<Game>((resolve, reject) => {
        const request = db.transaction('games').objectStore('games').get('latest')
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
    } finally {
      db.close()
    }
  })
}

async function screen(page: Page, piece: Piece, target = false, dx = piece.width / 2, dy = piece.height / 2) {
  return workspace(page).evaluate((element, { piece, target, dx, dy }) => {
    const box = element.getBoundingClientRect()
    const { x, y, scale } = element.dataset
    return {
      x: box.left + Number(x) + ((target ? piece.targetX : piece.x) + dx) * Number(scale),
      y: box.top + Number(y) + ((target ? piece.targetY : piece.y) + dy) * Number(scale),
    }
  }, { piece, target, dx, dy })
}

async function drag(page: Page, piece: Piece) {
  const start = await screen(page, piece)
  const end = await screen(page, piece, true)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  await page.mouse.up()
}

test('starts a built-in puzzle, restores it and switches to a local picture through the chooser', async ({ page }) => {
  await page.goto('/')
  const openBuiltin = page.getByRole('button', { name: '选择内置图片' })
  const gallery = page.getByRole('dialog', { name: '选择内置图片' })
  const dropzone = page.getByText('将图片拖到这里').locator('..')
  const viewport = page.viewportSize()!
  for (const size of [viewport, { width: 320, height: 640 }]) {
    await page.setViewportSize(size)
    await expect(openBuiltin).toBeVisible()
    await expect(dropzone).toHaveCSS('border-top-style', 'dashed')
    await expect(dropzone.getByRole('button', { name: '选择本机图片' })).toBeVisible()
    await expect(dropzone.getByRole('button', { name: '选择内置图片' })).toHaveCount(0)
    const buttonBox = (await openBuiltin.boundingBox())!
    const dropzoneBox = (await dropzone.boundingBox())!
    expect(buttonBox.y + buttonBox.height).toBeLessThan(dropzoneBox.y)
    expect(buttonBox.x + buttonBox.width / 2).toBeCloseTo(dropzoneBox.x + dropzoneBox.width / 2, 0)
    await expect(page.locator('main img')).toHaveCount(0)
  }
  await openBuiltin.click()
  await gallery.getByRole('button', { name: '取消' }).click()
  await expect(gallery).toBeHidden()
  await openBuiltin.press('Enter')
  await expect(gallery).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(gallery).toBeHidden()
  await page.setViewportSize(viewport)
  await openBuiltin.click()
  const picture = firstBuiltinPicture(gallery)
  const name = await picture.innerText()
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await picture.click()
  const settings = page.getByRole('dialog', { name: '设置拼图' })
  await expect(settings.getByRole('img', { name: '完整图片预览' })).toBeVisible()
  await expect(settings.getByText(name, { exact: true })).toBeVisible()
  await selectGrid(page, '2', '2')
  await settings.getByRole('button', { name: '开始拼图' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  const before = await record(page)
  expect(before).toMatchObject({ name, rows: 2, cols: 2 })

  await page.reload()
  await expect(page.getByRole('region', { name: '最近一局' })).toContainText(name)
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  await expect(page.getByText(name, { exact: true })).toBeVisible()

  await page.getByRole('button', { name: '更换图片' }).click()
  const picker = page.getByRole('dialog', { name: '更换图片' })
  await expect(picker.getByRole('button', { name: '选择内置图片' })).toBeVisible()
  await expect(picker.locator('img')).toHaveCount(0)
  const [chooser] = await Promise.all([
    page.waitForEvent('filechooser'),
    picker.getByRole('button', { name: '选择本机图片' }).click(),
  ])
  await chooser.setFiles(await canvasImage(page))
  await expect(settings.getByText('山色.png', { exact: true })).toBeVisible()
  await settings.getByRole('button', { name: '开始拼图' }).click()
  const confirmation = page.getByRole('dialog', { name: '覆盖当前游戏' })
  expect((await record(page)).pieces).toEqual(before.pieces)
  await confirmation.getByRole('button', { name: '覆盖并开始' }).click()
  expect(await record(page)).toMatchObject({ name: '山色.png', moves: 0 })
})

test.describe('replacing a local picture with a built-in picture', () => {
  test.use({ serviceWorkers: 'block' })

  test('preserves progress when cancelled or when a picture fails to load', async ({ page }) => {
    await page.goto('/')
    await start(page)
    await drag(page, (await record(page)).pieces[0])
    await expect(statValue(page, '已归位')).toHaveText('1 / 4')
    const before = await record(page)
    const changePicture = page.getByRole('button', { name: '更换图片' })
    const picker = page.getByRole('dialog', { name: '更换图片' })
    const openBuiltin = picker.getByRole('button', { name: '选择内置图片' })
    const gallery = page.getByRole('dialog', { name: '选择内置图片' })
    const picture = firstBuiltinPicture(gallery)
    const settings = page.getByRole('dialog', { name: '设置拼图' })
    const openGallery = async () => {
      await changePicture.click()
      await openBuiltin.click()
    }

    await openGallery()
    const name = await picture.innerText()
    const imageUrl = await picture.locator('img').evaluate((img: HTMLImageElement) => img.src)
    const matchesImage = (url: URL) => url.href === imageUrl
    await gallery.getByRole('button', { name: '返回' }).click()
    await expect(gallery).toBeHidden()
    await expect(openBuiltin).toBeFocused()
    await picker.getByRole('button', { name: '取消' }).click()
    await expect(picker).toBeHidden()

    await page.route(matchesImage, async route => {
      if (route.request().resourceType() === 'fetch') await route.fulfill({ status: 404 })
      else await route.continue()
    })
    await openGallery()
    await picture.click()
    await expect(page.getByRole('alert')).toContainText('无法加载内置图片')
    await expect(settings).toBeHidden()
    expect((await record(page)).pieces).toEqual(before.pieces)
    await page.unroute(matchesImage)

    await openGallery()
    await picture.click()
    await settings.getByRole('button', { name: '取消' }).click()
    await expect(settings).toBeHidden()
    await expect(statValue(page, '已归位')).toHaveText('1 / 4')
    expect((await record(page)).pieces).toEqual(before.pieces)

    await openGallery()
    await picture.click()
    await settings.getByRole('button', { name: '开始拼图' }).click()
    await page.getByRole('dialog', { name: '覆盖当前游戏' })
      .getByRole('button', { name: '覆盖并开始' }).click()
    expect(await record(page)).toMatchObject({ name, moves: 0 })
  })
})

test('imports a local image, reports invalid files and enforces custom limits', async ({ page }, info) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: '选择本机图片' })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('home.png') })
  const file = page.getByLabel('选择图片文件')
  await file.setInputFiles({ buffer: Buffer.from('text'), name: 'fake.png', mimeType: 'image/png' })
  await expect(page.getByRole('alert')).toContainText('无法识别图片格式')
  await file.setInputFiles({ buffer: Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), name: 'broken.png', mimeType: 'image/png' })
  await expect(page.getByRole('alert')).toContainText('无法解码')
  const oversizedPath = info.outputPath('large.png')
  const oversized = await open(oversizedPath, 'w')
  await oversized.truncate(60 * 1024 * 1024 + 1)
  await oversized.close()
  await file.setInputFiles(oversizedPath)
  await expect(page.getByRole('alert')).toContainText('超过 60 MiB')
  const image = await canvasImage(page)
  await file.setInputFiles([])
  await unlink(oversizedPath)
  await page.getByRole('region', { name: '图片导入' }).getByText('将图片拖到这里', { exact: false }).evaluate((element, bytes) => {
    const dataTransfer = new DataTransfer()
    dataTransfer.items.add(new File([new Uint8Array(bytes)], '拖入.png', { type: 'image/png' }))
    element.dispatchEvent(new DragEvent('drop', { dataTransfer, bubbles: true, cancelable: true }))
  }, [...image.buffer])
  await expect(page.getByRole('dialog', { name: '设置拼图' })).toBeVisible()
  await selectGrid(page, '20', '21')
  await expect(page.getByRole('button', { name: '开始拼图' })).toBeDisabled()
  await page.getByRole('textbox', { name: '列数' }).fill('20')
  await expect(page.getByText('20 行 × 20 列 · 共 400 块')).toBeVisible()
  await expect(page.getByRole('button', { name: '开始拼图' })).toBeEnabled()
  await page.screenshot({ path: info.outputPath('settings.png') })
})

test('resizes only oversized pictures and preserves the entire aspect ratio', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('button', { name: '选择本机图片' })).toBeEnabled()
  const input = page.getByLabel('选择图片文件')
  await input.setInputFiles(await canvasImage(page, 2000, 10))
  await expect(page.getByRole('alert')).toContainText('至少为 20 像素')
  await input.setInputFiles(await canvasImage(page, 2000, 1000))
  const preview = page.getByRole('img', { name: '完整图片预览' })
  await expect.poll(() => preview.evaluate(img => [
    (img as HTMLImageElement).naturalWidth, (img as HTMLImageElement).naturalHeight,
  ])).toEqual([1800, 900])
  await page.getByRole('button', { name: '开始拼图' }).click()
  const game = await record(page)
  expect([game.width, game.height]).toEqual([1800, 900])
})

test('rejects an oversized source by its header before calling the image decoder', async ({ page }) => {
  await page.addInitScript(() => {
    HTMLImageElement.prototype.decode = async () => { throw new Error('unexpected image decode') }
  })
  await page.goto('/')
  const header = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82,
    0, 0, 0, 0, 0, 0, 0, 0])
  header.writeUInt32BE(8000, 16)
  header.writeUInt32BE(6000, 20)
  await page.getByLabel('选择图片文件').setInputFiles({ name: 'large-pixels.png', mimeType: 'image/png', buffer: header })
  await expect(page.getByRole('alert')).toContainText('超过 4000 万像素')
})

test.describe('workspace without its cached modules', () => {
  test.use({ serviceWorkers: 'block' })

  test('isolates a failed board import, then reloads and restores the game', async ({ page }) => {
    const boardModule = '**/assets/Board-*.js'
    await page.route(boardModule, route => route.abort())
    await page.goto('/')
    await importImage(page)
    await selectGrid(page, '2', '2')
    await page.getByRole('button', { name: '开始拼图' }).click()
    await expect(page.getByRole('alert')).toHaveText('无法加载拼图工作区')
    await expect(page.getByRole('button', { name: '更换图片' })).toBeVisible()
    await page.unroute(boardModule)
    await page.getByRole('button', { name: '重新加载应用' }).click()
    await page.getByRole('button', { name: '继续游戏' }).click()
    await expect(workspace(page).locator('canvas')).toHaveCount(3)
  })
})

test('recovers from a blocked database upgrade and restores the legacy save with one decode', async ({ page, context }) => {
  const legacy = await context.newPage()
  await legacy.route('**/legacy-fixture', route => route.fulfill({ body: '<!doctype html>', contentType: 'text/html' }))
  await legacy.goto('/legacy-fixture')
  const width = 80, height = 60, rows = 1, cols = 2
  const image = await canvasImage(legacy, width, height)
  await legacy.evaluate(({ png, game }) => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('pic-to-puzzle', 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore('games').put({ ...game,
        blob: new Blob([Uint8Array.from(png)], { type: 'image/png' }) }, 'latest')
    }
    request.onsuccess = () => {
      window.addEventListener('close-legacy-db', () => request.result.close(), { once: true })
      resolve()
    }
    request.onerror = () => reject(request.error)
  }), { png: [...image.buffer], game: { version: 1, difficulty: 'custom', name: 'legacy.png',
    width, height, rows, cols, pieces: makePieces(width, height, { rows, cols }), started: false, elapsed: 0, moves: 0 } })
  await page.addInitScript(() => {
    const decode = HTMLImageElement.prototype.decode
    HTMLImageElement.prototype.decode = function () {
      const count = Number(document.documentElement.dataset.decodeCount ?? 0)
      document.documentElement.dataset.decodeCount = String(count + 1)
      return decode.call(this)
    }
  })
  await page.goto('/')
  await expect(page.getByRole('alert')).toContainText('请关闭使用旧版拼图工坊的标签页')
  await legacy.evaluate(() => window.dispatchEvent(new Event('close-legacy-db')))
  await page.reload()
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  await expect(page.locator('html')).toHaveAttribute('data-decode-count', '1')
  await page.getByRole('button', { name: '继续拼图' }).click()
  await page.getByRole('button', { name: '整理碎片' }).click()
  expect(await record(page)).toMatchObject({ name: 'legacy.png' })
})

for (const action of ['delete', 'replace'] as const) {
  test(`stops an old tab from writing after another tab ${action === 'delete' ? 'deletes' : 'replaces'} the save`, async ({ page, context }) => {
    await page.goto('/')
    await start(page)
    const other = await context.newPage()
    await other.goto('/')
    if (action === 'delete') {
      await other.getByRole('button', { name: '删除存档' }).click()
      await other.getByRole('dialog').getByRole('button', { name: '删除存档' }).click()
      await expect(other.getByRole('region', { name: '最近一局' })).toBeHidden()
    } else {
      await expect(other.getByRole('button', { name: '继续游戏' })).toBeVisible()
      const picture = await canvasImage(other)
      await other.getByLabel('选择图片文件').setInputFiles({ ...picture, name: 'new.png' })
      await other.getByRole('button', { name: '开始拼图' }).click()
      await other.getByRole('button', { name: '覆盖并开始' }).click()
      expect(await record(other)).toMatchObject({ name: 'new.png' })
    }
    await page.bringToFront()
    const resume = page.getByRole('button', { name: '继续拼图' })
    if (await resume.isVisible()) await resume.click()
    await page.getByRole('button', { name: '整理碎片' }).click()
    await expect(page.getByRole('status').filter({ hasText: '其他标签页已更新存档' })).toBeVisible()
    await page.getByRole('button', { name: '重新读取存档' }).click()
    await expect(page.getByRole('button', { name: '选择本机图片' })).toBeVisible()
    if (action === 'delete') await expect(page.getByRole('region', { name: '最近一局' })).toBeHidden()
    else await expect(page.getByRole('region', { name: '最近一局' })).toContainText('new.png')
  })
}

test('retries a transaction failure after completing the game', async ({ page }) => {
  await page.goto('/')
  await start(page, 1, 2)
  const game = await record(page)
  await drag(page, game.pieces[0])
  await record(page)
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (value: unknown, key?: IDBValidKey) {
      const request = put.call(this, value, key)
      if (key === 'latest-revision') {
        IDBObjectStore.prototype.put = put
        this.transaction.abort()
      }
      return request
    }
  })
  await drag(page, game.pieces[1])
  await expect(page.getByRole('heading', { name: '拼图完成' })).toBeVisible()
  await page.getByRole('button', { name: '重试保存' }).click()
  expect(await record(page)).toMatchObject({ moves: 2 })
  await page.reload()
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(page.getByRole('heading', { name: '拼图完成' })).toBeVisible()
})

test('keeps button shortcuts and completes the board with the keyboard', async ({ page }) => {
  await page.goto('/')
  await start(page)
  const game = await record(page)
  const board = workspace(page)
  const pause = page.getByRole('button', { name: '暂停', exact: true })
  await pause.focus()
  await board.hover()
  await page.keyboard.press('Space')
  await expect(page.getByRole('heading', { name: '拼图已暂停' })).toBeVisible()
  await page.keyboard.press('Space')
  await page.keyboard.press('Tab')
  await expect(board).toBeFocused()
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('Escape')
  await expect(statValue(page, '移动次数')).toHaveText('0')

  for (const piece of game.pieces) {
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    const step = Math.max(1, Math.floor(Math.min(piece.width, piece.height) * .15))
    const x = Math.round((piece.targetX - Math.round(piece.x)) / step)
    const y = Math.round((piece.targetY - Math.round(piece.y)) / step)
    for (const [count, key] of [[x, x < 0 ? 'ArrowLeft' : 'ArrowRight'], [y, y < 0 ? 'ArrowUp' : 'ArrowDown']] as const) {
      for (let i = Math.abs(count); i > 0; i -= i >= 5 ? 5 : 1) {
        await page.keyboard.press(i >= 5 ? `Shift+${key}` : key)
      }
    }
    await page.keyboard.press('Enter')
  }
  await expect(page.getByRole('heading', { name: '拼图完成' })).toBeVisible()
  expect(await record(page)).toMatchObject({ moves: 4 })
})

test('keeps the canvas and zoom controls usable in short landscape and narrow portrait', async ({ page }) => {
  await page.setViewportSize({ width: 667, height: 375 })
  await page.goto('/')
  await start(page)
  const zoom = page.getByRole('button', { name: '适应窗口' })
  await expect(zoom).toBeInViewport({ ratio: 1 })
  expect((await workspace(page).boundingBox())?.height).toBeGreaterThan(140)
  await page.setViewportSize({ width: 320, height: 568 })
  await expect(zoom).toBeInViewport({ ratio: 1 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  await zoom.click()
})

test('organizes loose pieces and confirms replacing the picture without losing the old round early', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await drag(page, (await record(page)).pieces[0])
  const before = await record(page)
  await page.getByRole('button', { name: '整理碎片' }).click()
  const after = await record(page)
  expect(after.moves).toBe(1)
  expect(after.pieces[0]).toEqual(before.pieces[0])
  const looseSides = after.pieces.slice(1).map(p => {
    if (p.x + p.width < 0) return 'left'
    if (p.x > after.width) return 'right'
    if (p.y + p.height < 0) return 'top'
    if (p.y > after.height) return 'bottom'
    throw new Error('Organized piece is still inside the board')
  })
  expect(new Set(looseSides).size).toBe(3)
  const input = page.getByLabel('选择图片文件')
  await input.setInputFiles(await canvasImage(page, 97, 83, 'jpeg'))
  const settings = page.getByRole('dialog', { name: '设置拼图' })
  await expect(settings.getByRole('img')).toBeVisible()
  await settings.getByRole('button', { name: '开始拼图' }).click()
  const confirmation = page.getByRole('dialog', { name: '覆盖当前游戏' })
  await confirmation.getByRole('button', { name: '取消' }).click()
  expect((await record(page)).pieces).toEqual(after.pieces)
  await settings.getByRole('button', { name: '取消' }).click()
  await input.setInputFiles(await canvasImage(page, 91, 81, 'webp'))
  await expect(settings.getByRole('img')).toBeVisible()
  await settings.getByRole('button', { name: '开始拼图' }).click()
  await confirmation.getByRole('button', { name: '覆盖并开始' }).click()
  expect(await record(page)).toMatchObject({ name: '山色.webp', width: 91, height: 81, started: false, moves: 0 })
})

test('reports an undecodable saved Blob and can delete the damaged record', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  const save = await record(page)
  await page.reload()
  await expect(page.getByRole('button', { name: '继续游戏' })).toBeVisible()
  await page.evaluate(data => new Promise<void>((resolve, reject) => {
    const request = indexedDB.open('pic-to-puzzle')
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      const tx = db.transaction('games', 'readwrite')
      tx.oncomplete = () => { db.close(); resolve() }
      tx.onerror = () => { db.close(); reject(tx.error) }
      tx.objectStore('games').put({ ...data, blob: new Blob(['broken'], { type: 'image/png' }) }, 'latest')
    }
  }), save)
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('存档中的图片已损坏')
  await page.getByRole('button', { name: '删除存档' }).click()
  await page.getByRole('dialog', { name: '删除本地存档' }).getByRole('button', { name: '删除存档' }).click()
  await expect(page.getByRole('alert')).toBeHidden()
  await page.reload()
  await expect(page.getByRole('button', { name: '选择本机图片' })).toBeEnabled()
  await expect(page.getByRole('region', { name: '最近一局' })).toBeHidden()
})

test('uses the real hit outline, counts drags, snaps and completes the puzzle', async ({ page }, info) => {
  await page.goto('/')
  await start(page)
  const { pieces } = await record(page)
  await page.screenshot({ path: info.outputPath('workbench.png') })
  const piece = pieces[1]
  const notch = await screen(page, piece, false, 3)
  await page.mouse.move(notch.x, notch.y)
  await page.mouse.down()
  await page.mouse.move(notch.x + 20, notch.y + 3, { steps: 5 })
  await page.mouse.up()
  await expect(statValue(page, '移动次数')).toHaveText('0')
  await page.getByRole('button', { name: '适应窗口' }).click()
  const center = await screen(page, pieces[0])
  await page.mouse.click(center.x, center.y)
  expect((await record(page)).started).toBe(false)
  for (const [i, p] of pieces.entries()) {
    await drag(page, p)
    await expect(statValue(page, '已归位')).toHaveText(`${i + 1} / 4`)
  }
  await expect(page.getByRole('heading', { name: '拼图完成' })).toBeVisible()
  await expect(page.getByText(/4 块 · \d\d:\d\d · 4 次移动/)).toBeVisible()
  await expect(page.getByRole('img', { name: '已完成的完整拼图' })).toBeVisible()
  expect((await record(page)).pieces.every(p => p.locked)).toBe(true)
  await page.screenshot({ path: info.outputPath('complete.png') })
  await page.getByRole('region', { name: '工作区' }).getByRole('button', { name: '更换图片' }).click()
  const picker = page.getByRole('dialog', { name: '更换图片' })
  await expect(picker.locator('img')).toHaveCount(0)
  await picker.getByRole('button', { name: '选择内置图片' }).click()
  const gallery = page.getByRole('dialog', { name: '选择内置图片' })
  await expect(firstBuiltinPicture(gallery)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(gallery).toBeHidden()
  await expect(picker).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(picker).toBeHidden()
  await page.getByRole('button', { name: '再挑战一次' }).click()
  await expect(statValue(page, '移动次数')).toHaveText('0')
})

test('pauses after backgrounding and restores the saved board in pause', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await drag(page, (await record(page)).pieces[0])
  await expect(page.getByTestId('elapsed')).not.toHaveText('00:00')
  await page.getByRole('button', { name: '暂停', exact: true }).click()
  const elapsed = await page.getByTestId('elapsed').textContent()
  const saved = await record(page)
  await page.waitForTimeout(1050)
  await expect(page.getByTestId('elapsed')).toHaveText(elapsed!)
  await page.reload()
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(page.getByRole('heading', { name: '拼图已暂停' })).toBeVisible()
  await expect(statValue(page, '已归位')).toHaveText('1 / 4')
  await expect(page.getByTestId('elapsed')).toHaveText(elapsed!)
  await page.getByRole('button', { name: '继续拼图' }).click()
  await expect(page.getByRole('heading', { name: '拼图已暂停' })).toBeHidden()
  await page.getByRole('button', { name: '修改难度' }).click()
  await page.evaluate(() => {
    const original = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState')!
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' })
    document.dispatchEvent(new Event('visibilitychange'))
    Object.defineProperty(document, 'visibilityState', original)
  })
  await page.keyboard.press('Escape')
  await expect(page.getByRole('heading', { name: '拼图已暂停' })).toBeVisible()
  expect((await record(page)).pieces).toEqual(saved.pieces)
})

test('difficulty cancellation and declined overwrite keep progress, then the new grid restores', async ({ page }) => {
  await page.goto('/')
  await start(page)
  await drag(page, (await record(page)).pieces[0])
  await expect(statValue(page, '已归位')).toHaveText('1 / 4')
  await page.getByRole('button', { name: '修改难度' }).click()
  const settings = page.getByRole('dialog', { name: '修改难度' })
  await expect(settings.getByRole('radio', { name: /自定义/ })).toBeChecked()
  await expect(settings.getByRole('textbox', { name: '行数' })).toHaveValue('2')
  await page.keyboard.press('Escape')
  await expect(settings).toBeHidden()
  await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeEnabled()
  await page.getByRole('button', { name: '修改难度' }).click()
  await settings.getByRole('textbox', { name: '列数' }).fill('3')
  await settings.getByRole('button', { name: '应用难度' }).click()
  const confirmation = page.getByRole('dialog', { name: '覆盖当前游戏' })
  await confirmation.getByRole('button', { name: '取消' }).click()
  await expect(settings).toBeVisible()
  await expect(settings.getByRole('textbox', { name: '列数' })).toHaveValue('3')
  await settings.getByRole('button', { name: '应用难度' }).click()
  await confirmation.getByRole('button', { name: '确认应用' }).click()
  await expect(statValue(page, '已归位')).toHaveText('0 / 6')
  await expect(page.getByTestId('elapsed')).toHaveText('00:00')
  expect(await record(page)).toMatchObject({ cols: 3, rows: 2, moves: 0, started: false })
  await page.reload()
  await page.getByRole('button', { name: '继续游戏' }).click()
  await expect(statValue(page, '已归位')).toHaveText('0 / 6')
  await expect(page.getByRole('heading', { name: '拼图已暂停' })).toBeVisible()
})

test('preview is button-only and both guide layers update real board pixels independently', async ({ page }, info) => {
  await page.goto('/')
  await start(page)
  const toggleGuide = page.getByRole('switch', { name: '显示参考底图' })
  const toggleOutline = page.getByRole('switch', { name: '显示拼图轮廓' })
  const opacity = page.getByRole('slider', { name: '参考底图透明度' })
  await expect(toggleGuide).toBeChecked()
  await expect(toggleOutline).toBeChecked()
  await expect(opacity).toHaveValue('20')
  await expect(opacity).toBeEnabled()
  const boardPixels = () => workspace(page).locator('canvas').first().evaluate(canvas => (canvas as HTMLCanvasElement).toDataURL())
  const both = await boardPixels()
  await toggleGuide.click()
  await expect(opacity).toBeDisabled()
  await expect(toggleOutline).toBeChecked()
  await expect.poll(boardPixels).not.toEqual(both)
  const outlinesOnly = await boardPixels()
  await toggleOutline.click()
  await expect.poll(boardPixels).not.toEqual(outlinesOnly)
  const plain = await boardPixels()
  await toggleGuide.click()
  await expect(opacity).toBeEnabled()
  await expect(toggleOutline).not.toBeChecked()
  await expect.poll(boardPixels).not.toEqual(plain)
  await toggleOutline.click()
  await expect.poll(boardPixels).toEqual(both)

  const preview = page.getByRole('dialog', { name: '完整原图' })
  await page.getByRole('heading', { name: '参考原图' }).click()
  await page.getByRole('img', { name: '参考原图缩略图' }).click()
  await expect(preview).toBeHidden()
  await page.getByRole('button', { name: '查看完整原图' }).click()
  await expect(preview).toBeVisible()
  await expect(preview.getByRole('button', { name: '关闭原图' })).toBeFocused()
  await preview.getByRole('img').click()
  await preview.getByRole('heading').click()
  await page.mouse.click(3, 3)
  await page.keyboard.press('Escape')
  await expect(preview).toBeVisible()
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await expect(preview.getByRole('button', { name: '关闭原图' })).toBeFocused()
  await page.screenshot({ path: info.outputPath('reference.png') })
  await preview.getByRole('button', { name: '关闭原图' }).click()
  await expect(preview).toBeHidden()
})

test('zoom, anchored wheel, space pan and resize preserve piece positions', async ({ page }) => {
  await page.goto('/')
  await start(page)
  const { pieces } = await record(page)
  const before = await screen(page, pieces[0])
  await page.getByRole('button', { name: '放大' }).click()
  const zoomed = await screen(page, pieces[0])
  expect(zoomed).not.toEqual(before)
  await page.getByRole('button', { name: '适应窗口' }).click()
  const cursor = await screen(page, pieces[0])
  const fittedScale = Number(await workspace(page).getAttribute('data-scale'))
  await page.mouse.move(cursor.x, cursor.y)
  await page.mouse.wheel(0, -100)
  await expect.poll(async () => Number(await workspace(page).getAttribute('data-scale'))).toBeGreaterThan(fittedScale)
  await expect.poll(async () => Math.abs((await screen(page, pieces[0])).x - cursor.x)).toBeLessThan(1)
  await workspace(page).focus()
  await page.keyboard.down('Space')
  await page.mouse.down()
  await page.mouse.move(cursor.x + 45, cursor.y + 32, { steps: 6 })
  await page.mouse.up()
  await page.keyboard.up('Space')
  expect((await screen(page, pieces[0])).x).toBeCloseTo(cursor.x + 45, 0)
  await page.setViewportSize({ width: 1130, height: 690 })
  await expect.poll(async () => Math.abs((await screen(page, pieces[0])).x - (cursor.x + 45))).toBeGreaterThan(8)
  expect((await record(page)).pieces).toEqual(pieces)
})

test.describe('tablet', () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true, deviceScaleFactor: 3 })
  test('opens the tools drawer and uses single-finger pan and piece drag', async ({ page }, info) => {
    await page.goto('/')
    await start(page)
    await page.getByRole('button', { name: '辅助工具' }).tap()
    const drawer = page.getByRole('dialog', { name: '辅助工具' })
    await expect(drawer.getByRole('switch', { name: '显示拼图轮廓' })).toBeChecked()
    await page.screenshot({ path: info.outputPath('tablet-tools.png'), scale: 'css' })
    await drawer.getByRole('button', { name: '关闭工具' }).tap()
    const box = (await workspace(page).boundingBox())!
    const density = await workspace(page).locator('canvas').first().evaluate(canvas =>
      (canvas as HTMLCanvasElement).width / canvas.getBoundingClientRect().width)
    expect(density).toBeLessThanOrEqual(2)
    const client = await page.context().newCDPSession(page)
    const swipe = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
      await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] })
      for (let i = 1; i <= 7; i++) {
        await client.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{
          x: from.x + (to.x - from.x) * i / 7, y: from.y + (to.y - from.y) * i / 7,
        }] })
      }
      await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    }
    const corner = { x: box.x + 10, y: box.y + 10 }
    const x = Number(await workspace(page).getAttribute('data-x'))
    await swipe(corner, { x: corner.x + 40, y: corner.y + 38 })
    expect(Number(await workspace(page).getAttribute('data-x'))).toBeCloseTo(x + 40, 0)
    await page.getByRole('button', { name: '适应窗口' }).tap()
    const { pieces } = await record(page)
    await swipe(await screen(page, pieces[0]), await screen(page, pieces[0], true))
    await expect(statValue(page, '已归位')).toHaveText('1 / 4')
  })
})

test('400 pieces move with real drawing isolated to the active layer', async ({ page }) => {
  await page.goto('/')
  await start(page, 20, 20)
  const { pieces } = await record(page)
  // 记录各图层的真实清屏和绘图调用，同时让原绘制流程正常执行。
  await workspace(page).locator('canvas').evaluateAll(elements => {
    const draws = elements.map(() => 0)
    const clears = elements.map(() => 0)
    const canvases = elements as HTMLCanvasElement[]
    const proto = CanvasRenderingContext2D.prototype
    const clearRect = proto.clearRect
    const drawImage = proto.drawImage
    proto.clearRect = function (...args) {
      const index = canvases.indexOf(this.canvas)
      if (index >= 0) clears[index]++
      return clearRect.call(this, ...args)
    }
    proto.drawImage = function (this: CanvasRenderingContext2D, ...args: unknown[]) {
      const index = canvases.indexOf(this.canvas)
      if (index >= 0) draws[index]++
      Reflect.apply(drawImage, this, args)
    } as typeof drawImage
    Object.assign(window, { canvasCounts: { draws, clears } })
  })
  const counts = () => page.evaluate(() => (window as unknown as {
    canvasCounts: { draws: number[]; clears: number[] }
  }).canvasCounts)
  const from = await screen(page, pieces[0])
  const to = await screen(page, pieces[0], true)
  await page.mouse.move(from.x, from.y)
  await page.mouse.down()
  const sign = to.x > from.x ? 1 : -1
  await page.mouse.move(from.x + 9 * sign, from.y)
  await expect.poll(async () => (await counts()).draws[2]).toBeGreaterThan(0)
  // 等拖起引发的一次静止层重绘完成，单独测量持续拖动阶段。
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const before = await counts()
  await page.mouse.move(to.x, to.y, { steps: 22 })
  await page.waitForTimeout(1100)
  const after = await counts()
  expect(after.clears.slice(0, 2)).toEqual(before.clears.slice(0, 2))
  expect(after.draws.slice(0, 2)).toEqual(before.draws.slice(0, 2))
  expect(after.draws[2] - before.draws[2]).toBeGreaterThan(5)
  expect(after.draws[2] - before.draws[2]).toBe(after.clears[2] - before.clears[2])
  await page.mouse.up()
  await expect(statValue(page, '已归位')).toHaveText('1 / 400')
})

test('first offline canvas load works after caching under a subdirectory with Vary', async ({ page, context }) => {
  const modules: string[] = []
  page.on('response', response => { if (/\/Board-.*\.js$/.test(response.url())) modules.push(response.url()) })
  await page.goto('/workshop/')
  await expect(page.getByText('离线资源已就绪')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  expect(modules).toEqual([])
  const cachedUrls = await page.evaluate(async () => {
    const names = await caches.keys()
    const cache = await caches.open(names.find(name => name.startsWith('pic-to-puzzle-'))!)
    return (await cache.keys()).map(request => request.url)
  })
  expect(cachedUrls.some(url => /\/workshop\/assets\/Board-.*\.js$/.test(url))).toBe(true)
  await context.setOffline(true)
  await page.reload()
  await expect(page.getByRole('heading', { name: '把图片变成拼图' })).toBeVisible()
  await start(page)
  expect(modules).toHaveLength(1)
  expect(await page.evaluate(async () => {
    const requests = (await Promise.all((await caches.keys()).map(async name => (await caches.open(name)).keys()))).flat()
    return requests.some(request => request.url.startsWith('blob:'))
  })).toBe(false)
})

test('starts a built-in puzzle offline under a subdirectory', async ({ page, context }) => {
  await page.goto('/workshop/')
  await expect(page.getByText('离线资源已就绪')).toBeVisible()
  await expect.poll(() => page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true)
  await context.setOffline(true)
  await page.reload()

  await expect(page.locator('main img')).toHaveCount(0)
  await page.getByRole('button', { name: '选择内置图片' }).click()
  const picture = firstBuiltinPicture(page.getByRole('dialog', { name: '选择内置图片' }))
  const name = await picture.innerText()
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await picture.click()
  await expect(page.getByRole('dialog', { name: '设置拼图' })).toBeVisible()
  await page.getByRole('button', { name: '开始拼图' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  expect(await record(page)).toMatchObject({ name })
})
