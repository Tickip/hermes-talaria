/**
 * Pure transcript model: history snapshots and live gateway events → display items.
 * No DOM, no Svelte — unit tested in tests/unit/transcript.test.ts.
 */
import type { GatewayEvent } from './rpc'

export interface UserItem {
  kind: 'user'
  id: string
  text: string
  /** Local preview URLs of images sent from this device. */
  images?: string[]
  /** Durable row id from Hermes (needed to rewind/edit this message). */
  rowId?: number
  /** A correction sent while Hermes was working. */
  steer?: boolean
  /** Names of non-image files sent with this message (this device only). */
  files?: string[]
  /** Unix seconds. */
  ts?: number
  /**
   * Not typed by you: Hermes woke the chat itself (a background job finished,
   * a delegation came back). Still the start of the turn it triggered.
   */
  system?: { title: string }
}

export interface AssistantItem {
  kind: 'assistant'
  id: string
  text: string
  reasoning: string
  streaming: boolean
  /** Unix seconds. */
  ts?: number
}

export interface ToolItem {
  kind: 'tool'
  id: string
  toolId: string
  name: string
  context: string
  args?: Record<string, unknown>
  summary?: string
  result?: string
  /** The tool's full result as Hermes sent it (object or text). Live only, except file edits. */
  output?: unknown
  /** Terminal-rendered edit diff from the live event, when Hermes sent one. */
  inlineDiff?: string
  status: 'running' | 'done' | 'error'
  durationS?: number
  /** When it started on this screen (ms), for "running for 12 min". */
  startedAt?: number
  /** Subagents this call (delegate_task) started, in start order. */
  subagents?: SubagentInfo[]
}

/** One delegated subagent, as Hermes reports it live (subagent.* events) or lists it (subagent.list). */
export interface SubagentInfo {
  id: string
  goal: string
  taskIndex: number
  taskCount: number
  model?: string
  status: 'running' | 'done' | 'failed' | 'stopped'
  /** What it is doing right now ("terminal: pytest -q"). */
  current: string
  toolCount: number
  startedAt: number
  durationS?: number
  summary?: string
  filesWritten?: string[]
  /** Its own saved chat, which Hermes mirrors live. */
  childSessionId?: string
}

export interface NoticeItem {
  kind: 'notice'
  id: string
  text: string
  level: 'info' | 'error'
  /** Set for slash-command output: shown as a block under the command line. */
  command?: string
  /** Hermes's compaction restatement, shown as a quiet note. */
  compacted?: boolean
  /** What Hermes's after-reply review saved (skills, memory). */
  review?: boolean
  /** When it happened (Unix seconds), for placing it in the chat. */
  ts?: number
}

/** A review summary placed after the last message that came before it (by time). */
export function withReviews(items: Item[], reviews: { text: string; at: number }[]): Item[] {
  if (!reviews.length) return items
  const out = [...items]
  for (const r of [...reviews].sort((a, b) => b.at - a.at)) {
    let at = -1
    out.forEach((it, i) => {
      const ts = 'ts' in it ? (it as { ts?: number }).ts : undefined
      if (typeof ts === 'number' && ts <= r.at + 1) at = i
    })
    // Keep it after the rest of that turn (tool rows have no time of their own).
    while (at >= 0 && at + 1 < out.length && out[at + 1].kind !== 'user' && !('ts' in out[at + 1] && (out[at + 1] as { ts?: number }).ts! > r.at + 1)) at++
    const note: Item = { kind: 'notice', id: `review-${r.at}`, text: r.text, level: 'info', review: true, ts: r.at }
    out.splice(at < 0 ? out.length : at + 1, 0, note)
  }
  return out
}

export type Item = UserItem | AssistantItem | ToolItem | NoticeItem

export interface Transcript {
  items: Item[]
  /** A turn is running on the server. */
  running: boolean
  /** Short live status from the agent ("thinking…", wait notices). */
  status: string
}

