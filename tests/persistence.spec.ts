import { makePieces } from '../src/game/rules'
import { canvasImage, drag, expect, record, start, statValue, test, workspace } from './game-test'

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
