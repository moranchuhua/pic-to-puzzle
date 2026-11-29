import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { BoardTools } from './Board'
import { complete, presets, recommend, validGrid } from './game'
import type { Difficulty, Game, Grid, Picture } from './game'
import { decode, importPicture } from './image'
import { deleteSave, loadSave, saveQueue } from './persistence'
import type { SaveStatus } from './persistence'
import { watchOffline } from './offline'
import { currentElapsed, useGame } from './store'
import styles from './App.module.css'

const Board = lazy(() => import('./Board'))
const saveLabels: Record<SaveStatus, string> = {
  idle: '等待保存', pending: '等待保存', saving: '保存中', saved: '已保存',
  failed: '保存失败，请检查浏览器存储',
}
type Settings = { picture: Picture; image: HTMLImageElement; edit: boolean; resume: boolean; hidden: number }
type Confirm = { label: string; text: string; action: () => void | Promise<void> }

function usePictureUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!blob) return
    const next = URL.createObjectURL(blob)
    setUrl({ blob, url: next })
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url?.blob === blob ? url?.url : undefined
}

function formatTime(ms: number) {
  const seconds = Math.floor(ms / 1000)
  return [Math.floor(seconds / 60), seconds % 60].map(n => String(n).padStart(2, '0')).join(':')
}

// 计时刷新局限在这个组件，画布无需随每次计时变化重新渲染。
function Clock() {
  const since = useGame(s => s.since)
  const elapsed = useGame(s => s.game?.elapsed ?? 0)
  const [now, setNow] = useState(() => performance.now())
  useEffect(() => {
    if (since === null) return
    setNow(performance.now())
    const timer = setInterval(() => setNow(performance.now()), 200)
    return () => clearInterval(timer)
  }, [since])
  return <span data-testid="elapsed">{formatTime(elapsed + (since === null ? 0 : Math.max(0, now - since)))}</span>
}

function Dialog({ title, children, close, className = '' }: {
  title: string; children: ReactNode; close?: () => void; className?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => { dialog.close() }
  }, [])
  return <dialog ref={ref} aria-label={title} className={`${styles.dialog} ${className}`}
    onPointerDown={e => {
      if (!close && !(e.target instanceof Element && e.target.closest('button'))) e.preventDefault()
    }}
    onKeyDown={e => {
      if (!close && e.key === 'Tab') {
        e.preventDefault()
        ref.current?.querySelector('button')?.focus()
      }
    }}
    onCancel={e => { e.preventDefault(); close?.() }}>
    {children}
  </dialog>
}

function SettingsDialog({ settings, current, cancel, start }: {
  settings: Settings; current: Game | null; cancel: () => void
  start: (grid: Grid, difficulty: Difficulty) => void
}) {
  const { picture, edit } = settings
  const [choice, setChoice] = useState<Difficulty>(edit && current ? current.difficulty : 2)
  const recommendations = useMemo(() => presets.map(p => recommend(p.size, picture.width, picture.height)), [picture])
  const [draft, setDraft] = useState<{ rows: string; cols: string }>()
  const initial = edit && current ? current : recommendations[2]
  const { rows, cols } = draft ?? { rows: String(initial.rows), cols: String(initial.cols) }
  const grid = choice === 'custom' ? { rows: Number(rows), cols: Number(cols) } : recommendations[choice]
  const valid = /^[0-9]+$/.test(rows) && /^[0-9]+$/.test(cols)
  const allowed = (choice !== 'custom' || valid) && validGrid(grid, picture.width, picture.height)
  const url = usePictureUrl(picture.blob)

  return <Dialog title={edit ? '修改难度' : '设置拼图'} close={cancel} className={styles.settings}>
    <header className={styles.dialogHeader}>
      <h2>{edit ? '修改难度' : '设置拼图'}</h2>
      <p>{edit ? '应用新难度会重置当前进度、用时和移动次数。' : '选择难度，即可把这张图片变成拼图。'}</p>
    </header>
    <div className={styles.settingsBody}>
      <figure>
        {url && <img src={url} alt="完整图片预览" />}
        <figcaption title={picture.name}>{picture.name}</figcaption>
      </figure>
      <form id="puzzle-settings" onSubmit={e => { e.preventDefault(); if (allowed) start(grid, choice) }}>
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
        <p className={allowed ? styles.gridTotal : styles.error} aria-live="polite">
          {allowed ? `${grid.rows} 行 × ${grid.cols} 列 · 共 ${grid.rows * grid.cols} 块`
            : `请输入正整数，共 2–400 块。最多 ${picture.height} 行、${picture.width} 列。`}
        </p>
      </form>
    </div>
    <footer className={styles.actions}>
      <button onClick={cancel}>取消</button>
      <button className={styles.primary} disabled={!allowed} type="submit" form="puzzle-settings">
        {edit ? '应用难度' : '开始拼图'}
      </button>
    </footer>
  </Dialog>
}