export interface HistoryMessage {
  role: string
  text?: string | null
  content?: unknown
  row_id?: number | null
  name?: string | null
  context?: string | null
  args?: Record<string, unknown> | null
  reasoning?: string | null
  reasoning_content?: string | null
  display_kind?: string | null
  tool_call_id?: string | null
  [key: string]: unknown
}

let counter = 0
export function localId(prefix: string): string {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter}`
}

export function emptyTranscript(): Transcript {
  return { items: [], running: false, status: '' }
}

function textOf(m: HistoryMessage): string {
  if (typeof m.text === 'string') return m.text
  if (typeof m.content === 'string') return m.content
  return ''
}

const FILE_REF_RE = /(^|\s)@file:(`[^`\n]+`|"[^"\n]+"|'[^'\n]+'|\S+)/g

/**
 * Files sent with a message are referenced in its text as `@file:<path>`
 * (Hermes' context reference). Show them as file labels, not raw paths.
 */
export function splitFileRefs(text: string): { text: string; files: string[] } {
  const files: string[] = []
  const rest = text.replace(FILE_REF_RE, (_m, lead: string, raw: string) => {
    const q = raw[0]
    const path = q && q === raw[raw.length - 1] && '`"\''.includes(q) && raw.length > 1 ? raw.slice(1, -1) : raw
    files.push(path.split(/[\\/]/).pop() || path)
    return lead
  })
  return { text: files.length ? rest.trim().replace(/\n{3,}/g, '\n\n') : text, files }
}

/** Build display items from a session.resume / session.activate / session.history snapshot. */
/**
 * When Hermes compacts a long conversation mid-turn it restates the running
 * request as a user row with this header (agent/context_compressor.py). It is
 * not a new message from you and not a new turn.
 */
const RESTATED_HEADER = '[STILL IN PROGRESS'

/** The request without Hermes's compaction header; `restated` when it had one. */
export function stripRestated(text: string): { text: string; restated: boolean } {
  const t = text.trimStart()
  if (!t.startsWith(RESTATED_HEADER)) return { text, restated: false }
  const end = t.indexOf(']')
  return { text: end >= 0 ? t.slice(end + 1).trim() : t, restated: true }
}

const SYSTEM_KINDS = new Set(['process_complete', 'async_delegation_complete'])

/** A short title for a message Hermes sent itself when a background job finished ('' when it isn't one). */
export function systemWakeTitle(text: string, displayKind?: string | null, displayText?: string | null): string {
  const t = text.trimStart()
  if (!SYSTEM_KINDS.has(displayKind ?? '') && !t.startsWith('[IMPORTANT: Background process') && !t.startsWith('[IMPORTANT: Async delegation') && !t.startsWith('[IMPORTANT: Delegat')) return ''
  if (displayText && displayText.trim()) return displayText.trim()
  const head = t.split('\n')[0]
  const cmd = (t.match(/^Command:\s*(.+)$/m)?.[1] ?? '').trim()
  const exit = head.match(/exit code (-?\d+)/)?.[1]
  const outcome = /completed normally/.test(head) ? 'Finished' : /killed|terminated/i.test(head) ? 'Terminated' : /matched watch pattern/.test(head) ? 'Matched' : 'Failed'
  const exitNote = exit && exit !== '0' && outcome === 'Failed' ? ` (exit ${exit})` : ''
  const short = cmd.length > 80 ? cmd.slice(0, 77) + '...' : cmd
  if (head.includes('Background process')) return `Background Process ${outcome}${exitNote}${short ? `: ${short}` : ''}`
  return head.replace(/^\[IMPORTANT:\s*/, '').replace(/\]$/, '').slice(0, 120)
}

