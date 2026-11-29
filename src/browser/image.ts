import type { Picture } from '../game/rules'

const maxBytes = 60 * 1024 * 1024
const maxSourcePixels = 40_000_000
const pngSignature = [137, 80, 78, 71, 13, 10, 26, 10]
const unreadable = '无法解码此图片，文件可能已损坏。'

function tag(bytes: Uint8Array, offset: number) {
  return String.fromCharCode(...bytes.subarray(offset, offset + 4))
}

async function jpegDimensions(file: Blob) {
  // 跳过元数据段，每次只读取一个窗口，直到遇到首个图像帧。
  let offset = 2
  let start = 0
  let view = new DataView(new ArrayBuffer(0))
  while (offset + 2 <= file.size) {
    if (offset + 9 > start + view.byteLength) {
      start = offset
      view = new DataView(await file.slice(start, start + 64 * 1024).arrayBuffer())
    }
    const i = offset - start
    if (view.getUint8(i) !== 0xff) break
    const marker = view.getUint8(i + 1)
    if (marker === 0xff) { offset++; continue }
    if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { offset += 2; continue }
    if (marker === 0 || marker === 0xd8 || marker === 0xd9 || marker === 0xda || i + 4 > view.byteLength) break
    const size = view.getUint16(i + 2)
    if (size < 2 || offset + 2 + size > file.size) break
    if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
      if (size < 8 || i + 9 > view.byteLength) break
      return { width: view.getUint16(i + 7), height: view.getUint16(i + 5) }
    }
    offset += 2 + size
  }
  throw new Error(unreadable)
}

function webpDimensions(bytes: Uint8Array, fileSize: number) {
  if (bytes.length < 25) throw new Error(unreadable)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const length = view.getUint32(16, true)
  if (20 + length > fileSize || 12 + length > view.getUint32(4, true)) throw new Error(unreadable)
  // 扩展头和无损头保存的是尺寸减一，有损帧直接保存像素尺寸。
  const chunk = tag(bytes, 12)
  if (chunk === 'VP8X' && length >= 10 && bytes.length >= 30) {
    const read24 = (offset: number) => view.getUint16(offset, true) + bytes[offset + 2] * 65536
    return { width: 1 + read24(24), height: 1 + read24(27) }
  }
  if (chunk === 'VP8L' && length >= 5 && bytes[20] === 0x2f) {
    const bits = view.getUint32(21, true)
    return { width: 1 + (bits & 0x3fff), height: 1 + ((bits >>> 14) & 0x3fff) }
  }
  if (chunk === 'VP8 ' && length >= 10 && bytes.length >= 30 &&
    bytes[23] === 0x9d && bytes[24] === 0x01 && bytes[25] === 0x2a) {
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff }
  }
  throw new Error(unreadable)
}

function pngDimensions(bytes: Uint8Array) {
  if (bytes.length < 24 || tag(bytes, 12) !== 'IHDR') throw new Error(unreadable)
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (view.getUint32(8) !== 13) throw new Error(unreadable)
  return { width: view.getUint32(16), height: view.getUint32(20) }
}

// 返回已解码的图像供画布使用。无论成功或失败，都释放临时对象 URL。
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

// 将内置资源包装成 File，name 是难度弹窗和存档使用的显示名称。
export async function fetchPicture(url: string, name: string): Promise<File> {
  try {
    const response = await fetch(url)
    if (response.ok) return new File([await response.blob()], name)
  } catch {
    // 网络中断和响应读取失败共用同一条提示。
  }
  throw new Error('无法加载内置图片，请重试。')
}

// 解码前检查文件体积和原图像素数，最终返回画布与存档共用的 PNG 工作图。
export async function importPicture(file: File): Promise<Picture> {
  if (file.size > maxBytes) throw new Error('图片超过 60 MiB，请选择较小的文件。')
  // 先检查文件签名，再用浏览器解码确认图片完整。扩展名和文件声明的 MIME 类型都可能不准确。
  const b = new Uint8Array(await file.slice(0, 30).arrayBuffer())
  const png = pngSignature.every((byte, i) => byte === b[i])
  const jpeg = b[0] === 255 && b[1] === 216 && b[2] === 255
  const webp = tag(b, 0) === 'RIFF' && tag(b, 8) === 'WEBP'
  if (!png && !jpeg && !webp) throw new Error('无法识别图片格式，请选择 JPG、PNG 或 WebP。')
  const mime = png ? 'image/png' : jpeg ? 'image/jpeg' : 'image/webp'
  const source = png ? pngDimensions(b) : jpeg ? await jpegDimensions(file) : webpDimensions(b, file.size)
  if (!source.width || !source.height) throw new Error(unreadable)
  if (source.width * source.height > maxSourcePixels) throw new Error('原图超过 4000 万像素，请缩小后重试。')
  let image: HTMLImageElement
  try {
    image = await decode(file.slice(0, file.size, mime))
  } catch {
    throw new Error(unreadable)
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
