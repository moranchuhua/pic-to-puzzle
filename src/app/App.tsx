import { useEffect, useRef, useState } from 'react'
import { complete } from '../game/rules'
import type { Difficulty, Grid, Picture } from '../game/rules'
import { decode, fetchPicture, importPicture } from '../browser/image'
import { InvalidSave, SaveConflict, StorageBlocked, saveQueue, saveSession } from '../browser/persistence'
import type { SaveStatus } from '../browser/persistence'
import { watchOffline } from '../browser/offline'
import { currentElapsed, useGame } from '../game/store'
import { GameScreen } from '../game/GameScreen'
import { SettingsDialog } from '../game/SettingsDialog'
import { Home } from '../home/Home'
import { BuiltinPictures, hasBuiltinPictures } from '../shared/BuiltinPictures'
import type { BuiltinPicture } from '../shared/BuiltinPictures'
import { Dialog } from '../shared/Dialog'
import ui from '../shared/Ui.module.css'
import styles from './App.module.css'

type SettingsSession = { resume: boolean; hidden: number }
type Settings = SettingsSession & (
  | { kind: 'preparing'; picture: BuiltinPicture; edit: false }
  | { kind: 'ready'; picture: Picture; image: HTMLImageElement; edit: boolean; thumbnailUrl?: string }
)
type Confirm = { label: string; text: string; action: () => void | Promise<void> }