export function fromHistory(messages: HistoryMessage[]): Item[] {
  const items: Item[] = []
  messages.forEach((m, index) => {
    const key = m.row_id != null ? `r${m.row_id}` : `h${index}`
    if (m.role === 'user' && stripRestated(textOf(m)).restated) {
      items.push({ kind: 'notice', id: key, text: '↻ Hermes compacted older messages to make room and carried on with your request', level: 'info', compacted: true })
      return
    }
    if (m.role === 'user') {
      const { text: userText, files } = splitFileRefs(textOf(m))
      items.push({
        kind: 'user',
        id: key,
        text: userText,
        ...(files.length ? { files } : {}),
        ...(m.row_id != null ? { rowId: m.row_id } : {}),
        ...(m.display_kind === 'steer' ? { steer: true } : {}),
        ...((): { system?: { title: string } } => {
          const meta = m.display_metadata as Record<string, unknown> | undefined
          const title = systemWakeTitle(textOf(m), m.display_kind, typeof meta?.display_text === 'string' ? meta.display_text : null)
          return title ? { system: { title } } : {}
        })(),
        ...(typeof m.timestamp === 'number' ? { ts: m.timestamp } : {}),
      })
    } else if (m.role === 'assistant') {
      const reasoning = (m.reasoning || m.reasoning_content || '') as string
      const text = textOf(m)
      if (!text.trim() && !reasoning.trim()) return
      items.push({
        kind: 'assistant', id: key, text, reasoning, streaming: false,
        ...(typeof m.timestamp === 'number' ? { ts: m.timestamp } : {}),
      })
    } else if (m.role === 'tool') {
      items.push({
        kind: 'tool',
        id: m.tool_call_id ? `t${m.tool_call_id}` : key,
        toolId: m.tool_call_id || key,
        name: m.name || 'tool',
        context: m.context || '',
        args: m.args ?? undefined,
        // Hermes keeps the result of file edits (patch, write_file) in history; other outputs are live only.
        ...(m.content != null ? { output: m.content } : {}),
        status: 'done',
      })
    } else if (m.role === 'system' && textOf(m).trim()) {
      items.push({ kind: 'notice', id: key, text: textOf(m), level: 'info' })
    }
  })
  return items
}

function sameShape(a: Item, b: Item): boolean {
  if (a.kind !== b.kind) return false
  if (a.kind === 'user' && b.kind === 'user') return a.text.trim() === b.text.trim()
  if (a.kind === 'tool' && b.kind === 'tool') return a.name === b.name
  return true
}

/**
 * Replace the items with a fresh server snapshot while keeping the ids (and so
 * the DOM nodes) of rows that did not change. Stable ids are what keeps the
 * scroll position still when a snapshot arrives.
 */
export function reconcile(current: Item[], fresh: Item[]): Item[] {
  return uniqueIds(reconcileInner(current, fresh))
}

/**
 * Row ids must be unique: the list is keyed by them, and a duplicate makes the
 * view stop updating (rows silently missing until the chat is reopened).
 */
export function uniqueIds(items: Item[]): Item[] {
  const seen = new Set<string>()
  let changed = false
  const out = items.map((it) => {
    if (!seen.has(it.id)) {
      seen.add(it.id)
      return it
    }
    changed = true
    let n = 2
    while (seen.has(`${it.id}~${n}`)) n++
    const id = `${it.id}~${n}`
    seen.add(id)
    return { ...it, id } as Item
  })
  return changed ? out : items
}

function reconcileInner(current: Item[], fresh: Item[]): Item[] {
  const out: Item[] = []
  for (let i = 0; i < fresh.length; i++) {
    const old = current[i]
    const next = fresh[i]
    if (old && sameShape(old, next)) {
      const merged = { ...next, id: old.id } as Item
      // Keep local image previews for messages sent from this device.
      if (old.kind === 'user' && merged.kind === 'user') {
        if (old.images) merged.images = old.images
        if (old.files) merged.files = old.files
      }
      // Live details the saved history doesn't keep (command output, timing): carry them over.
      if (old.kind === 'tool' && merged.kind === 'tool' && old.toolId === merged.toolId) {
        merged.output ??= old.output
        merged.result ??= old.result
        merged.inlineDiff ??= old.inlineDiff
        merged.durationS ??= old.durationS
        merged.summary ??= old.summary
        merged.subagents ??= old.subagents
        if (old.status === 'error') merged.status = 'error'
      }
      out.push(merged)
    } else out.push(next)
  }
  return out
}

