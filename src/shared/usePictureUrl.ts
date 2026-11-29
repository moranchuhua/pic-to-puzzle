import { useEffect, useState } from 'react'

// 管理预览用的对象 URL。图片切换期间返回 undefined，避免短暂显示上一张图。
export function usePictureUrl(blob: Blob | undefined) {
  const [url, setUrl] = useState<{ blob: Blob; url: string }>()
  useEffect(() => {
    if (!blob) return
    const next = URL.createObjectURL(blob)
    setUrl({ blob, url: next })
    return () => URL.revokeObjectURL(next)
  }, [blob])
  return url?.blob === blob ? url?.url : undefined
}
