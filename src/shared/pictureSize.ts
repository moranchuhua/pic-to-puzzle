export const maxPictureBytes = 60 * 1024 * 1024
export const maxSourcePixels = 40_000_000

export function workingPictureSize(width: number, height: number) {
  const scale = Math.min(1, 1800 / Math.max(width, height))
  return { width: Math.round(width * scale), height: Math.round(height * scale) }
}
