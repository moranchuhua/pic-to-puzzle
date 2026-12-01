import { useMemo, useState } from 'react'
import { presets, recommend, validGrid } from './rules'
import type { Difficulty, Game, Grid, Picture } from './rules'
import { Dialog } from '../shared/Dialog'
import { usePictureUrl } from '../shared/usePictureUrl'
import ui from '../shared/Ui.module.css'
import styles from './SettingsDialog.module.css'

type Props = {
  picture: Pick<Picture, 'name' | 'width' | 'height'>
  thumbnailUrl?: string
  previewBlob?: Blob
  edit: boolean
  current: Game | null
  storageLoading: boolean
  cancel: () => void
  start?: (grid: Grid, difficulty: Difficulty) => void
}

// edit 模式沿用当前局的难度。提交回调接收已验证的行列数和难度选项。
export function SettingsDialog({ picture, thumbnailUrl, previewBlob, edit, current, storageLoading, cancel, start }: Props) {
  const [choice, setChoice] = useState<Difficulty>(edit && current ? current.difficulty : 2)
  const { width, height } = picture
  const recommendations = useMemo(() => presets.map(p => recommend(p.size, width, height)), [width, height])
  // 保留输入原文，允许用户暂时清空字段，并在提交前拒绝空值和科学计数法等写法。
  const [draft, setDraft] = useState<{ rows: string; cols: string }>()
  const initial = edit && current ? current : recommendations[2]
  const { rows, cols } = draft ?? { rows: String(initial.rows), cols: String(initial.cols) }
  const grid = choice === 'custom' ? { rows: Number(rows), cols: Number(cols) } : recommendations[choice]
  const valid = /^[0-9]+$/.test(rows) && /^[0-9]+$/.test(cols)
  const allowed = (choice !== 'custom' || valid) && validGrid(grid, picture.width, picture.height)
  const url = usePictureUrl(previewBlob) ?? thumbnailUrl

  return <Dialog title={edit ? '修改难度' : '设置拼图'} close={cancel} className={styles.settings}>
    <header className={ui.dialogHeader}>
      <h2>{edit ? '修改难度' : '设置拼图'}</h2>
      <p>{edit ? '应用新难度会重置当前进度、用时和移动次数。' : '选择难度，即可把这张图片变成拼图。'}</p>
    </header>
    <div className={styles.settingsBody}>
      <figure>
        {url && <img src={url} alt="完整图片预览" />}
        <figcaption title={picture.name}>{picture.name}</figcaption>
      </figure>
      <form id="puzzle-settings" onSubmit={e => { e.preventDefault(); if (allowed && !storageLoading) start?.(grid, choice) }}>
        <fieldset>
          <legend>拼图难度</legend>
          <div className={styles.choices}>
            {presets.map((p, index) => <label key={p.label}>
              <input type="radio" name="difficulty" checked={choice === index}
                onChange={() => setChoice(index as Difficulty)} />
              <span>{p.label}</span><small>{recommendations[index].rows} × {recommendations[index].cols}</small>
            </label>)}
            <label>
              <input type="radio" name="difficulty" checked={choice === 'custom'} onChange={() => {
                if (!draft && (!edit || current?.difficulty !== 'custom')) {
                  setDraft({ rows: String(grid.rows), cols: String(grid.cols) })
                }
                setChoice('custom')
              }} />
              <span>自定义</span><small>设置行列</small>
            </label>
          </div>
        </fieldset>
        {choice === 'custom' && <div className={styles.customGrid}>
          <label>行数<input inputMode="numeric" value={rows} onChange={e => setDraft({ rows: e.target.value, cols })} /></label>
          <label>列数<input inputMode="numeric" value={cols} onChange={e => setDraft({ rows, cols: e.target.value })} /></label>
        </div>}
        <p className={`${styles.gridStatus} ${allowed ? styles.gridTotal : ui.error}`} aria-live="polite">
          {allowed ? `${grid.rows} 行 × ${grid.cols} 列 · 共 ${grid.rows * grid.cols} 块`
            : `请输入正整数，共 2–400 块。最多 ${picture.height} 行、${picture.width} 列。`}
        </p>
      </form>
    </div>
    <footer className={ui.actions}>
      <button onClick={cancel}>取消</button>
      <span aria-live="polite">
        <button className={ui.primary} disabled={!allowed || !start || storageLoading} type="submit" form="puzzle-settings">
          {!start ? '正在准备图片…' : storageLoading ? '正在读取存档…' : edit ? '应用难度' : '开始拼图'}
        </button>
      </span>
    </footer>
  </Dialog>
}
