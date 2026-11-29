import { drag, expect, firstBuiltinPicture, record, screen, start, statValue, test, workspace } from './game-test'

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