function App() {
  const game = useGame(s => s.game)
  const paused = useGame(s => s.paused)
  const [image, setImage] = useState<HTMLImageElement>()
  const [saved, setSaved] = useState<Game | null>(null)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [offline, setOffline] = useState('')
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState('')
  const [busy, setBusy] = useState(true)
  const [over, setOver] = useState(false)
  const [settings, setSettings] = useState<Settings>()
  const [confirm, setConfirm] = useState<Confirm>()
  const [preview, setPreview] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const [guide, setGuide] = useState(false)
  const [opacity, setOpacity] = useState(20)
  const [outlines, setOutlines] = useState(true)
  const [zoom, setZoom] = useState(1)
  const [round, setRound] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const tools = useRef<BoardTools>(null)
  const hiddenCount = useRef(0)
  const restoreInProgress = useRef(false)
  const dragDepth = useRef(0)
  const gameUrl = usePictureUrl(game?.blob)
  const done = game !== null && complete(game)
  const locked = game?.pieces.filter(p => p.locked).length ?? 0

  useEffect(() => {
    let cancelled = false
    loadSave().then(game => {
      if (!cancelled) setSaved(game)
    }).catch((reason: unknown) => {
      if (cancelled) return
      const message = reason instanceof Error ? reason.message : ''
      setStorageError(/^(本地)?存档/.test(message)
        ? message : '无法读取本地存档，浏览器存储可能不可用。')
    }).finally(() => { if (!cancelled) setBusy(false) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => watchOffline(setOffline), [])

  useEffect(() => {
    const writer = saveQueue(setStatus)
    // 存档记下累计时间，其中包括还未结算到游戏状态里的当前计时段。
    const snapshot = () => {
      const state = useGame.getState()
      return state.game ? { ...state.game, elapsed: currentElapsed(state) } : undefined
    }
    const unsubscribe = useGame.subscribe((state, previous) => {
      if (!state.game || restoreInProgress.current) return
      if (state.game === previous.game && state.paused === previous.paused) return
      const game = snapshot()!
      if ((state.paused && !previous.paused) || complete(game)) void writer.flush(game)
      else writer.schedule(game)
    })
    const flush = () => { void writer.flush(snapshot()) }
    const hide = () => {
      if (document.visibilityState !== 'hidden') return
      hiddenCount.current++
      const state = useGame.getState()
      if (state.game && !state.paused && !complete(state.game)) state.pause()
      else flush()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', flush)
    return () => {
      unsubscribe()
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', flush)
    }
  }, [])

  function openSettings(picture: Picture, decoded: HTMLImageElement, edit: boolean) {
    const state = useGame.getState()
    const resume = Boolean(state.game && !state.paused && !complete(state.game))
    if (resume) state.pause()
    setSettings({ picture, image: decoded, resume, edit, hidden: hiddenCount.current })
  }

  // 只有弹窗打开前在进行的游戏才自动继续。期间切到过后台，仍需手动继续。
  function cancelSettings() {
    if (settings?.resume && settings.hidden === hiddenCount.current && !document.hidden) useGame.getState().resume()
    setSettings(undefined)
  }

  async function importFile(file: File) {
    if (busy || settings || confirm || preview) return
    const visibility = hiddenCount.current
    setError('')
    setBusy(true)
    try {
      const picture = await importPicture(file)
      const decoded = await decode(picture.blob)
      if (visibility !== hiddenCount.current || document.hidden) useGame.getState().pause()
      openSettings(picture, decoded, false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : '图片处理失败，请重试。')
    } finally {
      setBusy(false)
    }
  }

  function startRound(picture: Picture, decoded: HTMLImageElement, grid: Grid, difficulty: Difficulty) {
    setSettings(undefined)
    setDrawer(false)
    setError('')
    setStorageError('')
    setImage(decoded)
    setRound(n => n + 1)
    useGame.getState().start(picture, grid, difficulty)
    if (document.hidden) useGame.getState().pause()
  }

  function overwrite(label: string, action: Confirm['action']) {
    const current = game ?? saved
    if (current && !complete(current)) setConfirm({ label, action,
      text: '此操作会覆盖最近一局存档，并重置本局进度、用时和移动次数。' })
    else void action()
  }

  async function restore() {
    if (!saved || busy) return
    setBusy(true)
    setError('')
    try {
      const decoded = await decode(saved.blob)
      setImage(decoded)
      setStatus('saved')
      // 读取存档也会更新 Zustand，抑制这一次自动保存。
      restoreInProgress.current = true
      useGame.getState().restore(saved)
    } catch {
      setStorageError('无法解码存档图片，请删除存档或导入新图片。')
    } finally {
      restoreInProgress.current = false
      setBusy(false)
    }
  }

  function askDelete() {
    setConfirm({ label: '删除存档', text: '最近一局的图片和进度将从此浏览器删除。', action: async () => {
      setBusy(true)
      try {
        await deleteSave()
        setSaved(null)
        setStorageError('')
      } catch {
        setStorageError('无法删除存档，请检查浏览器存储。')
      } finally {
        setBusy(false)
      }
    } })
  }

  function restart() {
    if (!game || !image) return
    overwrite('重新挑战', () => startRound(game, image, game, game.difficulty))
  }

  function organize() {
    useGame.getState().organize()
    // 等画布同步整理后的坐标，再用新布局计算视图范围。
    requestAnimationFrame(() => tools.current?.fit())
  }

  function pick() { fileInput.current?.click() }

  const toolPanel = game && <>
    <section className={styles.reference}>
      <h2>参考原图</h2>
      <div className={styles.thumbnail}>{gameUrl && <img src={gameUrl} alt="参考原图缩略图" />}</div>
      <p title={game.name}>{game.name}</p>
      <button onClick={() => { setDrawer(false); setPreview(true) }}>查看完整原图</button>
    </section>
    <section className={styles.assists}>
      <h2>辅助显示</h2>
      <label className={styles.toggle}><span>显示参考底图</span>
        <input type="checkbox" role="switch" checked={guide} onChange={e => setGuide(e.target.checked)} />
      </label>
      <label className={styles.slider}>
        <span>透明度 <output>{opacity}%</output></span>
        <input type="range" min={0} max={80} step={5} value={opacity} disabled={!guide}
          aria-label="参考底图透明度" onChange={e => setOpacity(Number(e.target.value))} />
      </label>
      <label className={styles.toggle}><span>显示拼图轮廓</span>
        <input type="checkbox" role="switch" checked={outlines} onChange={e => setOutlines(e.target.checked)} />
      </label>
    </section>
    <section className={styles.sideActions}>
      <button disabled={paused || done} onClick={() => { setDrawer(false); organize() }}>整理碎片</button>
      <button onClick={() => { setDrawer(false); restart() }}>重新挑战</button>
    </section>
  </>

  return <div className={game ? styles.app : `${styles.app} ${styles.homeTheme}`}>
    <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
      hidden aria-label="选择图片文件"
      onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void importFile(file)
      }} />
    <header className={styles.top}>
      <div className={styles.brand}>
        <span className={styles.logo} aria-hidden="true"><i /></span>
        <div><strong>拼图工坊</strong><small>PIC TO PUZZLE</small></div>
      </div>
      {game && <button disabled={busy} onClick={pick}>更换图片</button>}
    </header>
    {error && <div className={styles.banner} role="alert">{error}
      <button onClick={() => setError('')} aria-label="关闭错误提示">×</button>
    </div>}

    {!game ? <main className={styles.home}>
      <section className={styles.intro}>
        <h1>把喜欢的图片<br />拼成一幅拼图<span>。</span></h1>
        <p>选一张照片，从几块开始，慢慢拼回完整画面。</p>
      </section>
      <section className={styles.importCard} aria-label="图片导入">
        <div className={`${styles.dropzone} ${over ? styles.over : ''}`}
          onDragEnter={e => { e.preventDefault(); dragDepth.current++; setOver(true) }}
          onDragOver={e => { e.preventDefault(); e.dataTransfer.dropEffect = 'copy' }}
          onDragLeave={e => { e.preventDefault(); if (--dragDepth.current <= 0) setOver(false) }}
          onDrop={e => {
            e.preventDefault()
            dragDepth.current = 0
            setOver(false)
            const file = e.dataTransfer.files[0]
            if (file) void importFile(file)
          }}>
          <span className={styles.uploadIcon} aria-hidden="true">↑</span>
          <h2>导入一张图片</h2>
          <p>将图片拖到这里，或点击下方按钮</p>
          <button className={styles.primary} disabled={busy} onClick={pick}>{busy ? '请稍候…' : '选择本机图片'}</button>
          <small>JPG、PNG、WebP · 最大 60 MiB</small>
        </div>
        <p className={styles.private}>图片仅在本机处理，无需上传</p>
      </section>
      {(saved || storageError) && <section className={styles.saveCard} aria-label="最近一局">
        <div><h2>最近一局</h2>
          {storageError ? <p className={styles.error} role="alert">{storageError}</p>
            : <p>{saved?.name} · {saved?.rows} × {saved?.cols}</p>}
        </div>
        <div className={styles.actions}>
          <button disabled={busy} onClick={askDelete}>删除存档</button>
          {saved && <button className={styles.primary} disabled={busy} onClick={() => void restore()}>继续游戏</button>}
        </div>
      </section>}
      <footer className={styles.homeFooter}>
        <span>清除浏览器站点数据会删除本地存档。</span>
        {offline && <span role="status">{offline}</span>}
      </footer>
    </main> : <main className={styles.play}>
      <section className={styles.gameInfo} aria-label="游戏信息">
        <div className={styles.gridInfo}>
          <b>{game.rows} × {game.cols}</b><span>{game.pieces.length} 块</span>
          <button onClick={() => image && openSettings(game, image, true)}>修改难度</button>
        </div>
        <dl className={styles.stats}>
          <div><dt>用时</dt><dd><Clock /></dd></div>
          <div><dt>进度</dt><dd>{Math.floor(locked * 100 / game.pieces.length)}%</dd></div>
          <div><dt>已归位</dt><dd>{locked} / {game.pieces.length}</dd></div>
          <div><dt>移动次数</dt><dd>{game.moves}</dd></div>
        </dl>
        <div className={styles.gameActions}>
          <button className={styles.drawerButton} onClick={() => setDrawer(true)}>辅助工具</button>
          <button disabled={done} onClick={() => paused ? useGame.getState().resume() : useGame.getState().pause()}>
            {paused ? '继续' : '暂停'}
          </button>
        </div>
      </section>

      <div className={styles.workbench}>
        <section className={styles.workspace} aria-label="工作区">
          {done ? <div className={styles.results}>
            <div className={styles.resultImage}>{gameUrl && <img src={gameUrl} alt="已完成的完整拼图" />}</div>
            <div>
              <h1>拼图完成</h1>
              <p>{game.pieces.length} 块 · {formatTime(game.elapsed)} · {game.moves} 次移动</p>
            </div>
            <div className={styles.actions}>
              <button disabled={busy} onClick={pick}>更换图片</button>
              <button onClick={() => image && openSettings(game, image, true)}>修改难度</button>
              <button className={styles.primary} onClick={restart}>再挑战一次</button>
            </div>
          </div> : image && <Suspense fallback={<div className={styles.cover}>正在加载拼图工作区…</div>}>
            <Board key={round} game={game} image={image} paused={paused} guide={guide}
              opacity={opacity} outlines={outlines} tools={tools} onZoom={setZoom} />
            {paused && <div className={styles.cover}>
              <h2>拼图已暂停</h2>
              <button className={styles.primary} onClick={() => useGame.getState().resume()}>继续拼图</button>
            </div>}
          </Suspense>}
        </section>
        <aside className={styles.sidebar} aria-label="辅助工具">{toolPanel}</aside>
      </div>
      <footer className={styles.controls}>
        <div className={styles.zoom}>
          <button disabled={paused || done} onClick={() => tools.current?.zoom(1 / 1.25)} aria-label="缩小">−</button>
          <output aria-label="当前缩放比例">{Math.round(zoom * 100)}%</output>
          <button disabled={paused || done} onClick={() => tools.current?.zoom(1.25)} aria-label="放大">+</button>
          <button disabled={paused || done} onClick={() => tools.current?.fit()}>适应窗口</button>
        </div>
        <div className={styles.status}>
          <span role="status" className={status === 'failed' ? styles.error : undefined}>{saveLabels[status]}</span>
          {offline && <span role="status">{offline}</span>}
        </div>
      </footer>
    </main>}

    {drawer && <Dialog title="辅助工具" className={styles.drawer} close={() => setDrawer(false)}>
      <header className={styles.drawerHeader}><h2>辅助工具</h2>
        <button onClick={() => setDrawer(false)}>关闭工具</button></header>
      {toolPanel}
    </Dialog>}
    {settings && <SettingsDialog settings={settings} current={game} cancel={cancelSettings}
      start={(grid, difficulty) => overwrite(settings.edit ? '确认应用' : '覆盖并开始',
        () => startRound(settings.picture, settings.image, grid, difficulty))} />}
    {confirm && <Dialog title={confirm.label === '删除存档' ? '删除本地存档' : '覆盖当前游戏'}
      close={() => setConfirm(undefined)}>
      <header className={styles.dialogHeader}>
        <h2>{confirm.label === '删除存档' ? '删除本地存档？' : '覆盖当前游戏？'}</h2>
        <p>{confirm.text}</p>
      </header>
      <footer className={styles.actions}>
        <button autoFocus onClick={() => setConfirm(undefined)}>取消</button>
        <button className={styles.primary} onClick={() => { setConfirm(undefined); void confirm.action() }}>
          {confirm.label}
        </button>
      </footer>
    </Dialog>}
    {preview && <Dialog title="完整原图" className={styles.fullImage}>
      <header className={styles.drawerHeader}><h2>完整原图</h2>
        <button autoFocus onClick={() => setPreview(false)}>关闭原图</button>
      </header>
      {gameUrl && <img src={gameUrl} alt="完整参考原图" />}
      <p>{game?.name}</p>
    </Dialog>}
  </div>
}

export default App