// 协调选图、开局和存档。拼图进度由 Zustand 管理，弹窗状态留在应用层。
function App() {
  const game = useGame(s => s.game)
  const [storage] = useState(saveSession)
  const initialSave = useRef<ReturnType<typeof storage.load>>(undefined)
  const [image, setImage] = useState<HTMLImageElement>()
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof storage.load>>>(null)
  const [status, setStatus] = useState<SaveStatus>('idle')
  const [offline, setOffline] = useState('')
  const [error, setError] = useState('')
  const [storageError, setStorageError] = useState('')
  const [busy, setBusy] = useState(false)
  const [loadingSave, setLoadingSave] = useState(true)
  const [reloading, setReloading] = useState(false)
  const [settings, setSettings] = useState<Settings>()
  const [confirm, setConfirm] = useState<Confirm>()
  const [preview, setPreview] = useState(false)
  const [picturePicker, setPicturePicker] = useState<'source' | 'builtin'>()
  const [round, setRound] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const hiddenCount = useRef(0)
  const pictureRequest = useRef<AbortController>(null)
  const restoreInProgress = useRef(false)
  const flushSave = useRef<() => Promise<void>>(undefined)

  useEffect(() => {
    let cancelled = false
    // 开发模式下 Strict Mode 会重跑 effect，复用仍在进行的读取，避免重复解码存档图片。
    initialSave.current ??= storage.load()
    void initialSave.current.then(save => {
      if (!cancelled) setSaved(save)
    }).catch((reason: unknown) => {
      if (cancelled) return
      setStorageError(reason instanceof InvalidSave || reason instanceof StorageBlocked
        ? reason.message : '无法读取本地存档，浏览器存储可能不可用。')
    }).finally(() => {
      if (!cancelled) {
        initialSave.current = undefined
        setLoadingSave(false)
      }
    })
    return () => { cancelled = true }
  }, [storage])

  useEffect(() => watchOffline(setOffline), [])

  useEffect(() => () => pictureRequest.current?.abort(), [])

  useEffect(() => {
    const writer = saveQueue(setStatus, storage.write)
    // 存档记下累计时间，其中包括还未结算到游戏状态里的当前计时段。
    const snapshot = () => {
      const state = useGame.getState()
      return state.game ? { ...state.game, elapsed: currentElapsed(state) } : undefined
    }
    const unsubscribe = useGame.subscribe((state, previous) => {
      if (!state.game || restoreInProgress.current) return
      if (state.game === previous.game) return
      const game = { ...state.game, elapsed: currentElapsed(state) }
      if ((state.paused && !previous.paused) || complete(game)) void writer.flush(game)
      else writer.schedule(game)
    })
    flushSave.current = () => writer.flush(snapshot())
    const flush = () => {
      void writer.flush(useGame.getState().since === null ? undefined : snapshot())
    }
    const hide = () => {
      if (document.visibilityState !== 'hidden') return
      hiddenCount.current++
      const state = useGame.getState()
      if (state.game && !state.paused && !complete(state.game)) state.pause()
      flush()
    }
    document.addEventListener('visibilitychange', hide)
    window.addEventListener('pagehide', flush)
    return () => {
      unsubscribe()
      writer.dispose()
      flushSave.current = undefined
      document.removeEventListener('visibilitychange', hide)
      window.removeEventListener('pagehide', flush)
    }
  }, [storage])

  function pauseForSettings(): SettingsSession {
    const state = useGame.getState()
    const resume = Boolean(state.game && !state.paused && !complete(state.game))
    if (resume) state.pause()
    return { resume, hidden: hiddenCount.current }
  }

  // 只有弹窗打开前在进行的游戏才自动继续。期间切到过后台，仍需手动继续。
  function closeSettings(session: SettingsSession) {
    if (session.resume && session.hidden === hiddenCount.current && !document.hidden) useGame.getState().resume()
    setSettings(undefined)
  }

  function cancelSettings() {
    if (!settings) return
    if (settings.kind === 'preparing') {
      pictureRequest.current?.abort()
      pictureRequest.current = null
      setBusy(false)
    }
    closeSettings(settings)
  }

  async function selectPicture(source: File | BuiltinPicture) {
    if (busy || pictureRequest.current || settings || confirm || preview) return
    const request = new AbortController()
    pictureRequest.current = request
    const visibility = hiddenCount.current
    const builtin = source instanceof File ? undefined : source
    setPicturePicker(undefined)
    setError('')
    setBusy(true)
    const session = builtin && pauseForSettings()
    if (builtin && session) setSettings({ ...session, kind: 'preparing', picture: builtin, edit: false })
    try {
      // 两种来源共用校验和工作图格式，确认开局时才替换当前局。
      const file = source instanceof File ? source : await fetchPicture(source.url, source.name, request.signal)
      if (request.signal.aborted) return
      const picture = await importPicture(file)
      if (request.signal.aborted) return
      const decoded = await decode(picture.blob)
      if (request.signal.aborted) return
      // 处理图片期间若切到过后台，先保留暂停状态，避免取消设置时自动继续。
      if (visibility !== hiddenCount.current || document.hidden) useGame.getState().pause()
      setSettings({ ...(session ?? pauseForSettings()), kind: 'ready', picture, image: decoded,
        edit: false, thumbnailUrl: builtin?.thumbnailUrl })
    } catch (reason) {
      if (request.signal.aborted) return
      if (session) closeSettings(session)
      setError(reason instanceof Error ? reason.message : '图片处理失败，请重试。')
    } finally {
      if (pictureRequest.current === request && !request.signal.aborted) {
        pictureRequest.current = null
        setBusy(false)
      }
    }
  }

  function startRound(picture: Picture, decoded: HTMLImageElement, grid: Grid, difficulty: Difficulty) {
    setSettings(undefined)
    setError('')
    setStorageError('')
    setSaved(null)
    setImage(decoded)
    // 同一张图也能重新开局，用局次标识重建画布和错误边界。
    setRound(n => n + 1)
    useGame.getState().start(picture, grid, difficulty)
    if (document.hidden) useGame.getState().pause()
  }

  function overwrite(label: string, action: Confirm['action']) {
    // 首页也可能有未恢复的存档，等读取完成后才能判断是否需要确认覆盖。
    if (loadingSave) return
    const current = game ?? saved?.game
    if (current && !complete(current)) setConfirm({ label, action,
      text: '此操作会覆盖最近一局存档，并重置本局进度、用时和移动次数。' })
    else void action()
  }

  function restore() {
    if (!saved || busy) return
    setError('')
    setImage(saved.image)
    setStatus('saved')
    setSaved(null)
    // 读取存档也会更新 Zustand，抑制这一次自动保存。
    restoreInProgress.current = true
    try {
      useGame.getState().restore(saved.game)
    } finally {
      restoreInProgress.current = false
    }
  }

  function askDelete() {
    setConfirm({ label: '删除存档', text: '最近一局的图片和进度将从此浏览器删除。', action: async () => {
      setBusy(true)
      try {
        await storage.remove()
        setSaved(null)
        setStorageError('')
      } catch (reason) {
        setStorageError(reason instanceof SaveConflict
          ? '存档已在其他标签页更新，请重新加载应用。' : '无法删除存档，请检查浏览器存储。')
      } finally {
        setBusy(false)
      }
    } })
  }

  function restart() {
    if (!game || !image) return
    overwrite('重新挑战', () => startRound(game, image, game, game.difficulty))
  }

  function editDifficulty() {
    if (game && image) setSettings({ ...pauseForSettings(), kind: 'ready', picture: game, image, edit: true })
  }

  function pickFile() {
    setPicturePicker(undefined)
    fileInput.current?.click()
  }

  function changePicture() { setPicturePicker('source') }
  function openBuiltinPictures() { setPicturePicker('builtin') }
  function closePicturePicker() {
    setPicturePicker(picturePicker === 'builtin' && game ? 'source' : undefined)
  }

  async function reload() {
    setReloading(true)
    await flushSave.current?.()
    window.location.reload()
  }

  return <div className={`${styles.app} ${game ? '' : styles.homePage}`}>
    <input ref={fileInput} type="file" accept="image/jpeg,image/png,image/webp,.jpg,.jpeg,.png,.webp"
      hidden aria-label="选择图片文件"
      onChange={e => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void selectPicture(file)
      }} />
    <header className={styles.top}>
      <div className={styles.brand}>
        <span className={styles.logo} aria-hidden="true"><i /></span>
        <strong>拼图工坊</strong>
      </div>
      {game && <button disabled={busy} onClick={changePicture}>更换图片</button>}
    </header>
    {error && <div className={styles.banner} role="alert">{error}
      <button onClick={() => setError('')} aria-label="关闭错误提示">×</button>
    </div>}

    {game ? <GameScreen game={game} image={image} round={round} busy={busy} status={status} offline={offline}
      preview={preview} onPreviewChange={setPreview} onChangePicture={changePicture} onEditDifficulty={editDifficulty} onRestart={restart}
      onRetrySave={() => { void flushSave.current?.() }} reloading={reloading} onReload={() => void reload()} />
      : <Home busy={busy} saved={saved?.game ?? null} storageError={storageError} offline={offline}
        onPick={pickFile} onOpenBuiltin={hasBuiltinPictures ? openBuiltinPictures : undefined}
        onImport={file => void selectPicture(file)} onRestore={restore} onDelete={askDelete} />}

    {picturePicker && <Dialog title={picturePicker === 'builtin' ? '选择内置图片' : '更换图片'}
      close={closePicturePicker} className={styles.picturePicker}>
      {picturePicker === 'builtin' ? <>
        <BuiltinPictures busy={busy} onSelect={picture => void selectPicture(picture)} />
        <footer className={ui.actions}>
          <button onClick={closePicturePicker}>{game ? '返回' : '取消'}</button>
        </footer>
      </> : <>
        <header className={ui.dialogHeader}><h2>更换图片</h2></header>
        <footer className={ui.actions}>
          <button onClick={closePicturePicker}>取消</button>
          {hasBuiltinPictures && <button autoFocus aria-haspopup="dialog" onClick={openBuiltinPictures}>选择内置图片</button>}
          <button autoFocus={!hasBuiltinPictures} className={ui.primary} onClick={pickFile}>选择本机图片</button>
        </footer>
      </>}
    </Dialog>}
    {settings && <SettingsDialog picture={settings.picture}
      thumbnailUrl={settings.kind === 'ready' ? settings.thumbnailUrl : settings.picture.thumbnailUrl}
      previewBlob={settings.kind === 'ready' ? settings.picture.blob : undefined}
      edit={settings.edit} current={game} cancel={cancelSettings} storageLoading={loadingSave}
      start={settings.kind === 'ready' ? (grid, difficulty) => overwrite(settings.edit ? '确认应用' : '覆盖并开始',
        () => startRound(settings.picture, settings.image, grid, difficulty)) : undefined} />}
    {confirm && <Dialog title={confirm.label === '删除存档' ? '删除本地存档' : '覆盖当前游戏'}
      close={() => setConfirm(undefined)}>
      <header className={ui.dialogHeader}>
        <h2>{confirm.label === '删除存档' ? '删除本地存档？' : '覆盖当前游戏？'}</h2>
        <p>{confirm.text}</p>
      </header>
      <footer className={ui.actions}>
        <button autoFocus onClick={() => setConfirm(undefined)}>取消</button>
        <button className={ui.primary} onClick={() => { setConfirm(undefined); void confirm.action() }}>
          {confirm.label}
        </button>
      </footer>
    </Dialog>}
  </div>
}

export default App
