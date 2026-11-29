import { Buffer } from 'node:buffer'
import { expect, test as base } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'
import type { Game, Piece } from '../src/game/rules'

export { expect }

export const test = base.extend<{ pageErrors: void }>({
  pageErrors: [async ({ page }, use) => {
    const errors: string[] = []
    const logError = (error: Error) => { errors.push(error.message) }
    page.on('pageerror', logError)
    try {
      await use()
    } finally {
      page.off('pageerror', logError)
      expect(errors).toEqual([])
    }
  }, { auto: true }],
})

export const workspace = (page: Page) => page.getByTestId('puzzle-canvas')
export const firstBuiltinPicture = (gallery: Locator) =>
  gallery.getByRole('region', { name: '内置图片' }).getByRole('button').first()
const savedLabel = (page: Page) => page.getByRole('status').filter({ hasText: /^已保存$/ })
export const statValue = (page: Page, label: string) =>
  page.getByRole('region', { name: '游戏信息' }).getByText(label, { exact: true }).locator('..').getByRole('definition')

// 由浏览器生成可直接传给文件选择器的图片，测试可指定原图尺寸和编码格式。
export async function canvasImage(page: Page, width = 361, height = 241, format = 'png') {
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

export async function importImage(page: Page) {
  await page.getByLabel('选择图片文件').setInputFiles(await canvasImage(page))
  await expect(page.getByRole('dialog', { name: '设置拼图' })).toBeVisible()
}

export async function selectGrid(page: Page, rows: string, cols: string) {
  await page.getByText('自定义', { exact: true }).click()
  await page.getByRole('textbox', { name: '行数' }).fill(rows)
  await page.getByRole('textbox', { name: '列数' }).fill(cols)
}

export async function start(page: Page, rows = 2, cols = 2) {
  await importImage(page)
  await selectGrid(page, String(rows), String(cols))
  await page.getByRole('button', { name: '开始拼图' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  await expect(savedLabel(page)).toBeVisible()
}

// 等保存完成后读取 IndexedDB 中的快照，便于核对真正可恢复的进度。
export async function record(page: Page): Promise<Game> {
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

// 返回浏览器视口坐标。target 选择当前或归位位置，dx、dy 是相对碎片左上角的偏移。
export async function screen(page: Page, piece: Piece, target = false, dx = piece.width / 2, dy = piece.height / 2) {
  return workspace(page).evaluate((element, { piece, target, dx, dy }) => {
    const box = element.getBoundingClientRect()
    const { x, y, scale } = element.dataset
    return {
      x: box.left + Number(x) + ((target ? piece.targetX : piece.x) + dx) * Number(scale),
      y: box.top + Number(y) + ((target ? piece.targetY : piece.y) + dy) * Number(scale),
    }
  }, { piece, target, dx, dy })
}

export async function drag(page: Page, piece: Piece) {
  const start = await screen(page, piece)
  const end = await screen(page, piece, true)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  await page.mouse.move(end.x, end.y, { steps: 10 })
  await page.mouse.up()
}
