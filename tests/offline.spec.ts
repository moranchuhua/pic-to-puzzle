import { expect, firstBuiltinPicture, importImage, record, selectGrid, start, test, workspace } from './game-test'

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
  const mediaPaths = ['/workshop/media/favicon.svg', '/workshop/media/puzzles/gundam.jpg', '/workshop/media/puzzles/miku.jpg']
  const missingMedia = await page.evaluate(async paths => {
    const cached = await Promise.all(paths.map(path => caches.match(path, { ignoreVary: true })))
    return paths.filter((_, index) => !cached[index])
  }, mediaPaths)
  expect(missingMedia).toEqual([])
  const cachedThumbnails = await page.evaluate(async () => {
    const names = await caches.keys()
    const cache = await caches.open(names.find(name => name.startsWith('pic-to-puzzle-'))!)
    return (await cache.keys()).filter(request => /\/workshop\/assets\/puzzle-thumbnail-.*\.webp$/.test(request.url)).length
  })
  expect(cachedThumbnails).toBe(2)

  await context.setOffline(true)
  await page.reload()

  await expect(page.locator('main img')).toHaveCount(0)
  await page.getByRole('button', { name: '选择内置图片' }).click()
  const picture = firstBuiltinPicture(page.getByRole('dialog', { name: '选择内置图片' }))
  const name = await picture.innerText()
  await expect(picture.locator('img')).toHaveAttribute('src', /puzzle-thumbnail-.*\.webp$/)
  await expect.poll(() => picture.locator('img').evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0)
  await picture.click()
  await expect(page.getByRole('dialog', { name: '设置拼图' })).toBeVisible()
  await page.getByRole('button', { name: '开始拼图' }).click()
  await expect(workspace(page).locator('canvas')).toHaveCount(3)
  expect(await record(page)).toMatchObject({ name })
})
