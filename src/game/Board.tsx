import { memo, useCallback, useId, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent, Ref } from 'react'
import Konva from 'konva/lib/Core'
import { Stage, Layer } from 'react-konva/lib/ReactKonvaCore.js'
import { toWorld } from './rules'
import type { Game, Piece, Point, View } from './rules'
import { shapesFor, trace } from './jigsaw'
import { useGame } from './store'
import styles from './Board.module.css'

Konva.pixelRatio = Math.min(2, window.devicePixelRatio || 1)

const boardFill = '#f5f8ff'

// 提供给工作区外部按钮的视图操作。factor 是相对当前比例的缩放倍率。
export type BoardTools = { fit(): void; zoom(factor: number): void }
type Props = {
  game: Game; image: HTMLImageElement; paused: boolean
  guide: boolean; opacity: number; outlines: boolean; showNumbers: boolean
  tools: Ref<BoardTools>; onZoom: (scale: number) => void
}
type Drag = { node: Konva.Shape; origin: Point; index: number; keyboard?: true }
const directions: Record<string, Point> = {
  ArrowUp: { x: 0, y: -1 }, ArrowDown: { x: 0, y: 1 },
  ArrowLeft: { x: -1, y: 0 }, ArrowRight: { x: 1, y: 0 },
}

