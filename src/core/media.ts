/**
 * Files the agent hands to the user arrive as `MEDIA:<path>` directives in its
 * reply (the same convention Hermes Desktop renders). We lift them out of the
 * text and show them as file chips.
 */

const MEDIA_RE = /[`"']?MEDIA:\s*(`[^`\n]+`|"[^"\n]+"|'[^'\n]+'|[^\s`"'<>)\]]+)[`"']?/g
const TRAILING = '.,;:!?'

function unquote(v: string): { path: string; quoted: boolean } {
  const t = v.trim()
  const q = t[0]
  if (q && q === t[t.length - 1] && ['"', "'", '`'].includes(q) && t.length > 1) return { path: t.slice(1, -1), quoted: true }
  return { path: t, quoted: false }
}

function plausible(path: string): boolean {
  return path.includes('/') || path.includes('\\') || /\.[^.]/.test(path)
}

export interface MediaRef {
  path: string
  name: string
  ext: string
  kind: 'image' | 'markdown' | 'html' | 'text' | 'pdf' | 'audio' | 'video' | 'other'
}

const KIND_BY_EXT: Record<string, MediaRef['kind']> = {
  png: 'image', jpg: 'image', jpeg: 'image', gif: 'image', webp: 'image', svg: 'image', bmp: 'image',
  md: 'markdown', markdown: 'markdown',
  html: 'html', htm: 'html',
  txt: 'text', log: 'text', json: 'text', csv: 'text', yaml: 'text', yml: 'text', py: 'text', ts: 'text', js: 'text', sh: 'text',
  pdf: 'pdf',
  mp3: 'audio', wav: 'audio', ogg: 'audio', m4a: 'audio', flac: 'audio',
  mp4: 'video', webm: 'video', mov: 'video',
}

export function mediaRef(path: string): MediaRef {
  const clean = path.replace(/^file:\/\//, '')
  const name = clean.split(/[\\/]/).pop() || clean
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1).toLowerCase() : ''
  return { path: clean, name, ext, kind: KIND_BY_EXT[ext] ?? 'other' }
}

/** Split reply text into prose (directives removed) and the files it delivers. */
export function extractMedia(text: string): { text: string; media: MediaRef[] } {
  const media: MediaRef[] = []
  const seen = new Set<string>()
  const out = text.replace(MEDIA_RE, (match, raw: string) => {
    let { path, quoted } = unquote(raw)
    let trailer = ''
    if (!quoted) {
      while (path.length && TRAILING.includes(path[path.length - 1]) && plausible(path.slice(0, -1))) {
        trailer = path[path.length - 1] + trailer
        path = path.slice(0, -1)
      }
    }
    if (!plausible(path)) return match
    if (!seen.has(path)) {
      seen.add(path)
      media.push(mediaRef(path))
    }
    return trailer
  })
  return { text: out.replace(/\n{3,}/g, '\n\n').trim(), media }
}
