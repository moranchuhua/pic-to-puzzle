import { Buffer } from 'node:buffer'
import { open, unlink } from 'node:fs/promises'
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
