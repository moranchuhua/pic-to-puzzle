// 生产环境注册离线 Worker，通过 report 通知缓存状态。返回的清理函数负责移除监听器。
export function watchOffline(report: (text: string) => void) {
  if (!import.meta.env.PROD) return
  if (!('serviceWorker' in navigator)) {
    report('离线缓存不可用')
    return
  }
  let disposed = false
  let installing: ServiceWorker | null = null
  let registration: ServiceWorkerRegistration | undefined
  const update = () => {
    if (disposed) return
    if (registration?.active?.state === 'activated') report('离线资源已就绪')
    else if (installing?.state === 'redundant') report('离线资源缓存失败')
  }
  const watch = () => {
    installing?.removeEventListener('statechange', update)
    installing = registration?.installing ?? registration?.active ?? null
    installing?.addEventListener('statechange', update)
    update()
  }
  report('正在缓存离线资源')
  // 从当前页面解析 Worker 地址，让根路径和子目录部署使用各自的作用域。
  navigator.serviceWorker.register(new URL('sw.js', document.baseURI)).then(result => {
    if (disposed) return
    registration = result
    result.addEventListener('updatefound', watch)
    watch()
  }).catch(() => { if (!disposed) report('离线资源缓存失败') })
  return () => {
    disposed = true
    registration?.removeEventListener('updatefound', watch)
    installing?.removeEventListener('statechange', update)
  }
}
