import { Buffer } from 'node:buffer'
import { open, unlink } from 'node:fs/promises'
import type { Response } from '@playwright/test'
import {
  canvasImage, drag, expect, firstBuiltinPicture, record, selectGrid, start, statValue, test, workspace,
} from './game-test'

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
  await expect(picture.getByText(name, { exact: true })).toHaveCSS('text-align', 'center')
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await picture.click()
  const settings = page.getByRole('dialog', { name: '设置拼图' })
  await expect(settings.getByRole('img', { name: '完整图片预览' })).toBeVisible()
  await expect(settings.getByText(name, { exact: true })).toHaveCSS('text-align', 'center')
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
    const matchesImage = '**/media/puzzles/*'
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
    await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeEnabled()
    expect((await record(page)).pieces).toEqual(before.pieces)
    await page.unroute(matchesImage)

    await openGallery()
    await picture.click()
    await settings.getByRole('button', { name: '取消' }).click()
    await expect(settings).toBeHidden()
    await expect(page.getByRole('button', { name: '暂停', exact: true })).toBeEnabled()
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

test.describe('built-in picture preparation', () => {
  test.use({ serviceWorkers: 'block', hasTouch: true })

  test('loads small thumbnails and keeps difficulty edits made before the original arrives', async ({ page }) => {
    const originals: string[] = []
    const thumbnails: Response[] = []
    page.on('request', request => {
      const { pathname } = new URL(request.url())
      if (pathname.startsWith('/media/puzzles/')) originals.push(pathname)
    })
    page.on('response', response => {
      if (/\/assets\/puzzle-thumbnail-[^/]+\.webp$/.test(response.url())) thumbnails.push(response)
    })
    let releaseOriginal = () => {}
    const originalGate = new Promise<void>(resolve => { releaseOriginal = resolve })
    await page.route('**/media/puzzles/miku.jpg', async route => {
      await originalGate
      await route.continue()
    })

    try {
      await page.setViewportSize({ width: 320, height: 640 })
      await page.goto('/')
      await page.getByRole('button', { name: '选择内置图片' }).press('Enter')
      const gallery = page.getByRole('dialog', { name: '选择内置图片' })
      const images = gallery.locator('img')
      await expect(images).toHaveCount(2)
      await expect.poll(() => images.evaluateAll(elements => elements.map(image =>
        image instanceof HTMLImageElement ? Math.max(image.naturalWidth, image.naturalHeight) : 0,
      ))).toEqual([320, 320])
      expect(originals).toEqual([])
      expect(thumbnails).toHaveLength(2)
      for (const thumbnail of thumbnails) expect((await thumbnail.body()).byteLength).toBeLessThanOrEqual(64 * 1024)

      const picture = gallery.getByRole('button', { name: 'miku', exact: true })
      const thumbnailUrl = await picture.locator('img').getAttribute('src')
      await picture.press('Enter')
      const settings = page.getByRole('dialog', { name: '设置拼图' })
      const preview = settings.getByRole('img', { name: '完整图片预览' })
      await expect(preview).toHaveAttribute('src', thumbnailUrl ?? '')
      await expect(settings.getByRole('button', { name: '正在准备图片…' })).toBeDisabled()
      await expect.poll(() => originals).toEqual(['/media/puzzles/miku.jpg'])
      await selectGrid(page, '3', '4')
      await expect(settings.getByText('3 行 × 4 列 · 共 12 块')).toBeVisible()

      releaseOriginal()
      const begin = settings.getByRole('button', { name: '开始拼图' })
      await expect(begin).toBeEnabled()
      await expect(preview).toHaveAttribute('src', /^blob:/)
      await expect(settings.getByRole('textbox', { name: '行数' })).toHaveValue('3')
      await expect(settings.getByRole('textbox', { name: '列数' })).toHaveValue('4')
      await begin.click()
      expect(await record(page)).toMatchObject({ name: 'miku', rows: 3, cols: 4, width: 1800, height: 1271 })
    } finally {
      releaseOriginal()
    }
  })

  test('cancels the original download by touch', async ({ page }) => {
    let releaseOriginal = () => {}
    const originalGate = new Promise<void>(resolve => { releaseOriginal = resolve })
    await page.route('**/media/puzzles/gundam.jpg', async route => {
      await originalGate
      await route.abort()
    })
    try {
      await page.goto('/')
      await page.setViewportSize({ width: 320, height: 640 })
      const original = page.waitForEvent('requestfailed', request => request.url().endsWith('/media/puzzles/gundam.jpg'))
      const open = page.getByRole('button', { name: '选择内置图片' })
      await open.tap()
      const gallery = page.getByRole('dialog', { name: '选择内置图片' })
      await firstBuiltinPicture(gallery).tap()
      const settings = page.getByRole('dialog', { name: '设置拼图' })
      await expect(settings.getByRole('button', { name: '正在准备图片…' })).toBeDisabled()
      await settings.getByRole('button', { name: '取消' }).tap()
      expect((await original).failure()?.errorText).toBe('net::ERR_ABORTED')
      await expect(settings).toBeHidden()
      await expect(open).toBeEnabled()
      await expect(page.getByRole('alert')).toHaveCount(0)
    } finally {
      releaseOriginal()
    }
  })

  test('ignores a late PNG conversion after cancelling with Escape', async ({ page }) => {
    await page.goto('/')
    await page.evaluate(() => {
      const toBlob = HTMLCanvasElement.prototype.toBlob
      HTMLCanvasElement.prototype.toBlob = function (callback, ...args) {
        HTMLCanvasElement.prototype.toBlob = toBlob
        toBlob.call(this, blob => {
          document.addEventListener('release-working-picture', () => callback(blob), { once: true })
          document.documentElement.dataset.workingPictureHeld = 'true'
        }, ...args)
      }
    })
    const open = page.getByRole('button', { name: '选择内置图片' })
    const gallery = page.getByRole('dialog', { name: '选择内置图片' })
    const settings = page.getByRole('dialog', { name: '设置拼图' })
    await open.click()
    await firstBuiltinPicture(gallery).click()
    await expect(settings.getByRole('button', { name: '正在准备图片…' })).toBeDisabled()
    await expect(page.locator('html')).toHaveAttribute('data-working-picture-held', 'true')
    await page.keyboard.press('Escape')
    await expect(settings).toBeHidden()
    await expect(open).toBeEnabled()

    const decoded = await page.evaluate(async () => {
      const createObjectURL = URL.createObjectURL
      let count = 0
      URL.createObjectURL = blob => { count++; return createObjectURL(blob) }
      try {
        document.dispatchEvent(new Event('release-working-picture'))
        await new Promise<void>(resolve => requestAnimationFrame(() => resolve()))
        return count
      } finally {
        URL.createObjectURL = createObjectURL
      }
    })
    expect(decoded).toBe(0)
    await open.click()
    await gallery.getByRole('button', { name: 'miku', exact: true }).click()
    await expect(settings.getByRole('button', { name: '开始拼图' })).toBeEnabled()
    await expect(settings.getByText('miku', { exact: true })).toBeVisible()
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
