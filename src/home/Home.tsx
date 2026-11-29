import { useRef, useState } from 'react'
import type { Game } from '../game/rules'
import ui from '../shared/Ui.module.css'
import styles from './Home.module.css'

type Props = {
  busy: boolean
  saved: Game | null
  storageError: string
  offline: string
  onPick: () => void
  onOpenBuiltin?: () => void
  onImport: (file: File) => void
  onRestore: () => void
  onDelete: () => void
}

export function Home({ busy, saved, storageError, offline, onPick, onOpenBuiltin, onImport, onRestore, onDelete }: Props) {
  const [over, setOver] = useState(false)
  // 指针经过拖放区的子元素时也会触发进入和离开事件，按层级计数可避免高亮闪烁。
  const dragDepth = useRef(0)

  return <main className={styles.home}>
    <section className={styles.intro}>
      <h1>把图片变成拼图</h1>
      <p>选一张喜欢的图片，从几块开始慢慢拼。</p>
    </section>
    {onOpenBuiltin && <button className={styles.builtinButton} disabled={busy} aria-haspopup="dialog" onClick={onOpenBuiltin}>
      选择内置图片
    </button>}
    <section aria-label="图片导入">
      <div className={`${styles.dropzone} ${over ? styles.over : ''}`}
        onDragEnter={e => { e.preventDefault(); dragDepth.current++; setOver(true) }}
        onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }}
        onDragLeave={e => { e.preventDefault(); if (--dragDepth.current <= 0) setOver(false) }}
        onDrop={e => {
          e.preventDefault()
          dragDepth.current = 0
          setOver(false)
          const file = e.dataTransfer.files[0]
          if (file) onImport(file)
        }}>
        <p>将图片拖到这里</p>
        <button className={ui.primary} disabled={busy} onClick={onPick}>{busy ? '请稍候…' : '选择本机图片'}</button>
        <small>JPG、PNG、WebP · 最大 60 MiB / 4000 万像素</small>
      </div>
      <p className={styles.private}>图片仅在本机处理</p>
    </section>
    {(saved || storageError) && <section className={styles.saveCard} aria-label="最近一局">
      <div><h2>最近一局</h2>
        {storageError ? <p className={ui.error} role="alert">{storageError}</p>
          : <p>{saved?.name} · {saved?.rows} × {saved?.cols}</p>}
      </div>
      <div className={ui.actions}>
        <button disabled={busy} onClick={onDelete}>删除存档</button>
        {saved && <button className={ui.primary} disabled={busy} onClick={onRestore}>继续游戏</button>}
      </div>
      <p className={styles.saveNote}>清除浏览器站点数据会删除本地存档。</p>
    </section>}
    {offline && <p className={styles.homeStatus} role="status">{offline}</p>}
  </main>
}