function drawNumber(ctx: Konva.Context, piece: Piece, scale: number, x = 0, y = 0) {
  const label = String(piece.id + 1)
  // 将数字限制在格子中心，避免盖住凹口，也限制放大后在屏幕上的字号。
  const fontSize = Math.min(piece.height * .42, piece.width * .68 / label.length, 24 / scale)
  const centerX = x + piece.width / 2
  const centerY = y + piece.height / 2
  ctx.save()
  ctx.font = `700 ${fontSize}px sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.lineJoin = 'round'
  ctx.lineWidth = fontSize * .18
  ctx.strokeStyle = '#162d4d'
  ctx.strokeText(label, centerX, centerY)
  ctx.fillStyle = '#fff'
  ctx.fillText(label, centerX, centerY)
  ctx.restore()
}

function Board({ game, image, paused, guide, opacity, outlines, showNumbers, tools, onZoom }: Props) {
  const { width, height, rows, cols, pieces } = game
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<Konva.Stage>(null)
  const base = useRef<Konva.Layer>(null)
  const resting = useRef<Konva.Layer>(null)
  const active = useRef<Konva.Layer>(null)
  const moving = useRef<Drag | null>(null)
  const selected = useRef<number>(undefined)
  const [keyboardStatus, setKeyboardStatus] = useState('')
  const keyboardHelp = useId()
  const nodes = useRef<Konva.Shape[]>([])
  const numbersVisible = useRef(showNumbers)
  const numberedLockedCount = showNumbers ? pieces.filter(p => p.locked).length : 0
  const view = useRef<View>({ x: 0, y: 0, scale: 1 })
  const [size, setSize] = useState({ width: 1, height: 1 })
  const shapes = useMemo(() => shapesFor(width, height, { rows, cols }), [width, height, rows, cols])

  useLayoutEffect(() => {
    const element = host.current!
    const observer = new ResizeObserver(([entry]) => {
      setSize({ width: entry.contentRect.width, height: entry.contentRect.height })
    })
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const applyView = useCallback((next: View) => {
    view.current = next
    // 三层共享 Stage 变换，拖动时在图层之间移动节点可以沿用原坐标。
    stage.current?.setAttrs({ x: next.x, y: next.y, scaleX: next.scale, scaleY: next.scale })
    if (host.current) {
      host.current.dataset.x = String(next.x)
      host.current.dataset.y = String(next.y)
      host.current.dataset.scale = String(next.scale)
    }
    onZoom(next.scale)
  }, [onZoom])

  const fit = useCallback(() => {
    let left = 0, top = 0, right = width, bottom = height
    for (const p of useGame.getState().game?.pieces ?? []) {
      const b = shapes[p.id].bounds
      left = Math.min(left, p.x + b.left)
      top = Math.min(top, p.y + b.top)
      right = Math.max(right, p.x + b.right)
      bottom = Math.max(bottom, p.y + b.bottom)
    }
    const scale = Math.min(6, Math.max(1, size.width - 44) / (right - left),
      Math.max(1, size.height - 44) / (bottom - top))
    applyView({ scale, x: (size.width - (right + left) * scale) / 2,
      y: (size.height - (bottom + top) * scale) / 2 })
  }, [applyView, width, height, shapes, size])

  const zoom = useCallback((factor: number, anchor: Point) => {
    // 用新的缩放比例重算偏移，让鼠标或视口中心下的同一点留在原处。
    const world = toWorld(anchor, view.current)
    const scale = Math.max(Math.min(.003, view.current.scale), Math.min(12, view.current.scale * factor))
    applyView({ scale, x: anchor.x - world.x * scale, y: anchor.y - world.y * scale })
  }, [applyView])

  useImperativeHandle(tools, () => ({
    fit, zoom: factor => zoom(factor, { x: size.width / 2, y: size.height / 2 }),
  }), [fit, size, zoom])

  useLayoutEffect(() => {
    if (size.width > 1 && size.height > 1) fit()
    // 工作区尺寸变化或更换工作图时自动调整视图。移动碎片时保留用户的缩放和平移。
  }, [fit, size])

  useLayoutEffect(() => {
    const layer = base.current!
    const layout = useGame.getState().game?.pieces
    if (!layout) return
    const board = new Konva.Shape({
      listening: false,
      sceneFunc(ctx) {
        ctx.beginPath()
        ctx.rect(0, 0, width, height)
        ctx.fillStyle = boardFill
        ctx.fill()
        if (guide) {
          ctx.save()
          ctx.globalAlpha = opacity / 100
          ctx.drawImage(image, 0, 0, width, height)
          ctx.restore()
        }
        ctx.strokeStyle = '#708bbd'
        ctx.lineWidth = Math.max(.7, Math.max(width, height) / 650)
        ctx.stroke()
        if (outlines) {
          ctx.beginPath()
          for (const p of layout) {
            ctx.save()
            ctx.translate(p.targetX, p.targetY)
            trace(ctx, shapes[p.id].segments)
            ctx.restore()
          }
          ctx.strokeStyle = '#90a6ce'
          ctx.lineWidth *= .65
          ctx.stroke()
        }
        if (numbersVisible.current) {
          // 归位后由碎片绘制该位置的编号，底板只绘制尚未归位的目标。
          for (const p of useGame.getState().game?.pieces ?? []) {
            if (!p.locked) drawNumber(ctx, p, view.current.scale, p.targetX, p.targetY)
          }
        }
      },
    })
    layer.add(board)
    return () => { board.destroy() }
  }, [width, height, guide, image, opacity, outlines, shapes])

  const returnNode = useCallback((node: Konva.Shape) => {
    node.moveTo(resting.current!)
    node.shadowEnabled(false)
  }, [])

  const cancelDrag = useCallback(() => {
    const drag = moving.current
    if (!drag) return
    // stopDrag 可能触发 dragend。先清掉引用，取消时才不会提交移动。
    moving.current = null
    if (!drag.keyboard) drag.node.stopDrag()
    drag.node.position(drag.origin)
    returnNode(drag.node)
    drag.node.zIndex(drag.index)
  }, [returnNode])

  const clearKeyboard = useCallback(() => {
    if (moving.current?.keyboard) cancelDrag()
    if (selected.current === undefined) return
    nodes.current[selected.current]?.setAttr('keyboardSelected', false)
    selected.current = undefined
    setKeyboardStatus('')
  }, [cancelDrag])

  function keepPieceInView(position: Point, width: number, height: number) {
    const { x, y, scale } = view.current
    const center = { x: x + (position.x + width / 2) * scale, y: y + (position.y + height / 2) * scale }
    const visible = {
      x: Math.max(24, Math.min(size.width - 24, center.x)),
      y: Math.max(24, Math.min(size.height - 24, center.y)),
    }
    if (visible.x !== center.x || visible.y !== center.y) {
      applyView({ x: x + visible.x - center.x, y: y + visible.y - center.y, scale })
    }
  }

  function moveWithKeyboard(e: ReactKeyboardEvent<HTMLDivElement>) {
    const state = useGame.getState()
    const drag = moving.current
    if (state.paused || !state.game || (drag && !drag.keyboard) || e.altKey || e.metaKey || e.ctrlKey) return
    const direction = Object.hasOwn(directions, e.key) ? directions[e.key] : undefined
    const piece = selected.current === undefined ? undefined : state.game.pieces[selected.current]
    if (!direction && e.key !== 'Enter' && (e.key !== 'Escape' || !piece)) return
    e.preventDefault()
    if (e.key === 'Escape') { clearKeyboard(); setKeyboardStatus('已取消选择'); return }
    if (e.key === 'Enter' && e.repeat) return

    // 拿起后方向键移动节点，按 Enter 提交落点。未拿起时方向键在未归位碎片间循环选择。
    if (drag && piece) {
      if (direction) {
        const step = Math.max(1, Math.floor(Math.min(piece.width, piece.height) * .15)) * (e.shiftKey ? 5 : 1)
        const position = {
          x: Math.round(drag.node.x()) + direction.x * step,
          y: Math.round(drag.node.y()) + direction.y * step,
        }
        drag.node.position(position)
        keepPieceInView(position, piece.width, piece.height)
        setKeyboardStatus(`碎片 ${piece.id + 1}，位置 ${position.x}，${position.y}`)
      } else {
        const position = drag.node.position()
        moving.current = null
        returnNode(drag.node)
        clearKeyboard()
        state.drop(piece.id, position)
        setKeyboardStatus(useGame.getState().game?.pieces[piece.id].locked ? '碎片已归位' : '碎片已放下')
      }
      return
    }

    if (e.key === 'Enter' && piece && !piece.locked) {
      const node = nodes.current[piece.id]
      if (!node || !active.current || !state.beginDrag(piece.id)) return
      moving.current = { node, origin: { x: piece.x, y: piece.y }, index: node.zIndex(), keyboard: true }
      node.moveTo(active.current)
      setKeyboardStatus(`已拿起碎片 ${piece.id + 1}，用方向键移动`)
      return
    }

    const loose = state.game.pieces.filter(p => !p.locked)
    if (!loose.length) return
    const current = loose.findIndex(p => p.id === selected.current)
    const backwards = direction && direction.x + direction.y < 0
    const next = current < 0 ? (backwards ? loose.length - 1 : 0)
      : (current + (backwards ? -1 : 1) + loose.length) % loose.length
    clearKeyboard()
    const target = loose[next]
    selected.current = target.id
    nodes.current[target.id]?.setAttr('keyboardSelected', true)
    keepPieceInView(target, target.width, target.height)
    setKeyboardStatus(`已选中碎片 ${target.id + 1}，按 Enter 拿起`)
  }

  // React 管理图层的生命周期。碎片节点由 Konva 管理，便于拖动时直接换层。
  useLayoutEffect(() => {
    const layer = resting.current!
    const layout = useGame.getState().game!.pieces
    nodes.current = layout.map(p => {
      const { segments, bounds } = shapes[p.id]
      // 从共享图片采样，采样范围包含凸起。实际显示区域再按凹凸路径裁切。
      const sx = Math.max(0, Math.floor(p.targetX + bounds.left))
      const sy = Math.max(0, Math.floor(p.targetY + bounds.top))
      const sw = Math.min(width, Math.ceil(p.targetX + bounds.right)) - sx
      const sh = Math.min(height, Math.ceil(p.targetY + bounds.bottom)) - sy
      const node = new Konva.Shape({
        x: p.x, y: p.y, fill: boardFill, perfectDrawEnabled: false,
        shadowColor: '#162d4d', shadowBlur: 12, shadowOffset: { x: 2, y: 5 },
        shadowOpacity: .40, shadowEnabled: false, shadowForStrokeEnabled: false,
        sceneFunc(ctx, shape) {
          ctx.beginPath()
          trace(ctx, segments)
          ctx.fillShape(shape)
          ctx.save()
          ctx.clip()
          ctx.drawImage(image, sx, sy, sw, sh, sx - p.targetX, sy - p.targetY, sw, sh)
          if (numbersVisible.current) drawNumber(ctx, p, view.current.scale)
          ctx.restore()
          const highlighted = shape.getAttr('keyboardSelected') === true
          ctx.strokeStyle = highlighted ? '#2452c5' : '#162d4d66'
          ctx.lineWidth = highlighted ? 3 / view.current.scale
            : Math.min(Math.min(p.width, p.height) * .08, Math.max(.35, width / 1100))
          ctx.stroke()
        },
        // 命中区域沿用裁切轮廓，凹口留出的空白可以用来平移工作区。
        hitFunc(ctx, shape) {
          ctx.beginPath()
          trace(ctx, segments)
          ctx.fillShape(shape)
        },
      })
      node.on('dragstart', () => {
        if (moving.current || !useGame.getState().beginDrag(p.id)) {
          node.stopDrag()
          const original = useGame.getState().game?.pieces[p.id]
          if (original) node.position({ x: original.x, y: original.y })
          return
        }
        const { x, y } = useGame.getState().game!.pieces[p.id]
        moving.current = { node, origin: { x, y }, index: node.zIndex() }
        // 持续拖动只重绘活动层，由 Konva 逐帧更新节点。松手后再提交碎片坐标。
        node.moveTo(active.current!)
        node.shadowEnabled(true)
      })
      node.on('dragend', () => {
        if (moving.current?.node !== node) return
        moving.current = null
        returnNode(node)
        useGame.getState().drop(p.id, node.position())
      })
      node.on('mouseenter', () => { host.current!.style.cursor = 'grab' })
      node.on('mouseleave', () => { if (host.current) host.current.style.cursor = '' })
      layer.add(node)
      return node
    })
    return () => {
      cancelDrag()
      nodes.current.forEach(node => node.destroy())
      nodes.current = []
    }
  }, [image, shapes, width, height, cancelDrag, returnNode])

  useLayoutEffect(() => {
    const toggled = numbersVisible.current !== showNumbers
    numbersVisible.current = showNumbers
    if (toggled || showNumbers) base.current?.batchDraw()
    if (toggled) {
      resting.current?.batchDraw()
      active.current?.batchDraw()
    }
  }, [showNumbers, numberedLockedCount])

  useLayoutEffect(() => {
    if (paused) {
      clearKeyboard()
      cancelDrag()
    }
    // 已归位的碎片置于底部，避免挡住仍可拖动的碎片。
    const ordered = [...pieces].sort((a, b) => Number(b.locked) - Number(a.locked) || a.z - b.z)
    for (const [index, p] of ordered.entries()) {
      const node = nodes.current[p.id]
      if (!node || node === moving.current?.node) continue
      node.position({ x: p.x, y: p.y })
      node.draggable(!paused && !p.locked)
      node.listening(!paused && !p.locked)
      if (node.zIndex() !== index) node.zIndex(index)
    }
  }, [pieces, paused, cancelDrag, clearKeyboard])

  useLayoutEffect(() => {
    const element = host.current!
    const konva = stage.current!
    let space = false
    let pan: { id: number; origin: Point; view: View } | undefined
    const keydown = (e: KeyboardEvent) => {
      if (e.code === 'Space' &&
        (e.target === element || (e.target === document.body && element.matches(':hover'))) &&
        !useGame.getState().paused && !document.querySelector('dialog[open]')) {
        e.preventDefault()
        space = true
      }
    }
    const keyup = (e: KeyboardEvent) => { if (e.code === 'Space') space = false }
    const blur = () => { space = false }
    const local = (e: MouseEvent) => {
      const rect = element.getBoundingClientRect()
      return { x: e.clientX - rect.left, y: e.clientY - rect.top }
    }
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || !e.isPrimary || useGame.getState().paused) return
      clearKeyboard()
      if (moving.current) return
      if (e.pointerType === 'mouse') element.focus({ preventScroll: true })
      const origin = local(e)
      if (!space && konva.getIntersection(origin)) return
      // 取消 pointerdown 以抑制兼容鼠标事件。捕获阶段也会拦截平移手势的触摸事件，防止 Konva 同时拖起碎片。
      e.preventDefault()
      pan = { origin, id: e.pointerId, view: view.current }
      element.setPointerCapture(e.pointerId)
      element.style.cursor = 'grabbing'
    }
    const move = (e: PointerEvent) => {
      if (pan?.id !== e.pointerId || useGame.getState().paused) return
      const p = local(e)
      applyView({ ...pan.view, x: pan.view.x + p.x - pan.origin.x, y: pan.view.y + p.y - pan.origin.y })
    }
    const end = (e: PointerEvent) => {
      if (e.type === 'pointercancel') cancelDrag()
      if (pan?.id !== e.pointerId) return
      pan = undefined
      element.style.cursor = ''
    }
    const suppress = (e: Event) => { if (pan) e.stopPropagation() }
    const wheel = (e: WheelEvent) => {
      e.preventDefault()
      if (!useGame.getState().paused && !moving.current) {
        zoom(Math.exp(-e.deltaY * (e.deltaMode === 1 ? .045 : .0015)), local(e))
      }
    }
    window.addEventListener('keydown', keydown)
    window.addEventListener('keyup', keyup)
    window.addEventListener('blur', blur)
    element.addEventListener('pointerdown', down)
    element.addEventListener('pointermove', move)
    element.addEventListener('pointerup', end)
    element.addEventListener('pointercancel', end)
    element.addEventListener('lostpointercapture', end)
    element.addEventListener('mousedown', suppress, true)
    element.addEventListener('touchstart', suppress, true)
    element.addEventListener('wheel', wheel, { passive: false })
    return () => {
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', blur)
      element.removeEventListener('pointerdown', down)
      element.removeEventListener('pointermove', move)
      element.removeEventListener('pointerup', end)
      element.removeEventListener('pointercancel', end)
      element.removeEventListener('lostpointercapture', end)
      element.removeEventListener('mousedown', suppress, true)
      element.removeEventListener('touchstart', suppress, true)
      element.removeEventListener('wheel', wheel)
    }
  }, [applyView, cancelDrag, clearKeyboard, zoom])

  return <div ref={host} className={styles.canvas} data-testid="puzzle-canvas"
    aria-label="拼图工作区" aria-describedby={keyboardHelp} tabIndex={paused ? -1 : 0} role="region"
    onKeyDown={moveWithKeyboard} onBlur={clearKeyboard}>
    <Stage ref={stage} width={size.width} height={size.height}>
      <Layer ref={base} listening={false} name="board" />
      <Layer ref={resting} name="resting-pieces" />
      <Layer ref={active} name="active-piece" />
    </Stage>
    <p id={keyboardHelp} className={styles.keyboardHelp}>方向键选块，Enter 拿起或放下。拿起后用方向键移动，Shift 加速，Esc 取消。</p>
    <div className={styles.keyboardStatus} role="status">{keyboardStatus}</div>
  </div>
}

export default memo(Board, (a, b) =>
  a.game.pieces === b.game.pieces && a.image === b.image && a.paused === b.paused &&
  a.guide === b.guide && a.opacity === b.opacity && a.outlines === b.outlines && a.showNumbers === b.showNumbers,
)
