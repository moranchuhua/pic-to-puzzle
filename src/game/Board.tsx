import { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Ref } from 'react'
import Konva from 'konva/lib/Core'
import { Stage, Layer } from 'react-konva/lib/ReactKonvaCore.js'
import { toWorld } from '../game'
import type { Game, Point, View } from '../game'
import { shapesFor, trace } from '../jigsaw'
import { useGame } from '../store'
import styles from './Board.module.css'

Konva.pixelRatio = Math.min(2, window.devicePixelRatio || 1)

const boardFill = '#f5f8ff'

export type BoardTools = { fit(): void; zoom(factor: number): void }
type Props = {
  game: Game; image: HTMLImageElement; paused: boolean
  guide: boolean; opacity: number; outlines: boolean
  tools: Ref<BoardTools>; onZoom: (scale: number) => void
}
type Drag = { node: Konva.Shape; origin: Point; index: number }

function Board({ game, image, paused, guide, opacity, outlines, tools, onZoom }: Props) {
  const { width, height, rows, cols, pieces } = game
  const host = useRef<HTMLDivElement>(null)
  const stage = useRef<Konva.Stage>(null)
  const base = useRef<Konva.Layer>(null)
  const resting = useRef<Konva.Layer>(null)
  const active = useRef<Konva.Layer>(null)
  const moving = useRef<Drag | null>(null)
  const nodes = useRef<Konva.Shape[]>([])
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

  function applyView(next: View) {
    view.current = next
    // 三层共享 Stage 变换，拖动时在图层之间移动节点可以沿用原坐标。
    stage.current?.setAttrs({ x: next.x, y: next.y, scaleX: next.scale, scaleY: next.scale })
    if (host.current) {
      host.current.dataset.x = String(next.x)
      host.current.dataset.y = String(next.y)
      host.current.dataset.scale = String(next.scale)
    }
    onZoom(next.scale)
  }

  function fit() {
    let left = 0, top = 0, right = width, bottom = height
    for (const p of pieces) {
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
  }

  function zoom(factor: number, anchor: Point) {
    // 用新的缩放比例重算偏移，让鼠标或视口中心下的同一点留在原处。
    const world = toWorld(anchor, view.current)
    const scale = Math.max(Math.min(.003, view.current.scale), Math.min(12, view.current.scale * factor))
    applyView({ scale, x: anchor.x - world.x * scale, y: anchor.y - world.y * scale })
  }

  useImperativeHandle(tools, () => ({
    fit, zoom: factor => zoom(factor, { x: size.width / 2, y: size.height / 2 }),
  }))

  useLayoutEffect(() => {
    if (size.width > 1 && size.height > 1) fit()
    // 工作区尺寸变化或更换工作图时自动调整视图。移动碎片时保留用户的缩放和平移。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [size, image])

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
      },
    })
    layer.add(board)
    return () => { board.destroy() }
  }, [width, height, guide, image, opacity, outlines, shapes])

  function returnNode(node: Konva.Shape) {
    node.moveTo(resting.current!)
    node.shadowEnabled(false)
  }

  function cancelDrag() {
    const drag = moving.current
    if (!drag) return
    // stopDrag 可能触发 dragend。先清掉引用，取消时才不会提交移动。
    moving.current = null
    drag.node.stopDrag()
    drag.node.position(drag.origin)
    returnNode(drag.node)
    drag.node.zIndex(drag.index)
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
          ctx.restore()
          ctx.strokeStyle = '#162d4d66'
          ctx.lineWidth = Math.min(Math.min(p.width, p.height) * .08, Math.max(.35, width / 1100))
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
        if (!useGame.getState().beginDrag(p.id)) {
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
  }, [image, shapes, width, height])

  useLayoutEffect(() => {
    if (paused) cancelDrag()
    const ordered = [...pieces].sort((a, b) => Number(b.locked) - Number(a.locked) || a.z - b.z)
    for (const [index, p] of ordered.entries()) {
      const node = nodes.current[p.id]
      if (!node || node === moving.current?.node) continue
      node.position({ x: p.x, y: p.y })
      node.draggable(!paused && !p.locked)
      node.listening(!paused && !p.locked)
      if (node.zIndex() !== index) node.zIndex(index)
    }
  }, [pieces, paused])

  useLayoutEffect(() => {
    const element = host.current!
    const konva = stage.current!
    let space = false
    let pan: { id: number; origin: Point; view: View } | undefined
    const keydown = (e: KeyboardEvent) => {
      const editing = e.target instanceof Element &&
        Boolean(e.target.closest('input, textarea, select, [contenteditable="true"]'))
      if (e.code === 'Space' && !editing &&
        (e.target === document.body || e.target === element || element.matches(':hover')) &&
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
      if (e.button !== 0 || !e.isPrimary || moving.current || useGame.getState().paused) return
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
    // 监听器通过 ref 和 Zustand 读取最新视图及游戏状态，挂载时只注册一次。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return <div ref={host} className={styles.canvas} data-testid="puzzle-canvas"
    aria-label="拼图工作区" tabIndex={0} role="region">
    <Stage ref={stage} width={size.width} height={size.height}>
      <Layer ref={base} listening={false} name="board" />
      <Layer ref={resting} name="resting-pieces" />
      <Layer ref={active} name="active-piece" />
    </Stage>
  </div>
}

export default memo(Board, (a, b) =>
  a.game.pieces === b.game.pieces && a.image === b.image && a.paused === b.paused &&
  a.guide === b.guide && a.opacity === b.opacity && a.outlines === b.outlines,
)