function lastAssistantAfterTools(items: Item[]): AssistantItem | null {
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'assistant') return it
    if (it.kind === 'tool' || it.kind === 'user') return null
  }
  return null
}

function streamingAssistant(t: Transcript): AssistantItem {
  const last = t.items[t.items.length - 1]
  if (last && last.kind === 'assistant' && last.streaming) return last
  const item: AssistantItem = { kind: 'assistant', id: localId('a'), text: '', reasoning: '', streaming: true, ts: Date.now() / 1000 }
  t.items.push(item)
  return item
}

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

/**
 * Apply one live event. Mutates and returns `t` (callers wrap it in reactive
 * state). Returns `true` from `needsSnapshot` when the transcript should be
 * refreshed from the server (turn finished).
 */
export function applyEvent(t: Transcript, ev: GatewayEvent): { needsSnapshot: boolean } {
  const p = (ev.payload ?? {}) as Record<string, unknown>
  switch (ev.type) {
    case 'message.start': {
      t.running = true
      t.status = ''
      return { needsSnapshot: false }
    }
    case 'message.delta': {
      const text = str(p.text)
      if (!text) return { needsSnapshot: false }
      t.running = true
      streamingAssistant(t).text += text
      return { needsSnapshot: false }
    }
    case 'message.interim': {
      // Commentary sealed beside tool calls: it becomes its own finished segment.
      // Hermes may send it after the tool call already started, and with
      // already_streamed=false when the streamed text differs slightly from the
      // saved one — so match it against the turn's text instead of appending a twin.
      const text = str(p.text)
      const last = t.items[t.items.length - 1]
      if (last && last.kind === 'assistant' && last.streaming) {
        if (text && !p.already_streamed) last.text = text
        last.streaming = false
        return { needsSnapshot: false }
      }
      if (!text || p.already_streamed) return { needsSnapshot: false }
      const twin = findTurnTwin(t.items, text)
      if (twin) {
        twin.text = text
        twin.streaming = false
      } else {
        t.items.push({ kind: 'assistant', id: localId('a'), text, reasoning: '', streaming: false, ts: Date.now() / 1000 })
      }
      return { needsSnapshot: false }
    }
    case 'reasoning.delta': {
      const text = str(p.text)
      if (text) streamingAssistant(t).reasoning += text
      t.running = true
      return { needsSnapshot: false }
    }
    case 'thinking.delta': {
      t.status = str(p.text).trim()
      t.running = true
      return { needsSnapshot: false }
    }
    case 'status.update': {
      t.status = str(p.text).trim()
      return { needsSnapshot: false }
    }
    case 'tool.start': {
      const last = t.items[t.items.length - 1]
      if (last && last.kind === 'assistant' && last.streaming) {
        last.streaming = false
        if (!last.text.trim() && !last.reasoning.trim()) t.items.pop()
      }
      const toolId = str(p.tool_id) || localId('tool')
      // Already shown (e.g. from a snapshot taken mid-turn): update it instead of adding a twin.
      const existing = t.items.find((i) => i.kind === 'tool' && i.toolId === toolId) as ToolItem | undefined
      if (existing) {
        existing.status = 'running'
        t.running = true
        return { needsSnapshot: false }
      }
      t.items.push({
        kind: 'tool',
        id: `t${toolId}`,
        toolId,
        name: str(p.name) || 'tool',
        context: str(p.context) || str(p.preview),
        args: (p.args as Record<string, unknown>) ?? undefined,
        status: 'running',
        startedAt: Date.now(),
      })
      t.running = true
      return { needsSnapshot: false }
    }
    case 'tool.complete': {
      const toolId = str(p.tool_id)
      const tool = [...t.items].reverse().find((i) => i.kind === 'tool' && i.toolId === toolId) as ToolItem | undefined
      if (tool) {
        const out = p.result
        const failed = !!p.error || (out != null && typeof out === 'object' && ((out as Record<string, unknown>).success === false || !!str((out as Record<string, unknown>).error)))
        tool.status = failed ? 'error' : 'done'
        tool.summary = str(p.summary) || undefined
        tool.result = str(p.result_text) || (typeof out === 'string' ? out : undefined)
        tool.output = out ?? tool.output
        if (p.args && typeof p.args === 'object') tool.args = p.args as Record<string, unknown>
        if (str(p.inline_diff)) tool.inlineDiff = str(p.inline_diff)
        tool.durationS = typeof p.duration_s === 'number' ? p.duration_s : undefined
      }
      return { needsSnapshot: false }
    }
    case 'message.complete': {
      const finalText = typeof p.text === 'string' ? p.text : ''
      const reasoning = str(p.reasoning)
      const trailing = lastAssistantAfterTools(t.items)
      if (trailing) {
        if (finalText.trim()) trailing.text = finalText
        if (reasoning && !trailing.reasoning) trailing.reasoning = reasoning
        trailing.streaming = false
        if (!trailing.text.trim() && !trailing.reasoning.trim()) t.items.splice(t.items.indexOf(trailing), 1)
      } else if (finalText.trim()) {
        t.items.push({ kind: 'assistant', id: localId('a'), text: finalText, reasoning, streaming: false })
      }
      for (const it of t.items) if (it.kind === 'assistant') it.streaming = false
      const error = str(p.error) || (p.status === 'error' ? str(p.failure_reason) : '')
      if (error) t.items.push({ kind: 'notice', id: localId('n'), text: error, level: 'error' })
      t.running = false
      t.status = ''
      return { needsSnapshot: true }
    }
    case 'error': {
      const msg = str(p.message)
      if (msg) t.items.push({ kind: 'notice', id: localId('n'), text: msg, level: 'error' })
      return { needsSnapshot: false }
    }
    default:
      if (ev.type.startsWith('subagent.')) applySubagentEvent(t, ev.type, p)
      return { needsSnapshot: false }
  }
}

