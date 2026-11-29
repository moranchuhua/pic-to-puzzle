import { useId } from 'react'
import styles from './BuiltinPictures.module.css'

const assets = import.meta.glob<string>('../assets/puzzles/*.{[jJ][pP][gG],[jJ][pP][eE][gG],[pP][nN][gG],[wW][eE][bB][pP]}', {
  eager: true,
  import: 'default',
  query: '?url&no-inline',
})

export type BuiltinPicture = { name: string; url: string }

const pictures = Object.entries(assets).map(([path, url]) => {
  const filename = path.slice(path.lastIndexOf('/') + 1)
  const name = filename.slice(0, filename.lastIndexOf('.')).trim() || filename
  return { filename, name, url }
}).sort((a, b) => a.filename.localeCompare(b.filename, 'zh-CN'))

export function BuiltinPictures({ busy, onSelect }: {
  busy: boolean; onSelect: (picture: BuiltinPicture) => void
}) {
  const heading = useId()
  if (!pictures.length) return null

  return <section className={styles.gallery} aria-labelledby={heading}>
    <h2 id={heading}>内置图片</h2>
    <ul>
      {pictures.map(picture => <li key={picture.filename}>
        <button disabled={busy} onClick={() => onSelect(picture)}>
          <img src={picture.url} alt="" loading="lazy" decoding="async" />
          <span>{picture.name}</span>
        </button>
      </li>)}
    </ul>
  </section>
}
