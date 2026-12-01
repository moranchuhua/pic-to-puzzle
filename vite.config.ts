import { createHash } from 'node:crypto'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
import type { Plugin } from 'vite'
import { puzzleThumbnails } from './vite/puzzleThumbnails.ts'

function offline(): Plugin {
  return {
    name: 'pic-to-puzzle-offline',
    apply: 'build',
    // 在 HTML 产物生成后读取清单，将入口和按需加载的画布模块一并预缓存。
    enforce: 'post',
    generateBundle(_options, bundle) {
      const files = Object.keys(bundle).sort()
      // 文件名与内容共同参与版本计算，资源内容变动时使用新的离线缓存。
      const hash = createHash('sha256')
      for (const file of files) {
        const entry = bundle[file]
        hash.update(file).update(entry.type === 'chunk' ? entry.code : entry.source)
      }
      // 安装时等待整份清单缓存成功。沿用 Worker 的默认等待流程，让旧页面继续使用旧版本。
      // 静态资源的缓存查询限于清单。忽略 Vary 可复用请求头与实际加载请求不同的预缓存响应。
      const worker = `
const scope = self.registration.scope;
const prefix = "pic-to-puzzle-" + encodeURIComponent(new URL(scope).pathname) + "-";
const files = ${JSON.stringify(files)}.map(file => new URL(file, scope).href);
const home = new URL('index.html', scope).href;
const assets = new Set(files);
self.addEventListener('install', event => {
  event.waitUntil(caches.open(cacheName).then(cache =>
    cache.addAll(files.map(url => new Request(url, { cache: 'reload' })))));
});
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys
    .filter(key => key.startsWith(prefix) && key !== cacheName)
    .map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  if (request.method !== 'GET' || !request.url.startsWith(scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(caches.open(cacheName).then(async cache => {
      const cached = await cache.match(home, { ignoreVary: true });
      const path = new URL(request.url).pathname;
      if (cached && (path === new URL(scope).pathname || path === new URL(home).pathname)) return cached;
      return fetch(request).catch(() => cached || Response.error());
    }));
  } else if (assets.has(request.url)) {
    event.respondWith(caches.open(cacheName).then(async cache =>
      await cache.match(request.url, { ignoreVary: true }) || fetch(request)));
  }
});`
      const source = `${worker}\nconst cacheName = prefix + "${hash.update(worker).digest('hex').slice(0, 16)}";`
      this.emitFile({ type: 'asset', fileName: 'sw.js', source })
    },
  }
}

export default defineConfig({
  base: './',
  plugins: [react(), puzzleThumbnails(), offline()],
  // 开发时提前预打包画布依赖，避免首次进入拼图时触发依赖重新优化并刷新页面。
  optimizeDeps: { include: ['konva/lib/Core', 'react-konva/lib/ReactKonvaCore.js'] },
  build: {
    rollupOptions: {
      output: {
        assetFileNames(asset) {
          if (asset.originalFileNames.includes('src/assets/favicon.svg')) return 'media/[name][extname]'
          if (asset.originalFileNames.some(file => file.startsWith('src/assets/puzzles/'))) {
            return 'media/puzzles/[name][extname]'
          }
          return 'assets/[name]-[hash][extname]'
        },
        manualChunks(id) {
          if (/[/\\]node_modules[/\\](react|react-dom|scheduler)[/\\]/.test(id)) return 'react'
          if (/[/\\]node_modules[/\\]konva[/\\]/.test(id)) return 'konva'
        },
      },
    },
  },
})