const DELEGATE_TOOLS = new Set(['delegate_task', 'delegate', 'spawn_subagent'])

/** The tool row a subagent belongs to: the running delegate call of this turn (made up if missing). */
function delegateHost(t: Transcript, goal: string): ToolItem {
  const from = lastUserIndex(t.items) + 1
  const turn = t.items.slice(from).filter((i): i is ToolItem => i.kind === 'tool')
  const host =
    [...turn].reverse().find((i) => DELEGATE_TOOLS.has(i.name) && i.status === 'running') ??
    [...turn].reverse().find((i) => DELEGATE_TOOLS.has(i.name)) ??
    [...turn].reverse().find((i) => i.status === 'running' && !!i.subagents)
  if (host) return host
  const made: ToolItem = { kind: 'tool', id: localId('deleg'), toolId: localId('deleg'), name: 'delegate_task', context: goal, status: 'running', subagents: [] }
  t.items.push(made)
  return t.items[t.items.length - 1] as ToolItem
}

/** Merge one subagent.* event into its delegate row. */
export function applySubagentEvent(t: Transcript, type: string, p: Record<string, unknown>) {
  const kind = type.slice('subagent.'.length)
  if (!['start', 'tool', 'thinking', 'progress', 'complete', 'spawn_requested'].includes(kind)) return
  const index = typeof p.task_index === 'number' ? p.task_index : 0
  const id = str(p.subagent_id) || `${str(p.delegation_id) || 'd'}:${index}`
  const goal = str(p.goal)
  const host = delegateHost(t, goal)
  host.subagents ??= []
  let sub = host.subagents.find((x) => x.id === id)
  if (!sub) {
    host.subagents.push({
      id, goal, taskIndex: index, taskCount: typeof p.task_count === 'number' ? p.task_count : 1,
      status: 'running', current: '', toolCount: 0, startedAt: Date.now(),
    })
    sub = host.subagents[host.subagents.length - 1]
  }
  if (goal) sub.goal = goal
  if (str(p.model)) sub.model = str(p.model)
  if (str(p.child_session_id)) sub.childSessionId = str(p.child_session_id)
  if (typeof p.tool_count === 'number') sub.toolCount = p.tool_count
  switch (kind) {
    case 'start':
    case 'spawn_requested':
      sub.status = 'running'
      sub.current = 'starting'
      t.running = true
      break
    case 'tool': {
      const name = str(p.tool_name)
      const preview = str(p.tool_preview) || str(p.text)
      sub.current = [name, preview].filter(Boolean).join(': ')
      if (typeof p.tool_count !== 'number') sub.toolCount += 1
      t.running = true
      break
    }
    case 'thinking':
      sub.current = 'thinking'
      break
    case 'progress':
      if (str(p.text)) sub.current = str(p.text)
      break
    case 'complete': {
      const status = str(p.status).toLowerCase()
      sub.status = /fail|error/.test(status) ? 'failed' : /interrupt|cancel|stop|kill/.test(status) ? 'stopped' : 'done'
      sub.current = ''
      if (typeof p.duration_seconds === 'number') sub.durationS = p.duration_seconds
      const summary = str(p.summary) || str(p.text)
      if (summary) sub.summary = summary
      if (Array.isArray(p.files_written)) sub.filesWritten = p.files_written.map(String)
      break
    }
  }
}

