import { useEffect, useState } from 'react'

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
