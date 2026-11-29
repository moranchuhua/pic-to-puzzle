import { createServer } from 'node:http'
import { createReadStream } from 'node:fs'
import { stat } from 'node:fs/promises'
import { extname, resolve, sep } from 'node:path'

export const baseURL = 'http://127.0.0.1:4173'
const root = resolve('dist')
const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp',
}

// 用同一份构建产物测试根路径和子目录部署。返回清理函数供 Playwright 关闭服务器。
export default async function serve() {
  const server = createServer(async (request, response) => {
    try {
      const { pathname } = new URL(request.url ?? '/', baseURL)
      const name = pathname.startsWith('/workshop/') ? pathname.slice(10) : pathname.slice(1)
      const path = resolve(root, decodeURIComponent(name) || 'index.html')
      if (!path.startsWith(root + sep) || !(await stat(path)).isFile()) throw new Error()
      response.writeHead(200, {
        'Content-Type': types[extname(path).toLowerCase()] || 'application/octet-stream',
        'Vary': 'Sec-Fetch-Dest',
        'Cache-Control': 'no-cache',
      })
      createReadStream(path).pipe(response)
    } catch {
      response.writeHead(404).end()
    }
  })
  const { hostname, port } = new URL(baseURL)
  await new Promise<void>((ready, reject) => {
    server.once('error', reject)
    server.listen(Number(port), hostname, () => {
      server.off('error', reject)
      ready()
    })
  })
  return () => new Promise<void>((done, reject) => {
    server.close(error => error ? reject(error) : done())
    server.closeAllConnections()
  })
}