/** Running subagents as `subagent.list` reports them (after a reload or reconnect). */
export function mergeSubagentList(t: Transcript, list: Record<string, unknown>[]) {
  for (const r of list) {
    if (r.depth && Number(r.depth) > 1) continue // nested ones are shown inside their parent's chat
    applySubagentEvent(t, 'subagent.start', r)
    const host = delegateHost(t, str(r.goal))
    const sub = host.subagents?.find((x) => x.id === str(r.subagent_id))
    if (!sub) continue
    if (typeof r.started_at === 'number') sub.startedAt = r.started_at * 1000
    const last = r.last_tool as unknown
    if (typeof last === 'string' && last) sub.current = last
    else if (last && typeof last === 'object') sub.current = [str((last as Record<string, unknown>).name), str((last as Record<string, unknown>).preview)].filter(Boolean).join(': ')
    else sub.current = 'working'
    const st = str(r.status).toLowerCase()
    if (st && !/run|active|start/.test(st)) sub.status = /fail|error/.test(st) ? 'failed' : 'done'
  }
}

/** Index of the last user message, or -1. */
export function lastUserIndex(items: Item[]): number {
  for (let i = items.length - 1; i >= 0; i--) if (items[i].kind === 'user' && !(items[i] as UserItem).steer) return i
  return -1
}

const norm = (s: string) => s.replace(/\s+/g, ' ').trim()

/** An assistant row in the current turn showing (a version of) the same text. */
function findTurnTwin(items: Item[], text: string): AssistantItem | undefined {
  const target = norm(text)
  if (!target) return undefined
  for (let i = items.length - 1; i >= 0; i--) {
    const it = items[i]
    if (it.kind === 'user' && !it.steer) break
    if (it.kind !== 'assistant') continue
    const have = norm(it.text)
    if (!have) continue
    if (have === target || target.startsWith(have) || have.startsWith(target)) return it
  }
  return undefined
}

/** Optimistic user row for a message sent from this device. */
export function addUserMessage(t: Transcript, text: string, images?: string[], steer = false, files?: string[]): UserItem {
  const item: UserItem = {
    kind: 'user', id: localId('u'), text, images, ts: Date.now() / 1000,
    ...(steer ? { steer: true } : {}),
    ...(files?.length ? { files } : {}),
  }
  t.items.push(item)
  t.running = true
  return item
}

/**
 * Replace the current turn (from the last user message on) with the server's
 * saved version, keeping earlier rows (and their DOM/scroll position) untouched.
 * Falls back to a whole-list reconcile when the turns don't line up.
 */
export function replaceTail(current: Item[], fresh: Item[]): Item[] {
  return uniqueIds(replaceTailInner(current, fresh))
}

