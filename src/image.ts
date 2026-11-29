import type { Picture } from './game'

const maxBytes = 60 * 1024 * 1024

export async function decode(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob)
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    return image
  } finally {
    URL.revokeObjectURL(url)
  }
}

export async function importPicture(file: File): Promise<Picture> {
  if (file.size > maxBytes) throw new Error('图片超过 60 MiB，请选择较小的文件。')
  // 先检查文件签名，再用浏览器解码确认图片完整。扩展名和文件声明的 MIME 类型都可能不准确。
  const b = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, i) => byte === b[i])
  const jpeg = b[0] === 255 && b[1] === 216 && b[2] === 255
  const webp = String.fromCharCode(...b.slice(0, 4)) === 'RIFF' &&
    String.fromCharCode(...b.slice(8, 12)) === 'WEBP'
  if (!png && !jpeg && !webp) throw new Error('无法识别图片格式，请选择 JPG、PNG 或 WebP。')
  const mime = png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp'
  let image: HTMLImageElement
  try {
    image = await decode(file.slice(0, file.size, mime))
  } catch {
    throw new Error('无法解码此图片，文件可能已损坏。')
  }
  const scale = Math.min(1, 1800 / Math.max(image.naturalWidth, image.naturalHeight))
  const width = Math.round(image.naturalWidth * scale)
  const height = Math.round(image.naturalHeight * scale)
  if (Math.min(width, height) < 20) throw new Error('缩放后的图片宽和高都必须至少为 20 像素。')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  try {
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('无法处理此图片，请重试。')
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, 0, 0, width, height)
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob(result => result ? resolve(result) : reject(new Error('无法生成工作图片。')), 'image/png')
    })
    return { blob, name: file.name, width, height }
  } finally {
    // PNG Blob 已独立生成，可以释放临时画布的像素缓冲。
    canvas.width = 0
    canvas.height = 0
  }
}
