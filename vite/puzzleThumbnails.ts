import { createHash } from 'node:crypto'
import { readdir, stat } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import sharp from 'sharp'
import type { Plugin } from 'vite'
import { maxPictureBytes, maxSourcePixels, workingPictureSize } from '../src/shared/pictureSize.ts'

const moduleName = 'virtual:puzzle-thumbnails'
const resolvedModule = '\0' + moduleName
const imageExtension = /\.(?:jpe?g|png|webp)$/i

export function puzzleThumbnails(): Plugin {
  let directory: string
  let servePath: string
  let serving: boolean
  let previews = new Map<string, Buffer>()

  return {
    name: 'pic-to-puzzle-thumbnails',
    configResolved(config) {
      directory = resolve(config.root, 'src/assets/puzzles')
      servePath = config.base + '@puzzle-thumbnails'
      serving = config.command === 'serve'
    },
    configureServer(server) {
      server.middlewares.use(servePath, (request, response, next) => {
        const preview = previews.get(request.url?.split('?')[0] ?? '')
        if (!preview) return next()
        response.setHeader('Content-Type', 'image/webp')
        response.setHeader('Cache-Control', 'no-cache')
        response.end(preview)
      })

      const refresh = (file: string) => {
        if (dirname(resolve(file)) !== directory || !imageExtension.test(file)) return
        const module = server.moduleGraph.getModuleById(resolvedModule)
        if (module) server.moduleGraph.invalidateModule(module)
        server.ws.send({ type: 'full-reload' })
      }
      server.watcher.on('add', refresh).on('change', refresh).on('unlink', refresh)
    },
    resolveId(id) {
      if (id === moduleName) return resolvedModule
    },
    async load(id) {
      if (id !== resolvedModule) return
      if (!serving) this.addWatchFile(directory)
      const entries = await readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
        if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return []
        throw error
      })
      const names = entries.filter(entry => entry.isFile() && imageExtension.test(entry.name))
        .map(entry => entry.name).sort()
      const nextPreviews = new Map<string, Buffer>()
      const records = await Promise.all(names.map(async name => {
        const path = join(directory, name)
        if (!serving) this.addWatchFile(path)
        try {
          if ((await stat(path)).size > maxPictureBytes) throw new Error('图片超过 60 MiB')
          const image = sharp(path, { limitInputPixels: maxSourcePixels })
          const source = (await image.metadata()).autoOrient
          const size = workingPictureSize(source.width, source.height)
          if (Math.min(size.width, size.height) < 20) throw new Error('工作图宽和高都必须至少为 20 像素')
          const preview = await image.autoOrient().resize(320, 320, { fit: 'inside', withoutEnlargement: true })
            .webp({ quality: 78 }).toBuffer()
          let url: string
          // 开发时通过独立路由按需提供图片，构建时交给打包器输出资源和相对 URL。
          if (serving) {
            const key = '/' + createHash('sha256').update(preview).digest('hex').slice(0, 16) + '.webp'
            nextPreviews.set(key, preview)
            url = JSON.stringify(servePath + key)
          } else {
            const ref = this.emitFile({ type: 'asset', name: 'puzzle-thumbnail.webp', source: preview })
            url = `import.meta.ROLLUP_FILE_URL_${ref}`
          }
          return `[${JSON.stringify(name)}]: { ...${JSON.stringify(size)}, url: ${url} }`
        } catch (error) {
          throw new Error(`无法为内置图片「${name}」生成缩略图`, { cause: error })
        }
      }))
      previews = nextPreviews
      return `export default { ${records.join(', ')} }`
    },
  }
}