function replaceTailInner(current: Item[], fresh: Item[]): Item[] {
  const li = lastUserIndex(current)
  const lf = lastUserIndex(fresh)
  if (li >= 0 && lf >= 0) {
    const a = current[li] as UserItem
    const b = fresh[lf] as UserItem
    if (a.text.trim() === b.text.trim() || a.text.trim() === '' || b.text.trim() === '') {
      return [...current.slice(0, li), ...reconcile(current.slice(li), fresh.slice(lf))]
    }
  }
  return reconcile(current, fresh)
}

/** Index in `raw` just past the first `n` characters of its whitespace-collapsed form. */
function rawIndexAfterNorm(raw: string, n: number): number {
  let count = 0
  let inSpace = true // leading whitespace is dropped by the collapse
  for (let i = 0; i < raw.length; i++) {
    const ws = /\s/.test(raw[i])
    if (ws) {
      if (!inSpace) {
        count += 1
        inSpace = true
      }
    } else {
      count += 1
      inSpace = false
    }
    if (count >= n) return i + 1
  }
  return raw.length
}

/**
 * Hermes' in-flight text is everything streamed so far this turn, including
 * commentary already shown as its own rows. Return only the part not yet shown.
 * When the two can't be lined up, return '' — showing a little less until the
 * turn's saved version arrives beats showing a duplicate.
 */
export function inflightRemainder(items: Item[], inflight: string): string {
  if (!inflight) return ''
  const li = lastUserIndex(items)
  const shown = items
    .slice(li + 1)
    .filter((i): i is AssistantItem => i.kind === 'assistant')
    .map((i) => i.text)
    .filter((t) => t.trim())
  if (!shown.length) return inflight
  const shownN = shown.map((t) => t.replace(/\s+/g, ' ').trim()).join(' ')
  const infN = inflight.replace(/\s+/g, ' ').trim()
  const joinedN = shown.map((t) => t.replace(/\s+/g, ' ').trim()).join('')
  for (const prefix of [shownN, joinedN]) {
    if (infN === prefix) return ''
    if (infN.startsWith(prefix)) return inflight.slice(rawIndexAfterNorm(inflight, prefix.length))
  }
  return ''
}

// ── grouped tool calls (display only) ──────────────────────────────────

/** A tool call in a group, with the thinking that led to it. */
export interface GroupedTool {
  tool: ToolItem
  thinking: string
}

export type DisplayBlock =
  | { type: 'item'; item: Item }
  | { type: 'group'; id: string; tools: GroupedTool[]; /** Thinking after the last call, still going. */ pendingThinking: string }

const thinkingOnly = (i: Item): i is AssistantItem => i.kind === 'assistant' && !i.text.trim() && !!i.reasoning.trim()

/**
 * Two or more tool calls in a row (with only thinking between them) become one
 * card; a single call stays on its own. A group ends where Hermes writes text,
 * at a message from you, or at a note. Thinking before a call is folded into
 * that call; thinking after the last call stays outside unless the turn is
 * still going (then it's the group's "thinking…" line).
 */
export function groupForDisplay(items: Item[], running: boolean): DisplayBlock[] {
  const out: DisplayBlock[] = []
  let i = 0
  while (i < items.length) {
    // A run: [thinking]* tool ([thinking]* tool)* [thinking]*
    let j = i
    const tools: GroupedTool[] = []
    let thinking: string[] = []
    let lastToolEnd = i
    while (j < items.length) {
      const it = items[j]
      if (thinkingOnly(it)) thinking.push(it.reasoning.trim())
      else if (it.kind === 'tool') {
        tools.push({ tool: it, thinking: thinking.join('\n\n') })
        thinking = []
        lastToolEnd = j + 1
      } else break
      j++
    }
    if (tools.length >= 2) {
      const trailingIsLast = j >= items.length
      const pending = running && trailingIsLast ? thinking.join('\n\n') : ''
      out.push({ type: 'group', id: `group-${tools[0].tool.id}`, tools, pendingThinking: pending })
      // Thinking after the last call that wasn't absorbed is shown as usual.
      const after = pending ? j : lastToolEnd
      for (let k = after; k < j; k++) out.push({ type: 'item', item: items[k] })
      i = j
    } else {
      out.push({ type: 'item', item: items[i] })
      i++
    }
  }
  return out
}
