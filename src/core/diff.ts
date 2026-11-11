/**
 * File-edit diffs for tool cards. Hermes edits files three ways, and each
 * leaves a different trace:
 *  - `patch` (replace mode): args {path, old_string, new_string}; its result
 *    carries a unified `diff` when it succeeded
 *  - `patch` (V4A mode): args {patch: "*** Begin Patch …"}
 *  - `write_file`: args {path, content} (the whole new file)
 * Live events may also carry `inline_diff` (terminal-rendered, with colour codes).
 */

export type DiffLineKind = 'add' | 'del' | 'ctx' | 'hunk' | 'file'
export interface DiffLine {
  kind: DiffLineKind
  text: string
}
export interface FileDiff {
  path: string
  lines: DiffLine[]
  added: number
  removed: number
  /** The whole file was (re)written: shown as additions only. */
  whole?: boolean
}

const EDIT_TOOLS = new Set(['patch', 'write_file', 'edit_file', 'str_replace', 'apply_patch'])
export const isEditTool = (name: string) => EDIT_TOOLS.has(name)

const ANSI = /\x1b\[[0-9;]*[A-Za-z]/g
const s = (v: unknown) => (typeof v === 'string' ? v : '')

/** Result as an object when it is JSON (history keeps edit results as a JSON string). */
export function parseResult(result: unknown): Record<string, unknown> | null {
  if (result && typeof result === 'object' && !Array.isArray(result)) return result as Record<string, unknown>
  if (typeof result === 'string' && result.trim().startsWith('{')) {
    try {
      const v = JSON.parse(result)
      return v && typeof v === 'object' ? (v as Record<string, unknown>) : null
    } catch {
      return null
    }
  }
  return null
}

function count(lines: DiffLine[]) {
  return { added: lines.filter((l) => l.kind === 'add').length, removed: lines.filter((l) => l.kind === 'del').length }
}

/** A unified diff (git/difflib style) as display lines. */
export function parseUnified(text: string, fallbackPath = ''): FileDiff | null {
  const src = text.replace(ANSI, '').replace(/\r\n/g, '\n')
  if (!/^(@@|\+\+\+|---|[+-])/m.test(src)) return null
  let path = fallbackPath
  const lines: DiffLine[] = []
  for (const raw of src.split('\n')) {
    if (raw.startsWith('+++ ')) {
      const p = raw.slice(4).replace(/^b\//, '').trim()
      if (p && p !== '/dev/null') path = path || p
      continue
    }
    if (raw.startsWith('--- ')) continue
    if (raw.startsWith('diff ') || raw.startsWith('index ')) continue
    if (raw.startsWith('@@')) lines.push({ kind: 'hunk', text: raw })
    else if (raw.startsWith('+')) lines.push({ kind: 'add', text: raw.slice(1) })
    else if (raw.startsWith('-')) lines.push({ kind: 'del', text: raw.slice(1) })
    else if (raw.startsWith(' ')) lines.push({ kind: 'ctx', text: raw.slice(1) })
    else if (raw === '\\ No newline at end of file') continue
    else if (raw.trim()) lines.push({ kind: 'ctx', text: raw })
  }
  while (lines.length && lines[lines.length - 1].kind === 'ctx' && !lines[lines.length - 1].text) lines.pop()
  if (!lines.some((l) => l.kind === 'add' || l.kind === 'del')) return null
  return { path, lines, ...count(lines) }
}

/** Line diff of two texts (LCS), for replace-mode patches without a stored diff. */
export function diffTexts(oldText: string, newText: string, path = ''): FileDiff {
  const a = oldText.replace(/\r\n/g, '\n').split('\n')
  const b = newText.replace(/\r\n/g, '\n').split('\n')
  const lines: DiffLine[] = []
  if (a.length * b.length > 250_000) {
    for (const t of a) lines.push({ kind: 'del', text: t })
    for (const t of b) lines.push({ kind: 'add', text: t })
    return { path, lines, ...count(lines) }
  }
  // dp[i][j] = LCS length of a[i:] and b[j:]
  const dp: Uint32Array[] = Array.from({ length: a.length + 1 }, () => new Uint32Array(b.length + 1))
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1])
  let i = 0
  let j = 0
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      lines.push({ kind: 'ctx', text: a[i] })
      i++
      j++
    } else if (dp[i + 1][j] >= dp[i][j + 1]) lines.push({ kind: 'del', text: a[i++] })
    else lines.push({ kind: 'add', text: b[j++] })
  }
  while (i < a.length) lines.push({ kind: 'del', text: a[i++] })
  while (j < b.length) lines.push({ kind: 'add', text: b[j++] })
  return { path, lines, ...count(lines) }
}

/** V4A ("*** Begin Patch") text: one diff per file. */
function parseV4A(patch: string): FileDiff[] {
  const out: FileDiff[] = []
  let cur: FileDiff | null = null
  for (const raw of patch.replace(/\r\n/g, '\n').split('\n')) {
    const m = raw.match(/^\*\*\* (Update|Add|Delete) File: (.+)$/)
    if (m) {
      cur = { path: m[2].trim(), lines: [], added: 0, removed: 0, ...(m[1] === 'Add' ? { whole: true } : {}) }
      out.push(cur)
      continue
    }
    if (!cur || raw.startsWith('*** ')) continue
    if (raw.startsWith('@@')) cur.lines.push({ kind: 'hunk', text: raw })
    else if (raw.startsWith('+')) cur.lines.push({ kind: 'add', text: raw.slice(1) })
    else if (raw.startsWith('-')) cur.lines.push({ kind: 'del', text: raw.slice(1) })
    else cur.lines.push({ kind: 'ctx', text: raw.startsWith(' ') ? raw.slice(1) : raw })
  }
  for (const d of out) Object.assign(d, count(d.lines))
  return out.filter((d) => d.lines.length)
}

/** Everything a tool call changed, best source first. Empty for tools that don't edit files. */
export function diffsFor(name: string, args: Record<string, unknown> | undefined, result: unknown, inlineDiff?: string): FileDiff[] {
  if (!isEditTool(name)) return []
  const a = args ?? {}
  const path = s(a.path) || s(a.file_path)
  const r = parseResult(result)
  const stored = s(r?.diff)
  if (stored) {
    const d = parseUnified(stored, path)
    if (d) return [d]
  }
  if (inlineDiff) {
    const d = parseUnified(inlineDiff, path)
    if (d) return [d]
  }
  if (s(a.patch).includes('*** Begin Patch')) return parseV4A(s(a.patch))
  if (typeof a.old_string === 'string' && typeof a.new_string === 'string') return [diffTexts(a.old_string, a.new_string, path)]
  if (name === 'write_file' && typeof a.content === 'string') {
    const lines = a.content.replace(/\r\n/g, '\n').split('\n').map((text) => ({ kind: 'add' as const, text }))
    return [{ path, lines, added: lines.length, removed: 0, whole: true }]
  }
  return []
}
