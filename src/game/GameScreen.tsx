import { Component, lazy, Suspense, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { complete } from './rules'
import type { Game } from './rules'
import type { SaveStatus } from '../browser/persistence'
import { useGame } from './store'
import { Dialog } from '../shared/Dialog'
import { usePictureUrl } from '../shared/usePictureUrl'
import ui from '../shared/Ui.module.css'
import type { BoardTools } from './Board'
import styles from './GameScreen.module.css'

const Board = lazy(() => import('./Board'))
const saveLabels: Record<SaveStatus, string> = {
  idle: '等待保存', pending: '等待保存', saving: '保存中', saved: '已保存',
  failed: '保存失败，请检查浏览器存储',
  conflict: '其他标签页已更新存档，本页停止写入',
}

// 画布模块或渲染失败时，只替换工作区，保留外部控件和重新加载入口。
class BoardErrorBoundary extends Component<{ children: ReactNode; fallback: ReactNode }> {
  state = { failed: false }
  static getDerivedStateFromError() { return { failed: true } }
  render() { return this.state.failed ? this.props.fallback : this.props.children }
}

type Props = {
  game: Game
  image: HTMLImageElement | undefined
  round: number
  busy: boolean
  status: SaveStatus
  offline: string
  preview: boolean
  onPreviewChange: (open: boolean) => void
  onChangePicture: () => void
  onEditDifficulty: () => void
  onRestart: () => void
  onRetrySave: () => void
  reloading: boolean
  onReload: () => void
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

export function GameScreen({ game, image, round, busy, status, offline, preview,
  onPreviewChange, onChangePicture, onEditDifficulty, onRestart, onRetrySave, reloading, onReload }: Props) {
  const paused = useGame(s => s.paused)
  const [drawerRound, setDrawerRound] = useState<number>()
  const drawer = drawerRound === round
  const [guide, setGuide] = useState(true)
  const [opacity, setOpacity] = useState(20)
  const [outlines, setOutlines] = useState(true)
  const [showNumbers, setShowNumbers] = useState(false)
  const [zoom, setZoom] = useState(1)
  const tools = useRef<BoardTools>(null)
  const resultHeading = useRef<HTMLHeadingElement>(null)
  const gameUrl = usePictureUrl(game.blob)
  const done = complete(game)
  const locked = game.pieces.filter(p => p.locked).length

  useEffect(() => {
    if (done) resultHeading.current?.focus({ preventScroll: true })
  }, [done, round])

  function organize() {
    useGame.getState().organize()
    // 等画布同步整理后的坐标，再用新布局计算视图范围。
    requestAnimationFrame(() => tools.current?.fit())
  }

  const toolPanel = <>
    <section className={styles.reference}>
      <h2>参考原图</h2>
      <div className={styles.thumbnail}>{gameUrl && <img src={gameUrl} alt="参考原图缩略图" />}</div>
      <p title={game.name}>{game.name}</p>
      <button disabled={busy} onClick={() => { setDrawerRound(undefined); onPreviewChange(true) }}>查看完整原图</button>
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
      <label className={styles.toggle}><span>显示序号</span>
        <input type="checkbox" role="switch" checked={showNumbers} disabled={done}
          onChange={e => setShowNumbers(e.target.checked)} />
      </label>
    </section>
    <section className={styles.sideActions}>
      <button disabled={paused || done} onClick={() => { setDrawerRound(undefined); organize() }}>整理碎片</button>
      <button disabled={busy} onClick={() => { setDrawerRound(undefined); onRestart() }}>重新挑战</button>
    </section>
  </>

  return <>
    <main className={styles.play}>
      <section className={styles.gameInfo} aria-label="游戏信息">
        <div className={styles.gridInfo}>
          <b>{game.rows} × {game.cols}</b><span>{game.pieces.length} 块</span>
          <button disabled={busy} onClick={onEditDifficulty}>修改难度</button>
        </div>
        <dl className={styles.stats}>
          <div><dt>用时</dt><dd><Clock /></dd></div>
          <div><dt>进度</dt><dd>{Math.floor(locked * 100 / game.pieces.length)}%</dd></div>
          <div><dt>已归位</dt><dd>{locked} / {game.pieces.length}</dd></div>
          <div><dt>移动次数</dt><dd>{game.moves}</dd></div>
        </dl>
        <div className={styles.gameActions}>
          <button className={styles.drawerButton} onClick={() => setDrawerRound(round)}>辅助工具</button>
          <button disabled={done} onClick={() => paused ? useGame.getState().resume() : useGame.getState().pause()}>
            {paused ? '继续' : '暂停'}
          </button>
        </div>
      </section>

      <div className={styles.workbench}>
        <section className={styles.workspace} aria-label="工作区" onContextMenu={event => event.preventDefault()}>
          {done ? <div className={styles.results}>
            <div className={styles.resultImage}>{gameUrl && <img src={gameUrl} alt="已完成的完整拼图" />}</div>
            <div>
              <h1 ref={resultHeading} tabIndex={-1}>拼图完成</h1>
              <p>{game.pieces.length} 块 · {formatTime(game.elapsed)} · {game.moves} 次移动</p>
            </div>
            <div className={`${styles.resultActions} ${ui.actions}`}>
              <button disabled={busy} onClick={onChangePicture}>更换图片</button>
              <button disabled={busy} onClick={onEditDifficulty}>修改难度</button>
              <button className={ui.primary} disabled={busy} onClick={onRestart}>再挑战一次</button>
            </div>
          </div> : image && <BoardErrorBoundary key={round} fallback={<div className={styles.cover}>
            <h2 role="alert">无法加载拼图工作区</h2>
            <button disabled={reloading} onClick={onReload}>重新加载应用</button>
            <p>重新加载后，可从首页恢复已保存的进度。</p>
          </div>}><Suspense fallback={<div className={styles.cover}>正在加载拼图工作区…</div>}>
            <Board key={round} game={game} image={image} paused={paused} guide={guide}
              opacity={opacity} outlines={outlines} showNumbers={showNumbers} tools={tools} onZoom={setZoom} />
            {paused && <div className={styles.cover}>
              <h2>拼图已暂停</h2>
              <button className={ui.primary} onClick={() => useGame.getState().resume()}>继续拼图</button>
            </div>}
          </Suspense></BoardErrorBoundary>}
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
          <span role="status" className={status === 'failed' || status === 'conflict' ? ui.error : undefined}>{saveLabels[status]}</span>
          {status === 'failed' && <button onClick={onRetrySave} disabled={reloading}>重试保存</button>}
          {status === 'conflict' && <button onClick={onReload} disabled={reloading}>重新读取存档</button>}
          {offline && <span role="status">{offline}</span>}
        </div>
      </footer>
    </main>
    {drawer && <Dialog title="辅助工具" className={styles.drawer} close={() => setDrawerRound(undefined)}>
      <header className={styles.drawerHeader}><h2>辅助工具</h2>
        <button onClick={() => setDrawerRound(undefined)}>关闭工具</button></header>
      {toolPanel}
    </Dialog>}
    {preview && <Dialog title="完整原图" className={styles.fullImage}>
      <header className={styles.drawerHeader}><h2>完整原图</h2>
        <button autoFocus onClick={() => onPreviewChange(false)}>关闭原图</button>
      </header>
      {gameUrl && <img src={gameUrl} alt="完整参考原图" />}
      <p>{game.name}</p>
    </Dialog>}
  </>
}
