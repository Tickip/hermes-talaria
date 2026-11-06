import type { OutgoingImage } from './app.svelte'

const MAX_EDGE = 2048
const PASS_THROUGH_BYTES = 1_500_000

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

/** Downscale large photos on the phone before upload; small or animated images pass through. */
export async function prepareImage(file: File): Promise<OutgoingImage> {
  const previewUrl = URL.createObjectURL(file)
  if (file.type === 'image/gif' || file.size <= PASS_THROUGH_BYTES) {
    return { name: file.name || 'image', base64: await toBase64(file), previewUrl }
  }
  try {
    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_EDGE / Math.max(bitmap.width, bitmap.height))
    const w = Math.round(bitmap.width * scale)
    const h = Math.round(bitmap.height * scale)
    const canvas = document.createElement('canvas')
    canvas.width = w
    canvas.height = h
    canvas.getContext('2d')!.drawImage(bitmap, 0, 0, w, h)
    bitmap.close()
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/jpeg', 0.86),
    )
    const base = (file.name || 'photo').replace(/\.[^.]+$/, '')
    return { name: `${base}.jpg`, base64: await toBase64(blob), previewUrl }
  } catch {
    return { name: file.name || 'image', base64: await toBase64(file), previewUrl }
  }
}
