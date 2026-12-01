import { useId } from 'react'
import thumbnails from 'virtual:puzzle-thumbnails'
import styles from './BuiltinPictures.module.css'

// 构建时发现内置图，并输出为独立资源，方便 Service Worker 按文件预缓存。
const assets = import.meta.glob<string>('../assets/puzzles/*.{[jJ][pP][gG],[jJ][pP][eE][gG],[pP][nN][gG],[wW][eE][bB][pP]}', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
})

export type BuiltinPicture = { name: string; url: string; thumbnailUrl: string; width: number; height: number }

const pictures = Object.entries(assets).map(([path, url]) => {
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const name = filename.slice(0, filename.lastIndexOf('.')).trim() || filename
  const { url: thumbnailUrl, width, height } = thumbnails[filename]
  return { filename, name, url, thumbnailUrl, width, height }
}).sort((a, b) => a.filename.localeCompare(b.filename, 'zh-CN'))

export const hasBuiltinPictures = pictures.length > 0

export function BuiltinPictures({ busy, onSelect }: {
  busy: boolean; onSelect: (picture: BuiltinPicture) => void
}) {
  const heading = useId()
  if (!hasBuiltinPictures) return null

  return <section className={styles.gallery} aria-labelledby={heading}>
    <h2 id={heading}>内置图片</h2>
    <ul>
      {pictures.map((picture, index) => <li key={picture.filename}>
        <button autoFocus={index === 0} disabled={busy} onClick={() => onSelect(picture)}>
          <img src={picture.thumbnailUrl} alt="" loading="lazy" decoding="async" />
          <span>{picture.name}</span>
        </button>
      </li>)}
    </ul>
  </section>
}
