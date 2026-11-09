import type { OutgoingFile } from './app.svelte'

const MAX_EDGE = 2048
const PASS_THROUGH_BYTES = 1_500_000
export const MAX_FILE_BYTES = 25 * 1024 * 1024

let counter = 0

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader()
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '')
    r.onerror = () => reject(r.error)
    r.readAsDataURL(blob)
  })
}

function kindOf(file: File): OutgoingFile['kind'] {
  if (file.type.startsWith('image/') && file.type !== 'image/svg+xml') return 'image'
  if (file.type === 'application/pdf' || /\.pdf$/i.test(file.name)) return 'pdf'
  return 'file'
}

/** Downscale large photos on the phone; small or animated images pass through. */
async function shrinkImage(file: File): Promise<{ blob: Blob; name: string }> {
  if (file.type === 'image/gif' || file.size <= PASS_THROUGH_BYTES) return { blob: file, name: file.name }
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
    return { blob, name: `${(file.name || 'photo').replace(/\.[^.]+$/, '')}.jpg` }
  } catch {
    return { blob: file, name: file.name }
  }
}

export async function prepareAttachment(file: File): Promise<OutgoingFile> {
  const kind = kindOf(file)
  const key = `att-${Date.now()}-${++counter}`
  // Pasted screenshots often have no name.
  const fallback = kind === 'image' ? `pasted-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png` : 'file'
  const original = file.name || fallback
  if (kind === 'image') {
    const { blob, name } = await shrinkImage(file)
    return {
      kind, key, name: name || original, mime: blob.type || file.type, size: blob.size,
      base64: await toBase64(blob), previewUrl: URL.createObjectURL(blob),
    }
  }
  if (file.size > MAX_FILE_BYTES) throw new Error(`${original} is larger than 25 MB`)
  return { kind, key, name: original, mime: file.type, size: file.size, base64: await toBase64(file), previewUrl: '' }
}

/** Files carried by a paste or drop event (screenshots, copied images, files). */
export function filesFrom(data: DataTransfer | null): File[] {
  if (!data) return []
  const out: File[] = []
  for (const item of data.items ?? []) {
    if (item.kind === 'file') {
      const f = item.getAsFile()
      if (f) out.push(f)
    }
  }
  if (out.length === 0 && data.files) out.push(...data.files)
  return out
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
