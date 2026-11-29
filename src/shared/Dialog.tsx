import { useEffect, useRef } from 'react'
import type { ReactNode } from 'react'
import styles from './Ui.module.css'

export function Dialog({ title, children, close, className = '' }: {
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
