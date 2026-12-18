/**
 * Application state and the glue between the Hermes gateway and the UI.
 */
import {
  AuthRequiredError,
  checkAuth,
  gatewayUrl,
  listProviders,
  logout as apiLogout,
  passwordLogin,
  renameSession,
  pinSession,
  listStoredSessions,
  setSessionUnread,
  compressionConfig,
  type CompressionConfig,
  setSessionArchived,
  deleteSession,
  uuid,
  type AuthProvider,
} from '../core/api'
import { silentCheckInterval } from '../core/pacing'
import { usageFromStats } from '../core/gateway'
import { Gateway, RpcError, isUnknownMethod, type ConnectionState, type GatewayEvent, type ServerRequest } from '../core/rpc'
import {
  addUserMessage,
  applyEvent,
  emptyTranscript,
  fromHistory,
  reconcile,
  replaceTail,
  inflightRemainder,
  uniqueIds,
  lastUserIndex,
  stripRestated,
  systemWakeTitle,
  mergeSubagentList,
  type HistoryMessage,
  type Transcript,
} from '../core/transcript'
import {
  promptFromPendingApproval,
  promptFromRequest,
  promptFromShared,
  clarifyAnswerText,
  upsertPrompt,
  type Prompt,
} from '../core/prompts'

export interface SessionRow {
  id: string
  title: string
  preview: string
  startedAt: number
  messageCount: number
  source: string
  pinned: boolean
  /** New activity since it was last read (Hermes's own flag, the same on every device). */
  unread: boolean
}

/** What `session.usage` reports: counts from the model server's own replies. */
export interface ChatUsage {
  model?: string
  input?: number
  output?: number
  reasoning?: number
  total?: number
  calls?: number
  context_used?: number
  context_max?: number
  context_percent?: number
  context_estimated?: boolean
  avg_latency_s?: number
  avg_tps?: number
  cache_hit_pct?: number
  compressions?: number
}

/** A background process the agent started (dev server, long build…), as `process.list` reports it. */
export interface BgProcess {
  session_id: string
  command: string
  cwd?: string | null
  pid?: number | null
  status: string
  uptime_seconds?: number | null
  output_tail?: string | null
  output_preview?: string
  exit_code?: number | null
  completion_reason?: string | null
  notify_on_complete?: boolean | null
  watch_patterns?: string[] | null
}

/** Background processes of one running chat. */
export interface ChatProcesses {
  liveId: string
  storedId: string
  title: string
  processes: BgProcess[]
}

/** Something shared to Talaria from another Android app. */
export interface SharePayload {
  text: string
  files: { name: string; mime: string; base64: string }[]
  /** Too large or unreadable, left out. */
  skipped: string[]
}

export interface LiveSession {
  id: string
  sessionKey: string
  status: string
  title: string
  lastActive: number
}

export interface ChatState {
  storedId: string | null
  liveId: string | null
  title: string
  transcript: Transcript
  loading: boolean
  error: string
  /** Model and reasoning effort Hermes reports for this chat. */
  info: ChatInfo
  /** Messages queued to run after the current turn (shown under the transcript). */
  queued: string[]
  /** Where a turn started on another device begins (its prompt is inserted there). */
  remoteTurnAt: number | null
  /** The first load is taking a while (big chat). */
  slow: boolean
  /** Background processes still running in this chat (0 when none or unknown). */
  runningProcs: number
  /** Background jobs that will wake this chat when they finish (notify_on_complete). */
  waitingJobs: { command: string; startedAt: number }[]
  /** A turn finished but its saved version hasn't been loaded yet (retried until it is). */
  needsSync: boolean
  /** Last time anything arrived from Hermes for this chat (ms); for "no update for 6 min". */
  lastEventAt: number
  /** Session gateway: number of the latest turn (stop and steer must quote it); null = not known. */
  generation: number | null
  /** Session gateway: the chat's edit counter (edits must quote it); null = not known. */
  revision: number | null
}

export interface ChatInfo {
  model: string
  provider: string
  reasoning: string
  /** Approvals skipped for this chat only. */
  yolo: boolean
  /** Profile-wide approval mode: manual | smart | off. */
  approvalMode: string
}

export const APPROVAL_MODES = [
  { value: 'manual', label: 'Ask every time', detail: 'Hermes asks before any risky command.' },
  { value: 'smart', label: 'Smart', detail: 'Low-risk commands run without asking; risky ones still ask.' },
  { value: 'off', label: 'Never ask', detail: 'Everything runs without approval. Use with care.' },
] as const

export interface ModelChoice {
  provider: string
  providerName: string
  model: string
}

export const REASONING_LEVELS = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const

/** Something attached in the composer: a picture, a PDF, or any other file. */
export interface OutgoingFile {
  kind: 'image' | 'pdf' | 'file'
  name: string
  mime: string
  size: number
  base64: string
  /** Object URL for pictures (thumbnail); empty for other files. */
  previewUrl: string
  /** Stable key for lists. */
  key: string
}

interface JoinResult {
  session_id: string
  stored_session_id?: string | null
  session_key?: string | null
  messages?: HistoryMessage[]
  running?: boolean | null
  status?: string | null
  info?: { title?: string; model?: string; provider?: string; reasoning_effort?: string }
  inflight?: { assistant?: string; user?: string; streaming?: boolean } | null
  messages_omitted?: boolean | null
  open_requests?: { id: string; method: string; params: Record<string, unknown> }[] | null
  pending_approval?: Record<string, unknown> | null
  queued?: { user?: string } | null
  /** Session gateway: the running turn's number and the chat's edit counter. */
  execution_generation?: number
  revision?: number
  /** Session gateway: approvals and questions still waiting. */
  prompts?: Record<string, unknown>[] | null
  /** Session gateway: the running turn's prompt (status started) and those queued behind it. */
  pending?: { text?: string; status?: string; display_kind?: string | null }[] | null
}

const SETTINGS_KEY = 'talaria.settings'
const CONTEXT_KEY = 'talaria.context'

/** How full a chat's context is, as Hermes last reported it. */
export interface ContextSize {
  used: number
  max: number
  estimated: boolean
  /** When it was reported (ms). */
  at: number
}

function loadContext(): Record<string, ContextSize> {
  try {
    const v = JSON.parse(localStorage.getItem(CONTEXT_KEY) || '{}')
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}

/** Where Hermes compacts (tokens): the configured share of the window, never under 75% below 512K. */
export function compactAt(max: number, c: CompressionConfig | null): number | null {
  if (!max || (c && !c.enabled)) return null
  const base = c?.threshold ?? 0.5
  const pct = max < 512_000 ? Math.max(base, 0.75) : base
  const at = Math.round(max * pct)
  return c?.thresholdTokens ? Math.min(at, c.thresholdTokens) : at
}
const REVIEWS_KEY = 'talaria.reviews'

function loadReviews(): Record<string, { text: string; at: number }[]> {
  try {
    const raw = localStorage.getItem(REVIEWS_KEY)
    const v = raw ? JSON.parse(raw) : {}
    return v && typeof v === 'object' ? v : {}
  } catch {
    return {}
  }
}
const PROFILE_KEY = 'talaria.profile'

export interface ProfileInfo {
  name: string
  displayName: string
  model: string
  isDefault: boolean
}

function loadProfile(): string | null {
  try {
    return localStorage.getItem(PROFILE_KEY) || null
  } catch {
    return null
  }
}

export interface Settings {
  showThinking: boolean
  showTools: boolean
  /** What typing while Hermes works does: correct the running turn, or send after it. */
  busyMode: 'steer' | 'queue'
  /** Wide screens: show the chat list beside the open chat. */
  sidebar: boolean
}

const DEFAULT_SETTINGS: Settings = { showThinking: true, showTools: true, busyMode: 'steer', sidebar: true }
const WIDE_QUERY = '(min-width: 900px)'

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULT_SETTINGS }
}

type Route = { view: 'list' } | { view: 'usage' } | { view: 'processes' } | { view: 'jobs' } | { view: 'archived' } | { view: 'chat'; storedId: string | null }

function parseRoute(hash: string): Route {
  if (hash === '#/usage') return { view: 'usage' }
  if (hash === '#/processes') return { view: 'processes' }
  if (hash === '#/jobs') return { view: 'jobs' }
  if (hash === '#/archived') return { view: 'archived' }
  const m = hash.match(/^#\/s\/(.+)$/)
  if (m) return { view: 'chat', storedId: decodeURIComponent(m[1]) }
  if (hash === '#/new') return { view: 'chat', storedId: null }
  return { view: 'list' }
}

/** Events that mean the agent is moving again (so it is not waiting on a question). */
const AGENT_PROGRESS = new Set(['message.delta', 'message.interim', 'tool.start', 'tool.complete', 'reasoning.delta', 'thinking.delta'])

/** Hermes no longer has that live session (closed in the background). */
function isGoneError(e: unknown): boolean {
  const err = e as { code?: number; message?: string }
  return err?.code === 4007 || /not found|no longer live/i.test(err?.message ?? '')
}

/** Session gateway prompts in one state: `queued` (held for after this turn) or `started` (running). */
function gatewayPrompts(res: JoinResult, status: 'queued' | 'started'): string {
  return (res.pending ?? [])
    .filter((a) => a.display_kind !== 'hidden' && a.status === status && typeof a.text === 'string' && a.text.trim())
    .map((a) => a.text!)
    .join('\n\n')
}
const gatewayQueued = (res: JoinResult) => gatewayPrompts(res, 'queued')

export class AppState {
  auth = $state<'checking' | 'signed-in' | 'signed-out' | 'error'>('checking')
  authError = $state('')
  providers = $state<AuthProvider[]>([])
  conn = $state<ConnectionState>('idle')
  sessions = $state<SessionRow[]>([])
  sessionsLoaded = $state(false)
  sessionsError = $state('')
  live = $state<Record<string, LiveSession>>({})
  route = $state<Route>(parseRoute(location.hash))
  chat = $state<ChatState | null>(null)
  prompts = $state<Prompt[]>([])
  settings = $state(loadSettings())
  /** Hermes profile the chat list and new chats use; null = the dashboard's own profile. */
  profile = $state<string | null>(loadProfile())
  profiles = $state<ProfileInfo[]>([])
  toast = $state('')
  /** Screen is wide enough for the chat list to sit beside the chat. */
  wide = $state(typeof matchMedia !== 'undefined' && matchMedia(WIDE_QUERY).matches)
  /** Narrow screens: the chat list slid over the chat. */
  drawerOpen = $state(false)

  readonly gw: Gateway
  private activeTimer: ReturnType<typeof setInterval> | null = null
  private refreshSessionsTimer: ReturnType<typeof setTimeout> | null = null
  private lastRejoin = 0
  /** Last time a live event for the open chat arrived (or we sent something). */
  private lastChatEventAt = 0
  private watchdogTimer: ReturnType<typeof setInterval> | null = null
  private joinSeq = 0

  constructor() {
    if (typeof matchMedia !== 'undefined') {
      const mq = matchMedia(WIDE_QUERY)
      mq.addEventListener?.('change', (e) => {
        this.wide = e.matches
        if (e.matches) this.drawerOpen = false
      })
    }
    this.gw = new Gateway({ url: gatewayUrl, isAuthError: (e) => e instanceof AuthRequiredError })
    this.gw.profile = this.profile
    this.gw.onState((s) => {
      this.conn = s
      if (s === 'auth-required') this.auth = 'signed-out'
    })
    this.gw.onOpen(() => void this.onConnected())
    this.gw.onEvent((e) => this.onEvent(e))
    this.gw.onServerRequest((r) => this.onServerRequest(r))
    addEventListener('hashchange', () => this.onRoute())
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') this.onForeground()
      else this.hiddenAt = Date.now()
    })
    addEventListener('online', () => this.onForeground())
    addEventListener('talaria-share', () => this.pullShare())
  }

  // ── auth ────────────────────────────────────────────────────────────

  async init() {
    try {
      const state = await checkAuth()
      if (state === 'signed-in') this.signedIn()
      else await this.showLogin()
    } catch (e) {
      this.auth = 'error'
      this.authError = (e as Error).message || 'Cannot reach Hermes'
    }
  }

  private async showLogin() {
    this.auth = 'signed-out'
    try {
      this.providers = (await listProviders()).filter((p) => p.supports_password)
    } catch (e) {
      this.authError = (e as Error).message
    }
  }

  async login(provider: string, username: string, password: string) {
    this.authError = ''
    await passwordLogin(provider, username, password)
    this.signedIn()
  }

  async logout() {
    this.gw.stop()
    await apiLogout()
    this.chat = null
    this.prompts = []
    await this.showLogin()
  }

  private signedIn() {
    this.auth = 'signed-in'
    this.gw.start()
    this.pullShare()
    if (!this.activeTimer) {
      this.activeTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && this.conn === 'open') {
          void this.refreshActive().then(() => this.refreshOtherContexts())
          void this.refreshChatProcs()
        }
      }, 10_000)
    }
    if (!this.watchdogTimer) this.watchdogTimer = setInterval(() => this.watchdog(), 2_000)
  }

  /**
   * Self-healing for missed live updates: if a turn looks stuck (running, but
   * nothing has arrived for a while) re-join to fetch the server's snapshot —
   * the same thing leaving and re-entering the chat does by hand.
   */
  private watchdog() {
    const chat = this.chat
    if (!chat || !chat.liveId || this.conn !== 'open' || document.visibilityState !== 'visible') return
    // A finished turn whose saved version never loaded: try again.
    if (!chat.transcript.running && chat.needsSync && !this.historyInFlight && Date.now() - this.lastSyncAttempt > 15_000) {
      void this.refreshHistory(chat)
      return
    }
    if (!chat.transcript.running) return
    const now = Date.now()
    // A light check (no transcript): cheap even for huge chats. Spaced out as the silence grows.
    const silent = now - this.lastChatEventAt
    if (silent > 10_000 && now - this.lastRejoin > silentCheckInterval(silent)) void this.join(true)
  }

  // ── connection lifecycle ───────────────────────────────────────────

  private async onConnected() {
    void this.refreshCompression()
    await Promise.all([this.refreshProfiles(), this.refreshSessions(), this.refreshActive()])
    this.onRoute()
    // Live updates may have been missed while disconnected: refresh in the background.
    if (this.chat && (this.chat.storedId || this.chat.liveId)) void this.join(true, { full: true })
  }

  /** Returning to the app: reconnect if needed and re-fetch anything asked meanwhile. */
  onForeground() {
    if (this.auth !== 'signed-in') return
    if (this.conn !== 'open') {
      this.gw.start()
      return
    }
    void this.refreshActive()
    void this.refreshSessions()
    if (this.route.view === 'chat') this.markRead(this.chat?.storedId)
    if (this.chat && (this.chat.liveId || this.chat.storedId)) {
      // Away for a while: messages may have been missed, so re-read the chat (in the
      // background — what is on screen stays). A quick glance away only checks for asks.
      const away = Date.now() - this.hiddenAt
      void this.join(true, { full: this.hiddenAt > 0 && away > 15_000 })
    }
  }

  private hiddenAt = 0

  // ── routing ─────────────────────────────────────────────────────────

  private onRoute() {
    const route = parseRoute(location.hash)
    const cameFromList = this.route.view === 'list'
    const left = this.route.view === 'chat' ? this.route.storedId : null
    this.route = route
    if (left && !(route.view === 'chat' && route.storedId === left)) this.markRead(left)
    if (route.view === 'chat') this.markRead(route.storedId)
    this.drawerOpen = false
    if (route.view === 'chat' && route.storedId) {
      // Android app: the chat is on screen, so its notification is no longer news.
      try {
        ;(globalThis as { TalariaNotify?: { chatOpened(id: string): void } }).TalariaNotify?.chatOpened(route.storedId)
      } catch {
        /* not in the Android app */
      }
    }
    if (route.view === 'chat') {
      const same = this.chat && (route.storedId === null ? this.chat.storedId === null : this.chat.storedId === route.storedId)
      if (!same) this.openChat(route.storedId)
      // Re-entering the chat that was still loaded: refresh it from Hermes in the
      // background so going back and in again always shows the saved truth.
      else if (cameFromList && this.chat?.liveId && this.conn === 'open') void this.join(true, { full: true })
    }
  }

  // ── background processes ───────────────────────────────────────────

  /** False once Hermes says it has no process RPCs (older versions): the UI then hides them. */
  processesSupported = $state(true)

  private noteProcessError(e: unknown) {
    if (isUnknownMethod(e) || /unknown method|method not found/i.test((e as Error)?.message ?? '')) this.processesSupported = false
  }

  /** Background processes of a running chat (the open one by default). */
  async chatProcesses(liveId = this.chat?.liveId): Promise<BgProcess[]> {
    if (!liveId || this.conn !== 'open' || !this.processesSupported) return []
    try {
      const res = await this.gw.request<{ processes?: BgProcess[] }>('process.list', { session_id: liveId }, 15_000)
      const list = res.processes ?? []
      if (this.chat?.liveId === liveId) {
        const running = list.filter((p) => p.status === 'running')
        this.chat.runningProcs = running.length
        // Jobs Hermes will report back on: when one finishes, Hermes starts a turn in this chat by itself.
        this.chat.waitingJobs = running
          .filter((p) => p.notify_on_complete === true || (Array.isArray(p.watch_patterns) && p.watch_patterns.length > 0))
          .map((p) => ({ command: p.command, startedAt: Date.now() - (p.uptime_seconds ?? 0) * 1000 }))
      }
      return list
    } catch (e) {
      this.noteProcessError(e)
      throw e
    }
  }

  private procsInFlight = false
  /** Keeps the open chat's "running in background" count fresh (cheap; only while the chat is on screen). */
  async refreshChatProcs() {
    const chat = this.chat
    if (!chat?.liveId || this.route.view !== 'chat' || this.procsInFlight || !this.processesSupported) return
    this.procsInFlight = true
    try {
      await this.chatProcesses(chat.liveId)
    } catch {
      /* shown when the sheet is opened */
    } finally {
      this.procsInFlight = false
    }
  }

  /** Every running chat's processes, plus anything Hermes runs that no running chat owns. */
  async allProcesses(): Promise<{ chats: ChatProcesses[]; other: BgProcess[] }> {
    if (this.conn !== 'open') throw new Error('Not connected')
    await this.refreshActive()
    const chats: ChatProcesses[] = []
    const owned = new Set<string>()
    for (const l of Object.values(this.live)) {
      try {
        const processes = await this.chatProcesses(l.id)
        for (const p of processes) owned.add(p.session_id)
        if (processes.length) {
          const row = this.sessions.find((s) => s.id === l.sessionKey)
          chats.push({ liveId: l.id, storedId: l.sessionKey, title: row?.title || l.title || row?.preview || 'Untitled chat', processes })
        }
      } catch {
        /* that chat closed meanwhile */
      }
    }
    let other: BgProcess[] = []
    try {
      if (this.gw.canonical) return { chats, other } // no cross-chat list on the session gateway
      const res = await this.gw.request<{ processes?: { session_id: string; command: string; status: string; uptime?: number }[] }>('agents.list', {}, 15_000)
      other = (res.processes ?? [])
        .filter((p) => !owned.has(p.session_id))
        .map((p) => ({ session_id: p.session_id, command: p.command, status: p.status, uptime_seconds: p.uptime ?? null }))
    } catch (e) {
      this.noteProcessError(e)
    }
    return { chats, other }
  }

  /** Stop one background process; only the chat that started it can. */
  async killProcess(liveId: string, processId: string): Promise<{ status: string; output?: string }> {
    const res = await this.gw.request<{ status: string; output?: string; error?: string }>('process.kill', { session_id: liveId, process_id: processId }, 20_000)
    if (res.status === 'error' || res.status === 'not_found') throw new Error(res.error || 'Could not stop it')
    void this.refreshChatProcs()
    return res
  }

  /** Stop every background process Hermes is running, in every chat. */
  async stopAllProcesses(): Promise<number> {
    let killed = 0
    if (this.gw.canonical) {
      // The session gateway stops one chat's processes at a time.
      for (const l of Object.values(this.live)) {
        try {
          killed += (await this.gw.request<{ killed?: number }>('process.stop', { session_id: l.id }, 30_000)).killed ?? 0
        } catch {
          /* closed meanwhile */
        }
      }
    } else {
      killed = (await this.gw.request<{ killed?: number }>('process.stop', {}, 30_000)).killed ?? 0
    }
    void this.refreshChatProcs()
    return killed
  }

  // ── share to Talaria (Android app) ─────────────────────────────────

  /** Waiting for the user to pick a chat. */
  pendingShare = $state<SharePayload | null>(null)
  /** Picked: the composer of the chosen chat takes this text and these files. */
  shareDraft = $state<{ key: string; text: string; files: File[] } | null>(null)

  /** Take what the Android app received (it holds it until the page asks). */
  pullShare() {
    if (this.auth !== 'signed-in') return
    let raw = ''
    try {
      raw = (globalThis as { TalariaNotify?: { takeShare?: () => string } }).TalariaNotify?.takeShare?.() ?? ''
    } catch {
      return
    }
    if (!raw) return
    try {
      const p = JSON.parse(raw) as Partial<SharePayload>
      const share: SharePayload = { text: String(p.text ?? ''), files: Array.isArray(p.files) ? p.files : [], skipped: Array.isArray(p.skipped) ? p.skipped : [] }
      if (!share.text && !share.files.length) {
        if (share.skipped.length) this.flash(`Too large to share: ${share.skipped.join(', ')}`)
        return
      }
      this.pendingShare = share
    } catch {
      this.flash('Could not read what was shared')
    }
  }

  /** Put the share into a chat's message box (null = a new chat). Nothing is sent until you press Send. */
  shareInto(storedId: string | null) {
    const share = this.pendingShare
    if (!share) return
    this.pendingShare = null
    const files = share.files.map((f) => {
      const bin = atob(f.base64)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      return new File([bytes], f.name, { type: f.mime })
    })
    // Keyed like the composer's drafts, so only the chosen chat's box takes it.
    this.shareDraft = { key: storedId ?? `new:${this.profile ?? ''}`, text: share.text, files }
    if (share.skipped.length) this.flash(`Left out (over 25 MB): ${share.skipped.join(', ')}`)
    this.navigate(storedId ? `#/s/${encodeURIComponent(storedId)}` : '#/new')
  }

  // ── context size per chat ──────────────────────────────────────────

  /** Last known context size per chat (stored id), kept on the device. */
  context = $state<Record<string, ContextSize>>(loadContext())
  /** Hermes's compaction settings for the current profile. */
  compression = $state<CompressionConfig | null>(null)

  /** Record a usage report ({context_used, context_max, …}) for a chat. */
  noteUsage(storedId: string | null | undefined, usage: unknown) {
    if (!storedId || !usage || typeof usage !== 'object') return
    const u = usage as Record<string, unknown>
    const used = Number(u.context_used || 0)
    const max = Number(u.context_max || 0)
    if (!used || !max) return
    const prev = this.context[storedId]
    if (prev && prev.used === used && prev.max === max) return
    this.context = { ...this.context, [storedId]: { used, max, estimated: u.context_estimated === true, at: Date.now() } }
    try {
      const entries = Object.entries(this.context).sort((a, b) => b[1].at - a[1].at).slice(0, 300)
      localStorage.setItem(CONTEXT_KEY, JSON.stringify(Object.fromEntries(entries)))
    } catch {
      /* storage unavailable */
    }
  }

  async refreshCompression() {
    try {
      this.compression = await compressionConfig(this.profile)
    } catch {
      /* keep the default rule */
    }
  }

  private contextTick = 0
  /** Context of running chats that aren't open (one small request each, about once a minute). */
  private async refreshOtherContexts() {
    if (++this.contextTick % 6 !== 1) return
    for (const l of Object.values(this.live)) {
      if (l.id === this.chat?.liveId) continue
      try {
        this.noteUsage(l.sessionKey, await this.usageOf(l.id, 10_000))
      } catch {
        /* closed meanwhile */
      }
    }
  }

  /** Text to add to the message box as a quote (from a selection in the chat). */
  quoteDraft = $state<string | null>(null)

  // ── what Hermes learned after replies, and its status notices ────

  /** Review summaries per chat (Hermes doesn't save them in the chat), kept on this device. */
  reviews = $state<Record<string, { text: string; at: number }[]>>(loadReviews())
  /** Hermes's notices for the open chat ("still starting…", warnings). */
  notices = $state<{ key: string; text: string; level: string; until: number | null }[]>([])

  private storedIdFor(liveId: string | undefined): string | null {
    if (!liveId) return null
    if (this.chat?.liveId === liveId) return this.chat.storedId
    return Object.values(this.live).find((l) => l.id === liveId)?.sessionKey ?? null
  }

  private addReview(storedId: string, text: string) {
    const list = [...(this.reviews[storedId] ?? []), { text, at: Date.now() / 1000 }].slice(-30)
    this.reviews = { ...this.reviews, [storedId]: list }
    try {
      const entries = Object.entries(this.reviews)
      const kept = Object.fromEntries(entries.slice(-200))
      localStorage.setItem(REVIEWS_KEY, JSON.stringify(kept))
    } catch {
      /* storage unavailable */
    }
  }

  /** Opening a chat from a search: start its in-chat search with this text. */
  pendingChatSearch = $state<string | null>(null)

  // ── subagents ──────────────────────────────────────────────────────

  /** Put the chat's running subagents back on screen (live updates continue from there). */
  async refreshSubagents(chat: ChatState) {
    if (!chat.liveId || this.conn !== 'open') return
    try {
      const res = await this.gw.request<{ subagents?: Record<string, unknown>[] }>('subagent.list', { session_id: chat.liveId }, 15_000)
      if (this.chat !== chat || !res.subagents?.length) return
      mergeSubagentList(chat.transcript, res.subagents)
    } catch {
      /* older Hermes, or not attached yet: live events still fill it in */
    }
  }

  /** "Check now" on a quiet turn: ask Hermes for the chat's current state and say what it found. */
  async checkQuietChat() {
    const chat = this.chat
    if (!chat) return
    const before = chat.transcript.items.length
    await this.join(true)
    if (this.chat !== chat) return
    if (!chat.transcript.running) this.flash('Hermes has finished this turn')
    else if (this.prompts.some((p) => p.sessionId === chat.liveId)) this.flash('Hermes is waiting for your answer')
    else if (chat.transcript.items.length > before) this.flash('Caught up on what was missed')
    else this.flash('Hermes says it is still working on this')
  }

  /** Stop one subagent; the others and the main turn keep going. */
  async stopSubagent(subagentId: string) {
    const sid = this.chat?.liveId
    if (!sid) throw new Error('Open the chat first')
    await this.gw.request('subagent.interrupt', { session_id: sid, subagent_id: subagentId }, 20_000)
  }

  /** Token use of the open chat so far (live sessions only). */
  async chatUsage(): Promise<ChatUsage | null> {
    const chat = this.chat
    if (!chat?.liveId || this.conn !== 'open') return null
    const u = await this.usageOf(chat.liveId, 20_000)
    this.noteUsage(chat.storedId, u)
    return u
  }

  /** A chat's token use: `session.usage`, or `session.stats` on the session gateway (same numbers, other names). */
  private async usageOf(sessionId: string, timeoutMs: number): Promise<ChatUsage> {
    if (!this.gw.canonical) return this.gw.request<ChatUsage>('session.usage', { session_id: sessionId }, timeoutMs)
    return usageFromStats(await this.gw.request<Record<string, unknown>>('session.stats', { session_id: sessionId }, timeoutMs))
  }

  /** Throw away what is on screen and load the chat from Hermes again (same as opening another chat and coming back). */
  reloadChat() {
    const chat = this.chat
    if (!chat) return
    this.joinSeq++
    this.joinInFlight = null
    this.openChat(chat.storedId)
  }

  navigate(hash: string) {
    if (location.hash === hash) this.onRoute()
    else location.hash = hash
  }

  private openChat(storedId: string | null) {
    this.notices = []
    const row = storedId ? this.sessions.find((s) => s.id === storedId) : undefined
    this.chat = {
      storedId,
      liveId: null,
      title: row?.title || (storedId ? '' : 'New chat'),
      transcript: emptyTranscript(),
      loading: storedId !== null,
      error: '',
      info: { model: '', provider: '', reasoning: '', yolo: false, approvalMode: '' },
      queued: [],
      remoteTurnAt: null,
      slow: false,
      needsSync: false,
      runningProcs: 0,
      waitingJobs: [],
      lastEventAt: Date.now(),
      generation: null,
      revision: null,
    }
    if (storedId && this.conn === 'open') void this.join(false)
  }

  // ── sessions ────────────────────────────────────────────────────────

  /** `profile` param for profile-scoped requests (omitted for the dashboard's own profile). */
  private scoped(params: Record<string, unknown>): Record<string, unknown> {
    return this.profile ? { ...params, profile: this.profile } : params
  }

  async refreshProfiles() {
    if (this.conn !== 'open') return
    try {
      const res = await this.gw.request<{ profiles?: Record<string, unknown>[] }>('profiles.list', {})
      this.profiles = (res.profiles ?? []).map((r) => ({
        name: String(r.name),
        displayName: String(r.display_name || r.name),
        model: String(r.model || ''),
        isDefault: r.is_default === true,
      }))
      // A remembered profile that no longer exists falls back to the dashboard's own.
      if (this.profile && this.profiles.length && !this.profiles.some((p) => p.name === this.profile)) {
        this.setProfile(null)
      }
    } catch {
      this.profiles = []
    }
  }

  profileLabel(): string {
    if (!this.profile) return 'Dashboard profile'
    return this.profiles.find((p) => p.name === this.profile)?.displayName ?? this.profile
  }

  setProfile(name: string | null) {
    if (name === this.profile) return
    this.profile = name
    this.gw.profile = name
    void this.refreshCompression()
    try {
      if (name) localStorage.setItem(PROFILE_KEY, name)
      else localStorage.removeItem(PROFILE_KEY)
    } catch {
      /* storage unavailable */
    }
    this.sessions = []
    this.sessionsLoaded = false
    this.chat = null
    this.navigate('#/')
    void this.refreshSessions()
  }

  async refreshSessions() {
    if (this.conn !== 'open') return
    const profileAtRequest = this.profile
    try {
      // Prefer the dashboard list (it carries pinned state); fall back to the gateway's.
      let rows: Record<string, unknown>[]
      try {
        rows = (await listStoredSessions(this.profile)) as unknown as Record<string, unknown>[]
      } catch {
        const res = await this.gw.request<{ sessions: Record<string, unknown>[] }>('session.list', this.scoped(this.gw.canonical ? { scope: 'stored', limit: 200 } : { limit: 500 }))
        rows = res.sessions ?? []
      }
      if (profileAtRequest !== this.profile) return
      this.sessions = rows.map((r) => ({
        id: String(r.id),
        title: String(r.title || ''),
        preview: String(r.preview || ''),
        startedAt: Number(r.last_active || r.started_at || 0),
        messageCount: Number(r.message_count || 0),
        source: String(r.source || ''),
        pinned: r.pinned === true,
        unread: r.unread === true && !this.readGuard(String(r.id), Number(r.last_active || r.started_at || 0)),
      }))
      this.sessionsError = ''
    } catch (e) {
      this.sessionsError = (e as Error).message
    } finally {
      this.sessionsLoaded = true
    }
  }

  private scheduleSessionsRefresh() {
    if (this.refreshSessionsTimer) clearTimeout(this.refreshSessionsTimer)
    this.refreshSessionsTimer = setTimeout(() => {
      this.refreshSessionsTimer = null
      void this.refreshSessions()
      void this.refreshActive()
    }, 600)
  }

  private activeInFlight: Promise<void> | null = null
  /** Single-flight: Hermes answers one request at a time per connection, so never stack these. */
  refreshActive(): Promise<void> {
    if (!this.activeInFlight) this.activeInFlight = this.doRefreshActive().finally(() => (this.activeInFlight = null))
    return this.activeInFlight
  }

  private async doRefreshActive() {
    if (this.conn !== 'open') return
    try {
      const res = await this.gw.request<{ sessions: Record<string, unknown>[] }>('session.active_list', {})
      const map: Record<string, LiveSession> = {}
      for (const r of res.sessions ?? []) {
        const key = String(r.session_key || r.id)
        map[key] = {
          id: String(r.id),
          sessionKey: key,
          status: String(r.status || 'idle'),
          title: String(r.title || ''),
          lastActive: Number(r.last_active || 0),
        }
      }
      this.live = map
      this.settlePromptsFromActive()
      this.followLiveId()
      this.checkWaitingWithoutCard()
    } catch {
      /* transient */
    }
  }

  private missingLiveChecks = 0
  /**
   * Hermes gives a chat a new live id when it is reopened after being closed in
   * the background (idle timeout, or from the desktop). Follow it, or the open
   * chat stops receiving anything until another chat is opened and this one again.
   */
  private followLiveId() {
    const chat = this.chat
    if (!chat || !chat.storedId || this.conn !== 'open') return
    const live = this.liveFor(chat.storedId)
    if (live && live.id !== chat.liveId) {
      this.missingLiveChecks = 0
      void this.join(true, { full: true })
      return
    }
    if (!live && chat.liveId && !Object.values(this.live).some((l) => l.id === chat.liveId)) {
      // Gone from Hermes twice in a row (not just a race with a new session): stop using that id.
      if (++this.missingLiveChecks >= 2) {
        this.missingLiveChecks = 0
        const wasRunning = chat.transcript.running
        this.forgetLive(chat)
        if (wasRunning) void this.join(true, { full: true })
      }
    } else this.missingLiveChecks = 0
  }

  /** The chat's live session is gone: the next send or refresh reopens it by its saved id. */
  private forgetLive(chat: ChatState) {
    if (!chat.storedId) return
    const dead = chat.liveId
    chat.liveId = null
    if (chat.transcript.running) {
      chat.transcript.running = false
      for (const i of chat.transcript.items) if (i.kind === 'assistant') i.streaming = false
    }
    if (dead) this.prompts = this.prompts.filter((p) => p.sessionId !== dead)
  }

  /** Live state for a stored session id, if it is running in this Hermes process. */
  liveFor(storedId: string | null | undefined): LiveSession | undefined {
    if (!storedId) return undefined
    return this.live[storedId] ?? Object.values(this.live).find((l) => l.id === storedId)
  }

  // ── unread ─────────────────────────────────────────────────────────

  /** Chats this device just marked read: a list page already in flight must not repaint the dot. */
  private readAt = new Map<string, number>()
  /** True when "unread" is only a stale page: no activity since this device marked the chat read. */
  private readGuard(id: string, lastActiveSec: number) {
    const at = this.readAt.get(id) ?? 0
    return Date.now() - at < 10_000 && lastActiveSec * 1000 <= at
  }

  /** Mark a chat read in Hermes (clears its dot here and on the desktop). Throttled per chat. */
  markRead(storedId: string | null | undefined) {
    if (!storedId || this.conn !== 'open') return
    const last = this.readAt.get(storedId) ?? 0
    const row = this.sessions.find((s) => s.id === storedId)
    if (row?.unread) row.unread = false
    else if (Date.now() - last < 5_000) return
    this.readAt.set(storedId, Date.now())
    setSessionUnread(storedId, false, this.profile).catch(() => this.readAt.delete(storedId))
  }

  /** The chat list as shown: pinned first, then chats waiting on you, then most recent. */
  chatRows(query = '') {
    const q = query.trim().toLowerCase()
    const list = this.sessions.map((s) => {
      const live = this.liveFor(s.id)
      return { ...s, live, sortKey: Math.max(s.startedAt, live?.lastActive ?? 0) }
    })
    const filtered = q ? list.filter((r) => (r.title + ' ' + r.preview).toLowerCase().includes(q)) : list
    return filtered.sort((a, b) => {
      const pa = a.pinned ? 1 : 0
      const pb = b.pinned ? 1 : 0
      const wa = a.live?.status === 'waiting' ? 1 : 0
      const wb = b.live?.status === 'waiting' ? 1 : 0
      return pb - pa || wb - wa || b.sortKey - a.sortKey
    })
  }

  /** Show or hide the chat list next to the chat (a drawer on narrow screens). */
  toggleSidebar(open?: boolean) {
    if (this.wide) this.setSetting('sidebar', open ?? !this.settings.sidebar)
    else this.drawerOpen = open ?? !this.drawerOpen
  }

  /** Sessions with an unanswered ask, for badges and the banner. */
  waitingStoredIds(): string[] {
    const ids = new Set<string>()
    for (const l of Object.values(this.live)) if (l.status === 'waiting') ids.add(l.sessionKey)
    for (const p of this.prompts) {
      const l = Object.values(this.live).find((x) => x.id === p.sessionId)
      ids.add(l?.sessionKey ?? p.sessionId)
    }
    return [...ids]
  }

  /**
   * The relay bug this app exists to avoid: Hermes says the open session is
   * waiting on the user, but no card is on screen. Re-join to fetch the ask.
   */
  private checkWaitingWithoutCard() {
    const chat = this.chat
    if (!chat?.storedId && !chat?.liveId) return
    const l = this.liveFor(chat.storedId) ?? Object.values(this.live).find((x) => x.id === chat.liveId)
    if (!l) return
    // Hermes says the turn is over but this view still shows it running: refetch.
    if (l.status === 'idle' && chat.transcript.running && Date.now() - this.lastChatEventAt > 3_000) {
      if (Date.now() - this.lastRejoin >= 4000) void this.join(true)
      return
    }
    // Hermes is working on this chat but the view never saw the turn start (missed updates).
    if ((l.status === 'working' || l.status === 'starting') && !chat.transcript.running) {
      if (Date.now() - this.lastRejoin >= 4000) void this.join(true)
      return
    }
    if (l.status !== 'waiting') return
    if (this.prompts.some((p) => p.sessionId === l.id)) return
    if (Date.now() - this.lastRejoin < 4000) return
    void this.join(true)
  }

  // ── joining a session ──────────────────────────────────────────────

  /**
   * Attach this device to the session: `session.activate` for a live one
   * (joins without displacing the desktop), `session.resume` otherwise. The
   * reply carries the transcript and every ask still waiting.
   */
  private joinInFlight: { promise: Promise<void>; full: boolean } | null = null

  /**
   * quiet=false: opening the chat (spinner until loaded).
   * quiet=true:  background check. Light by default — no transcript, just
   *              running state and waiting asks — because Hermes answers one
   *              request at a time per connection and a big transcript can take
   *              seconds to read. `full` re-reads the transcript in the background.
   */
  join(quiet: boolean, opts: { full?: boolean } = {}): Promise<void> {
    const chat = this.chat
    if (!chat || this.conn !== 'open') return Promise.resolve()
    const full = !quiet || !!opts.full || !chat.transcript.items.length
    const pending = this.joinInFlight
    // Never stack joins: a light check rides on anything in flight; a full read rides on a full one.
    if (pending && (!full || pending.full)) return pending.promise
    const promise = this.doJoin(chat, quiet, full).finally(() => {
      if (this.joinInFlight?.promise === promise) this.joinInFlight = null
    })
    this.joinInFlight = { promise, full }
    return promise
  }

  private async doJoin(chat: ChatState, quiet: boolean, full: boolean) {
    const seq = ++this.joinSeq
    this.lastRejoin = Date.now()
    let slowTimer: ReturnType<typeof setTimeout> | null = null
    if (!quiet) {
      chat.loading = true
      slowTimer = setTimeout(() => (chat.slow = true), 4000)
    }
    try {
      if (!quiet || Object.keys(this.live).length === 0) await this.refreshActive()
      const live = this.liveFor(chat.storedId) ?? (chat.liveId ? Object.values(this.live).find((l) => l.id === chat.liveId) : undefined)
      const timeout = full ? 120_000 : 30_000
      let res: JoinResult
      let activated: JoinResult | null = null
      if (live && !this.gw.canonical) {
        try {
          activated = await this.gw.request<JoinResult>('session.activate', { session_id: live.id, omit_messages: !full }, timeout)
        } catch (e) {
          // Closed in the background since the list was read: reopen it by its saved id.
          if (!isGoneError(e) || !chat.storedId) throw e
          for (const [k, l] of Object.entries(this.live)) if (l.id === live.id) delete this.live[k]
        }
      }
      if (activated) {
        res = activated
      } else if (chat.storedId) {
        res = await this.gw.request<JoinResult>(
          'session.resume',
          // inline_images=false: pictures arrive as "[image]" instead of re-sending every stored photo.
          // The session gateway refuses unknown keys and never inlines pictures anyway.
          this.scoped(
            this.gw.canonical
              ? { session_id: chat.storedId, omit_messages: !full }
              : { session_id: chat.storedId, omit_messages: !full, inline_images: false },
          ),
          timeout,
        )
      } else return
      if (seq !== this.joinSeq || this.chat !== chat) return
      this.applySnapshot(chat, res, full)
      if (!quiet) void this.refreshChatProcs()
      // Subagents still at work aren't in the saved history: ask Hermes for them after a (re)load.
      if (res.running && (full || !quiet)) void this.refreshSubagents(chat)
      // The light check says the turn is over but this view never saw it finish: re-read once.
      if (!full && !res.running && chat.transcript.running) {
        chat.transcript.running = false
        for (const i of chat.transcript.items) if (i.kind === 'assistant') i.streaming = false
        chat.needsSync = true
        void this.refreshHistory(chat)
      }
    } catch (e) {
      if (seq !== this.joinSeq || this.chat !== chat) return
      if (!quiet) chat.error = (e as Error).message || 'Could not open this chat'
    } finally {
      if (slowTimer) clearTimeout(slowTimer)
      if (seq === this.joinSeq && this.chat === chat) {
        if (!quiet) chat.loading = false
        chat.slow = false
      }
    }
  }

  private applySnapshot(chat: ChatState, res: JoinResult, full = true) {
    chat.liveId = res.session_id
    if (typeof res.execution_generation === 'number') chat.generation = res.execution_generation
    if (typeof res.revision === 'number') chat.revision = res.revision
    if (res.stored_session_id && !chat.storedId) chat.storedId = res.stored_session_id
    if (res.info?.title) chat.title = res.info.title
    if (res.info) this.applyInfo(chat, res.info)
    chat.error = ''
    const t = chat.transcript
    const running = !!res.running
    if (!full || res.messages_omitted) {
      this.applyLightSnapshot(chat, res)
      return
    }
    // Keep the live streaming row while a turn is in flight; the server's
    // history only has finished messages.
    const streamingTail = t.items.filter((i) => i.kind === 'assistant' && i.streaming)
    let fresh = fromHistory(res.messages ?? [])
    const inflightText = res.inflight?.assistant ?? ''
    // In-flight text includes commentary the saved history already shows: add only the rest.
    const remainder = running ? inflightRemainder(fresh, inflightText) : ''
    if (running && remainder.trim() && streamingTail.length === 0) {
      fresh = [...fresh, { kind: 'assistant', id: `inflight-${res.session_id}`, text: remainder.replace(/^\s+/, ''), reasoning: '', streaming: true }]
    }
    if (!running) chat.needsSync = false
    // If live updates were missed, the server's in-flight text is ahead of ours.
    const tail = streamingTail[streamingTail.length - 1]
    if (running && tail && tail.kind === 'assistant' && remainder.trim().length > tail.text.length) tail.text = remainder.replace(/^\s+/, '')
    // Tool calls still running aren't saved yet: keep them so they don't vanish mid-turn.
    const freshTools = new Set(fresh.filter((i) => i.kind === 'tool').map((i) => (i as { toolId: string }).toolId))
    const liveTools = running
      ? t.items.slice(lastUserIndex(t.items) + 1).filter((i) => i.kind === 'tool' && i.status === 'running' && !freshTools.has(i.toolId))
      : []
    const keep = new Set([...liveTools, ...(running ? streamingTail : [])])
    const settled = t.items.filter((i) => !keep.has(i))
    t.items = running ? uniqueIds([...reconcile(settled, fresh), ...liveTools, ...streamingTail]) : reconcile(t.items, fresh)
    t.running = running
    if (!running) t.status = ''

    // A message Hermes is holding to run after this turn.
    const queuedText = res.queued?.user ?? gatewayQueued(res)
    if (queuedText && !chat.queued.includes(queuedText)) chat.queued = [queuedText]
    if (!queuedText && !running) chat.queued = []

    this.applyAsks(res)
  }

  private applyAsks(res: JoinResult) {
    // The snapshot is authoritative: asks answered elsewhere while we were away disappear.
    let prompts = res.open_requests || res.prompts
      ? this.prompts.filter((p) => p.sessionId !== res.session_id)
      : this.prompts.filter((p) => !(p.sessionId === res.session_id && p.kind === 'approval' && p.legacy))
    const open = res.open_requests ?? []
    for (const r of open) {
      const prompt = promptFromRequest({ id: r.id, method: r.method, params: { session_id: res.session_id, ...r.params } })
      if (prompt) prompts = upsertPrompt(prompts, prompt)
    }
    for (const r of res.prompts ?? []) {
      const prompt = promptFromShared(res.session_id, r)
      if (prompt) prompts = upsertPrompt(prompts, prompt)
    }
    if (!open.some((r) => r.method === 'approval') && res.pending_approval) {
      prompts = upsertPrompt(prompts, promptFromPendingApproval(res.session_id, res.pending_approval))
    }
    for (const p of prompts) if (!this.promptSeenAt.has(p.id)) this.promptSeenAt.set(p.id, Date.now())
    this.prompts = prompts
  }

  // ── cards answered elsewhere ───────────────────────────────────────
  // Hermes tells no one when a question is answered on another device (only
  // timeouts and interrupts are announced), so a card here can outlive its
  // question. Signs it was answered: the turn ends, the agent carries on
  // (it is blocked while it waits), or the chat stops being "waiting".

  private promptSeenAt = new Map<string, number>()
  private settleTimer: ReturnType<typeof setTimeout> | null = null
  private lastSettleCheck = 0

  private dropPrompts(keep: (p: Prompt) => boolean) {
    const next = this.prompts.filter(keep)
    if (next.length === this.prompts.length) return
    for (const p of this.prompts) if (!next.includes(p)) this.promptSeenAt.delete(p.id)
    this.prompts = next
  }

  /** The agent did something after a card appeared: ask Hermes which questions are still open. */
  private settlePromptsSoon(sessionId: string) {
    const now = Date.now()
    const stale = this.prompts.some((p) => p.sessionId === sessionId && now - (this.promptSeenAt.get(p.id) ?? now) > 1500)
    if (!stale || this.settleTimer) return
    const wait = Math.max(800, 3000 - (now - this.lastSettleCheck))
    this.settleTimer = setTimeout(() => {
      this.settleTimer = null
      this.lastSettleCheck = Date.now()
      if (this.chat?.liveId === sessionId) void this.join(true)
    }, wait)
  }

  /** Hermes lists the chat as no longer waiting: its cards were answered (or withdrawn) somewhere. */
  private settlePromptsFromActive() {
    const now = Date.now()
    const live = Object.values(this.live)
    this.dropPrompts((p) => {
      const l = live.find((x) => x.id === p.sessionId)
      if (!l || l.status === 'waiting') return true
      return now - (this.promptSeenAt.get(p.id) ?? now) < 6000
    })
  }

  /** Running state, in-flight text, queue and asks — without touching the transcript. */
  private applyLightSnapshot(chat: ChatState, res: JoinResult) {
    const t = chat.transcript
    const running = !!res.running
    if (running) {
      // A turn started on another device: show its prompt (Hermes sends no user text with message.start).
      const user = stripRestated(res.inflight?.user ?? gatewayPrompts(res, 'started')).text.trim()
      // The turn's own prompt, not a correction sent during it (corrections belong to the running turn).
      const lastUser = t.items[lastUserIndex(t.items)]
      if (user && (!lastUser || lastUser.kind !== 'user' || lastUser.text.trim() !== user)) {
        // Put the prompt where that turn began, ahead of anything it already streamed.
        const at = chat.remoteTurnAt ?? t.items.length
        const wake = systemWakeTitle(user)
        const row = { kind: 'user' as const, id: `remote-u-${Date.now()}`, text: user, ts: Date.now() / 1000, ...(wake ? { system: { title: wake } } : {}) }
        t.items.splice(Math.min(at, t.items.length), 0, row)
      }
      chat.remoteTurnAt = null
      const tail = [...t.items].reverse().find((i) => i.kind === 'assistant' && i.streaming)
      // Only the part of the in-flight text that isn't already on screen.
      const settled = t.items.filter((i) => i !== tail)
      const remainder = inflightRemainder(settled, res.inflight?.assistant ?? '').replace(/^\s+/, '')
      if (remainder) {
        if (tail && tail.kind === 'assistant') {
          if (remainder.length > tail.text.length) tail.text = remainder
        } else {
          t.items.push({ kind: 'assistant', id: `inflight-${res.session_id}-${Date.now()}`, text: remainder, reasoning: '', streaming: true })
        }
      }
      t.running = true
    }
    const queuedText = res.queued?.user ?? gatewayQueued(res)
    if (queuedText && !chat.queued.includes(queuedText)) chat.queued = [queuedText]
    if (!queuedText && !running) chat.queued = []
    this.applyAsks(res)
  }

  private historyInFlight = false
  private lastSyncAttempt = 0
  /**
   * After a turn ends, replace the live view of that turn with what Hermes saved
   * (final answer, no streaming leftovers). One read per finished turn; if it
   * fails (a big chat behind a slow server) the watchdog retries until it lands.
   */
  private async refreshHistory(chat: ChatState) {
    if (!chat.liveId || this.historyInFlight) return
    this.historyInFlight = true
    this.lastSyncAttempt = Date.now()
    try {
      const res = await this.gw.request<{ messages: HistoryMessage[] }>('session.history', { session_id: chat.liveId }, 120_000)
      if (this.chat !== chat || chat.transcript.running) return
      chat.transcript.items = replaceTail(chat.transcript.items, fromHistory(res.messages ?? []))
      chat.needsSync = false
    } catch {
      /* keep the live view; the watchdog retries */
    } finally {
      this.historyInFlight = false
    }
  }

  // ── events ─────────────────────────────────────────────────────────

  private onEvent(ev: GatewayEvent) {
    const p = (ev.payload ?? {}) as Record<string, unknown>
    this.noteGeneration(ev, p)
    switch (ev.type) {
      case 'approval.request':
      case 'clarify.request': {
        const prompt = promptFromShared(ev.session_id ?? '', p)
        if (prompt) this.addPrompt(prompt)
        return
      }
      case 'approval.settled':
      case 'clarify.settled':
        this.dropPrompts((x) => x.id !== p.prompt_id)
        return
      case 'request.cancel':
        this.prompts = this.prompts.filter((x) => x.id !== p.id)
        return
      case 'approval.cancelled':
        this.prompts = this.prompts.filter((x) => !(x.kind === 'approval' && x.sessionId === ev.session_id))
        return
      case 'sessions.changed':
        this.scheduleSessionsRefresh()
        // The open chat was closed in the background: see at once whether it was reopened elsewhere.
        if (this.chat?.storedId && !this.chat.liveId) void this.refreshActive()
        return
      case 'session.reclaimed': {
        // Hermes closed an idle chat in the background (sent to everyone, not to the chat).
        const dead = typeof p.session_id === 'string' ? p.session_id : ''
        const stored = typeof p.stored_session_id === 'string' ? p.stored_session_id : ''
        for (const [k, l] of Object.entries(this.live)) if (l.id === dead) delete this.live[k]
        const chat = this.chat
        if (chat && ((dead && chat.liveId === dead) || (stored && chat.storedId === stored))) this.forgetLive(chat)
        return
      }
      case 'session.info': {
        if (this.chat && ev.session_id === this.chat.liveId) this.applyInfo(this.chat, p)
        return
      }
      case 'session.usage': {
        this.noteUsage(this.storedIdFor(ev.session_id), p.usage)
        return
      }
      case 'review.summary': {
        // After a reply, Hermes's self-improvement review saved skills or memories.
        const text = typeof p.text === 'string' ? p.text.trim() : ''
        const key = this.storedIdFor(ev.session_id)
        if (text && key) this.addReview(key, text)
        return
      }
      case 'notification.show': {
        if (ev.session_id && ev.session_id !== this.chat?.liveId) return
        const text = typeof p.text === 'string' ? p.text.trim() : ''
        if (!text) return
        const key = String(p.key || p.id || text)
        const ttl = typeof p.ttl_ms === 'number' && p.ttl_ms > 0 ? p.ttl_ms : null
        this.notices = [...this.notices.filter((n) => n.key !== key), { key, text, level: String(p.level || 'info'), until: ttl ? Date.now() + ttl : null }]
        if (ttl) setTimeout(() => (this.notices = this.notices.filter((n) => !(n.key === key && n.until !== null && n.until <= Date.now()))), ttl + 50)
        return
      }
      case 'notification.clear': {
        const key = String(p.key || p.id || '')
        if (key) this.notices = this.notices.filter((n) => n.key !== key)
        return
      }
      case 'session.title': {
        const title = typeof p.title === 'string' ? p.title : ''
        if (title && this.chat && ev.session_id === this.chat.liveId) this.chat.title = title
        this.scheduleSessionsRefresh()
        return
      }
    }
    // A turn cannot finish while it waits for an answer: its cards are settled.
    if (ev.type === 'message.complete' && ev.session_id && p.usage) this.noteUsage(this.storedIdFor(ev.session_id), p.usage)
    if (ev.type === 'message.complete' && ev.session_id) {
      const sid = ev.session_id
      this.dropPrompts((p) => p.sessionId !== sid)
      // Watched it finish: read. (Delayed so Hermes has saved the reply first.)
      const c = this.chat
      if (c?.liveId === sid && this.route.view === 'chat' && document.visibilityState === 'visible') {
        setTimeout(() => {
          if (this.chat === c && this.route.view === 'chat' && document.visibilityState === 'visible') {
            this.readAt.delete(c.storedId ?? '')
            this.markRead(c.storedId)
          }
        }, 2500)
      }
    } else if (ev.session_id && AGENT_PROGRESS.has(ev.type)) this.settlePromptsSoon(ev.session_id)
    const chat = this.chat
    if (chat && ev.session_id && ev.session_id === chat.liveId) {
      this.lastChatEventAt = Date.now()
      // Coarse on purpose: the screen only needs minutes.
      if (this.lastChatEventAt - chat.lastEventAt > 5_000) chat.lastEventAt = this.lastChatEventAt
      if (ev.type === 'session.replay_gap' || ev.type === 'session.reclaimed') {
        // Hermes says some live updates were dropped: take a fresh snapshot.
        void this.join(true)
        return
      }
      // A queued message starts running: move it from the queue into the chat.
      if (ev.type === 'message.start' && chat.queued.length && !chat.transcript.running) {
        addUserMessage(chat.transcript, chat.queued.shift()!)
      } else if (ev.type === 'message.start' && !chat.transcript.running && Date.now() - this.lastLocalSend > 5_000) {
        // A turn started elsewhere (desktop): fetch its prompt with a light check.
        chat.remoteTurnAt = chat.transcript.items.length
        setTimeout(() => void this.join(true), 300)
      }
      const { needsSnapshot } = applyEvent(chat.transcript, ev)
      if (needsSnapshot) {
        this.prompts = this.prompts.filter((x) => x.sessionId !== chat.liveId || x.kind !== 'approval' || !x.legacy)
        chat.needsSync = true
        void this.refreshHistory(chat)
        this.scheduleSessionsRefresh()
      }
    } else if (ev.type === 'message.start' || ev.type === 'message.complete') {
      this.scheduleSessionsRefresh()
    }
  }

  /** The session gateway stamps each turn's events with its number; controls must quote it. */
  private noteGeneration(ev: GatewayEvent, p: Record<string, unknown>) {
    const chat = this.chat
    if (!chat || !ev.session_id || ev.session_id !== chat.liveId) return
    const raw = (ev as unknown as Record<string, unknown>).execution_generation ?? p.execution_generation
    if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > (chat.generation ?? -1)) chat.generation = raw
  }

  private onServerRequest(req: ServerRequest) {
    const prompt = promptFromRequest(req)
    if (!prompt) return // not ours to answer (desktop-window bridges); another client will
    this.addPrompt(prompt)
  }

  private addPrompt(prompt: Prompt) {
    if (!this.promptSeenAt.has(prompt.id)) this.promptSeenAt.set(prompt.id, Date.now())
    this.prompts = upsertPrompt(this.prompts, prompt)
    try {
      navigator.vibrate?.(80)
    } catch {
      /* unsupported */
    }
    void this.refreshActive()
  }

  // ── answering asks ─────────────────────────────────────────────────

  answer(prompt: Prompt, result: Record<string, unknown>) {
    try {
      if ((prompt.kind === 'approval' || prompt.kind === 'clarify') && prompt.generation !== undefined) {
        // Session gateway: answered by its own verb, quoting the turn it belongs to.
        const base = { session_id: prompt.sessionId, execution_generation: prompt.generation, prompt_id: prompt.id }
        const req =
          prompt.kind === 'approval'
            ? this.gw.request('approval.respond', { ...base, choice: String(result.choice ?? 'deny') })
            : this.gw.request('clarify.respond', {
                ...base,
                answer: result.outcome === 'submitted' ? clarifyAnswerText(prompt, (result.answers ?? {}) as Record<string, string>) : '',
              })
        void req.catch((e) => this.flash((e as Error).message))
      } else if (prompt.kind === 'approval' && prompt.legacy) {
        void this.gw
          .request('approval.respond', { session_id: prompt.sessionId, choice: result.choice })
          .catch((e) => this.flash((e as Error).message))
      } else {
        this.gw.respond(prompt.id, result)
      }
      this.prompts = this.prompts.filter((p) => p.id !== prompt.id)
    } catch (e) {
      this.flash(e instanceof RpcError ? 'Not connected. Your answer was not sent — try again.' : (e as Error).message)
    }
  }

  // ── sending ────────────────────────────────────────────────────────

  /** When this device last started a turn (so message.start isn't mistaken for a remote one). */
  private lastLocalSend = 0

  async send(text: string, files: OutgoingFile[]) {
    this.lastLocalSend = Date.now()
    const chat = this.chat
    if (!chat) return
    const body = text.trim()
    if (!body && files.length === 0) return
    if (this.conn !== 'open') {
      this.flash('Not connected yet')
      throw new Error('offline')
    }
    const sid = await this.ensureLive(chat)
    // Pictures and PDFs attach to the session's next turn; other files are
    // staged and referenced from the prompt text (Hermes returns the reference).
    const refs: string[] = []
    for (const f of files) {
      if (f.kind === 'image') {
        const r = await this.gw.request<{ attached?: boolean; message?: string }>('image.attach_bytes', {
          session_id: sid, content_base64: f.base64, filename: f.name,
        }, 120_000)
        if (r && r.attached === false) throw new Error(r.message || `Could not attach ${f.name}`)
      } else if (f.kind === 'pdf' && !this.gw.canonical) {
        const r = await this.gw.request<{ attached?: boolean }>('pdf.attach', {
          session_id: sid, content_base64: f.base64, filename: f.name,
        }, 180_000)
        if (r && r.attached === false) throw new Error(`Could not attach ${f.name}`)
      } else {
        const r = await this.gw.request<{ attached?: boolean; ref_text?: string }>('file.attach', {
          session_id: sid, name: f.name, data_url: `data:${f.mime || 'application/octet-stream'};base64,${f.base64}`,
        }, 180_000)
        if (!r?.ref_text) throw new Error(`Could not attach ${f.name}`)
        refs.push(r.ref_text)
      }
    }
    const submitted = [...refs, body].filter((t) => t.trim()).join('\n\n')
    // While Hermes is busy, a normal send is queued to run after the current turn. On the session
    // gateway, messages held by a Stop run before this one, so it joins them in the queue.
    if (chat.transcript.running || (this.gw.canonical && chat.queued.length > 0)) {
      await this.queuePrompt(chat, sid, submitted, body)
      return
    }
    addUserMessage(
      chat.transcript,
      body,
      files.filter((f) => f.kind === 'image').map((f) => f.previewUrl),
      false,
      files.filter((f) => f.kind !== 'image').map((f) => f.name),
    )
    this.lastChatEventAt = Date.now()
    try {
      try {
        await this.gw.request('prompt.submit', { session_id: sid, text: submitted || ' ' })
      } catch (e) {
        // Hermes closed the chat in the background: reopen it and send again.
        if (!isGoneError(e) || !chat.storedId || files.length) throw e
        this.forgetLive(chat)
        const again = await this.ensureLive(chat)
        await this.gw.request('prompt.submit', { session_id: again, text: submitted || ' ' })
      }
    } catch (e) {
      chat.transcript.running = false
      chat.transcript.items.push({ kind: 'notice', id: `err-${Date.now()}`, text: (e as Error).message, level: 'error' })
    }
    this.scheduleSessionsRefresh()
  }

  /** Queue a message to run after the current turn (Hermes holds the queue). */
  async queue(text: string) {
    const chat = this.chat
    const body = text.trim()
    if (!chat || !body) return
    const sid = await this.ensureLive(chat)
    await this.queuePrompt(chat, sid, body, body)
  }

  private async queuePrompt(chat: ChatState, sid: string, submitted: string, shown: string) {
    this.lastLocalSend = Date.now()
    const res = await this.gw.request<{ status?: string }>('prompt.submit', { session_id: sid, text: submitted, queued: true })
    if (res?.status === 'queued') chat.queued.push(shown)
    else {
      // The turn ended in the meantime and this started right away.
      addUserMessage(chat.transcript, shown)
      this.lastChatEventAt = Date.now()
    }
  }

  // ── slash commands ─────────────────────────────────────────────────

  async completeSlash(text: string): Promise<{ items: { text: string; display: string; meta: string }[]; from: number }> {
    const sid = this.chat?.liveId ?? undefined
    const res = await this.gw.request<{ items?: { text: string; display?: string; meta?: string }[]; replace_from?: number | null }>(
      'complete.slash',
      { text, ...(sid ? { session_id: sid } : {}), ...(this.profile ? { profile: this.profile } : {}) },
      10_000,
    )
    return {
      items: (res.items ?? []).map((i) => ({ text: i.text, display: i.display || i.text, meta: i.meta || '' })),
      from: typeof res.replace_from === 'number' ? res.replace_from : 0,
    }
  }

  /**
   * Run a slash command the way Hermes' own clients do: `slash.exec` first;
   * if Hermes says it needs dispatching (4018), `command.dispatch` and act on
   * its result type (show output, send a message, prefill the composer…).
   */
  async runSlash(line: string, depth = 0): Promise<void> {
    const chat = this.chat
    if (!chat) return
    const notice = (text: string, level: 'info' | 'error' = 'info') => {
      chat.transcript.items.push({ kind: 'notice', id: `cmd-${Date.now()}-${Math.random()}`, text, level, command: line })
    }
    if (depth > 2) return notice('Command alias loop detected', 'error')
    const sid = await this.ensureLive(chat)
    const name = line.replace(/^\//, '').split(/\s+/)[0]
    const arg = line.includes(' ') ? line.slice(line.indexOf(' ') + 1).trim() : ''
    try {
      const r = await this.gw.request<{ output?: string; warning?: string }>('slash.exec', { session_id: sid, command: line }, 120_000)
      notice([r.output || 'Done.', r.warning].filter(Boolean).join('\n\n'))
      this.scheduleSessionsRefresh()
      return
    } catch (e) {
      if (!(e instanceof RpcError && e.code === 4018)) return notice(`/${name} failed: ${(e as Error).message}`, 'error')
    }
    try {
      const r = await this.gw.request<{ type?: string; output?: string; target?: string; message?: string; notice?: string; display?: string }>(
        'command.dispatch',
        { session_id: sid, name, ...(arg ? { arg } : {}) },
        120_000,
      )
      switch (r.type) {
        case 'alias':
          if (r.target) return this.runSlash(r.target.startsWith('/') ? r.target : `/${r.target}`, depth + 1)
          return
        case 'send':
          if (r.notice) notice(r.notice)
          if (r.message) {
            this.lastLocalSend = Date.now()
            addUserMessage(chat.transcript, r.display || line)
            this.lastChatEventAt = Date.now()
            await this.gw.request('prompt.submit', { session_id: sid, text: r.message })
          }
          return
        case 'prefill':
          if (r.notice) notice(r.notice)
          if (r.message) this.prefill = r.message
          return
        case 'skill':
          return notice(r.display || r.output || `Loaded skill ${name}`)
        default:
          return notice(r.output || 'Done.')
      }
    } catch (e) {
      notice(`/${name} failed: ${(e as Error).message}`, 'error')
    }
  }

  /** Text a command asked to put in the composer (consumed by the composer). */
  prefill = $state<string | null>(null)

  // ── approvals ──────────────────────────────────────────────────────

  async loadApprovalMode(): Promise<string> {
    const res = await this.gw.request<{ value?: string }>('config.get', this.scoped({ key: 'approvals.mode' }))
    const mode = String(res?.value || 'manual')
    if (this.chat) this.chat.info.approvalMode = mode
    return mode
  }

  async setApprovalMode(mode: string) {
    await this.gw.request('config.set', this.scoped({ key: 'approvals.mode', value: mode }))
    if (this.chat) this.chat.info.approvalMode = mode
    this.flash(`Approvals: ${APPROVAL_MODES.find((m) => m.value === mode)?.label ?? mode}`)
  }

  async setChatYolo(on: boolean) {
    const chat = this.chat
    if (!chat) return
    const sid = await this.ensureLive(chat)
    const res = await this.gw.request<{ value?: string }>('config.set', { session_id: sid, key: 'yolo', value: on ? 'on' : 'off' })
    chat.info.yolo = res?.value === undefined ? on : res.value === '1'
    this.flash(chat.info.yolo ? 'This chat runs without asking for approval' : 'This chat asks for approval again')
  }

  /** Make sure the chat has a live Hermes session (creating one for a new chat). */
  async ensureLive(chat: ChatState): Promise<string> {
    if (!chat.liveId) {
      if (chat.storedId) await this.join(false)
      else {
        const res = await this.gw.request<{ session_id: string; stored_session_id: string; info?: Record<string, unknown> }>(
          'session.create',
          this.scoped({}),
        )
        chat.liveId = res.session_id
        chat.storedId = res.stored_session_id
        if (res.info) this.applyInfo(chat, res.info)
        history.replaceState(null, '', `#/s/${encodeURIComponent(res.stored_session_id)}`)
        this.route = { view: 'chat', storedId: res.stored_session_id }
      }
    }
    if (!chat.liveId) throw new Error('Could not open the chat')
    return chat.liveId
  }

  // ── session gateway controls ───────────────────────────────────────

  /** The turn number the session gateway wants on stop and steer (nothing on the older server). */
  private generationOf(chat: ChatState): Record<string, number> {
    return this.gw.canonical && chat.generation !== null ? { execution_generation: chat.generation } : {}
  }

  /** Like generationOf, but asks Hermes first when this view never learned the number. */
  private async freshGenerationOf(chat: ChatState): Promise<Record<string, number>> {
    if (this.gw.canonical && chat.generation === null && chat.liveId) await this.readCas(chat, chat.liveId)
    return this.generationOf(chat)
  }

  /** The chat's current edit counter and turn number, read fresh (a light resume). */
  private async readCas(chat: ChatState, sid: string) {
    const snap = await this.gw.request<JoinResult>('session.resume', this.scoped({ session_id: sid, omit_messages: true }), 30_000)
    if (typeof snap.execution_generation === 'number') chat.generation = snap.execution_generation
    if (typeof snap.revision === 'number') chat.revision = snap.revision
    if (typeof snap.revision !== 'number' || typeof snap.execution_generation !== 'number') {
      throw new Error('Hermes did not say which version of this chat it has. Try again.')
    }
    return { revision: snap.revision, generation: snap.execution_generation }
  }

  /** One `session.mutate` (rewind, model, branch…), fenced on the chat as Hermes has it right now. */
  private async mutate(chat: ChatState, sid: string, operation: string, payload: Record<string, unknown>) {
    const { revision, generation } = await this.readCas(chat, sid)
    const res = await this.gw.request<Record<string, unknown>>(
      'session.mutate',
      { session_id: sid, request_id: uuid(), expected_revision: revision, expected_generation: generation, operation, payload },
      120_000,
    )
    if (typeof res.revision === 'number') chat.revision = res.revision
    return res
  }

  /** Branch on the session gateway: it copies up to a saved message, so find that message's row. */
  private async branchOnGateway(chat: ChatState, sid: string, count: number) {
    const history = await this.gw.request<{ messages: HistoryMessage[] }>('session.history', { session_id: sid }, 120_000)
    const rows = (history.messages ?? []).filter((m) => (m.role === 'user' || m.role === 'assistant') && (m.text ?? '').trim())
    const through = rows[Math.min(count, rows.length) - 1]?.row_id
    const res = await this.mutate(chat, sid, 'branch', typeof through === 'number' && through > 0 ? { through_message_id: through } : {})
    const id = String(res.branched_session_id ?? '')
    if (!id) throw new Error('Hermes did not say where the branch went')
    this.scheduleSessionsRefresh()
    this.navigate(`#/s/${encodeURIComponent(id)}`)
    this.flash(`Branched into ${res.title ? `"${String(res.title)}"` : 'a new chat'}. The original is unchanged.`)
  }

  private applyInfo(chat: ChatState, info: Record<string, unknown>) {
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    if (str(info.model)) chat.info.model = str(info.model)
    if (str(info.provider)) chat.info.provider = str(info.provider)
    if (str(info.reasoning_effort)) chat.info.reasoning = str(info.reasoning_effort)
    if (str(info.title) && !chat.title) chat.title = str(info.title)
    if (typeof info.yolo === 'boolean') chat.info.yolo = info.yolo
    if (str(info.approval_mode)) chat.info.approvalMode = str(info.approval_mode)
    if (info.usage) this.noteUsage(chat.storedId ?? (str(info.stored_session_id) || null), info.usage)
  }

  // ── edit / retry ───────────────────────────────────────────────────

  /** Text of the last user message being edited in the composer (null = not editing). */
  editing = $state<string | null>(null)

  /**
   * Replace the last user message (and everything after it) with `text` and
   * run it again. Uses Hermes' rewind: prompt.submit with confirm_truncate.
   */
  async rewindLast(text: string) {
    this.lastLocalSend = Date.now()
    const chat = this.chat
    if (!chat?.liveId) return
    const body = text.trim()
    if (!body) return
    const sid = chat.liveId
    const history = await this.gw.request<{ messages: HistoryMessage[] }>('session.history', { session_id: sid })
    const msgs = history.messages ?? []
    const userIdx = msgs.map((m, i) => (m.role === 'user' ? i : -1)).filter((i) => i >= 0)
    const last = userIdx.length ? msgs[userIdx[userIdx.length - 1]] : undefined
    if (!last || typeof last.row_id !== 'number') throw new Error('Could not find your last message to replace')
    const ordinal = userIdx.length - 1
    const cut = lastUserIndex(chat.transcript.items)
    if (cut >= 0) chat.transcript.items.splice(cut)
    addUserMessage(chat.transcript, body)
    this.lastChatEventAt = Date.now()
    this.editing = null
    try {
      if (this.gw.canonical) {
        // The session gateway rewinds as its own step, then takes the new text as a normal prompt.
        await this.mutate(chat, sid, 'rewind', { target_message_id: last.row_id })
        await this.gw.request('prompt.submit', { session_id: sid, text: body })
      } else {
        await this.gw.request('prompt.submit', {
          session_id: sid,
          text: body,
          truncate_before_row_id: last.row_id,
          confirm_truncate: true,
          ...(ordinal === 0 ? { confirm_empty_truncate: true } : {}),
        })
      }
    } catch (e) {
      chat.transcript.running = false
      chat.transcript.items.push({ kind: 'notice', id: `err-${Date.now()}`, text: (e as Error).message, level: 'error' })
      void this.join(true)
    }
  }

  // ── steering ───────────────────────────────────────────────────────

  /** Send a correction to the turn that is running right now. */
  async steer(text: string) {
    const chat = this.chat
    const body = text.trim()
    if (!chat?.liveId || !body) return
    const res = await this.gw.request<{ status: string; text?: string }>('session.steer', { session_id: chat.liveId, text: body, ...(await this.freshGenerationOf(chat)) })
    if (res.status === 'rejected') throw new Error("Hermes couldn't take that mid-turn. Send it again when it finishes.")
    addUserMessage(chat.transcript, body, undefined, true)
    this.lastChatEventAt = Date.now()
  }

  // ── model and reasoning ────────────────────────────────────────────

  async modelOptions(): Promise<{ current: string; groups: { provider: string; name: string; models: string[] }[] }> {
    const chat = this.chat
    const sid = chat ? await this.ensureLive(chat) : undefined
    const res = await this.gw.request<{ providers?: Record<string, unknown>[]; model?: string; provider?: string }>(
      'model.options',
      { session_id: sid },
      60_000,
    )
    const groups = (res.providers ?? [])
      .filter((p) => p.authenticated !== false && Array.isArray(p.models) && (p.models as unknown[]).length > 0)
      .map((p) => ({ provider: String(p.slug), name: String(p.name || p.slug), models: (p.models as unknown[]).map(String), current: p.is_current === true }))
      .sort((a, b) => Number(b.current) - Number(a.current))
    if (chat && res.model) chat.info.model = res.model
    if (chat && res.provider) chat.info.provider = res.provider
    return { current: res.model ?? '', groups }
  }

  async setModel(choice: ModelChoice) {
    const chat = this.chat
    if (!chat) return
    const sid = await this.ensureLive(chat)
    if (this.gw.canonical) {
      // The session gateway switches models as a chat edit, not a setting.
      await this.mutate(chat, sid, 'model', { model: choice.model, provider: choice.provider })
      chat.info.model = choice.model
      chat.info.provider = choice.provider
      this.flash(`Model: ${choice.model}`)
      return
    }
    const value = `${choice.model} --provider ${choice.provider} --session`
    let res = await this.gw.request<{ confirm_required?: boolean; confirm_message?: string; deferred?: boolean; warning?: string }>(
      'config.set',
      { session_id: sid, key: 'model', value },
      60_000,
    )
    if (res.confirm_required) {
      if (!confirm(res.confirm_message || `Switch to ${choice.model}?`)) return
      res = await this.gw.request('config.set', { session_id: sid, key: 'model', value, confirm_expensive_model: true }, 60_000)
    }
    chat.info.model = choice.model
    chat.info.provider = choice.provider
    this.flash(res.deferred ? `Switching to ${choice.model} after this turn` : `Model: ${choice.model}`)
    if (res.warning) this.flash(res.warning)
  }

  async setReasoning(level: string) {
    const chat = this.chat
    if (!chat) return
    const sid = await this.ensureLive(chat)
    await this.gw.request('config.set', { session_id: sid, key: 'reasoning', value: level })
    chat.info.reasoning = level
    this.flash(`Reasoning: ${level}`)
  }

  // ── rename / delete ────────────────────────────────────────────────

  async renameChat(storedId: string, title: string) {
    // An empty name clears the title; the list then shows the first message.
    const t = title.trim()
    await renameSession(storedId, t, this.profile)
    const row = this.sessions.find((s) => s.id === storedId)
    if (row) row.title = t
    if (this.chat?.storedId === storedId) this.chat.title = t
    this.scheduleSessionsRefresh()
  }

  async togglePin(storedId: string) {
    const row = this.sessions.find((s) => s.id === storedId)
    const next = !row?.pinned
    await pinSession(storedId, next, this.profile)
    if (row) row.pinned = next
    this.scheduleSessionsRefresh()
  }

  /** Archive (hide from the list) or restore a chat. Opening an archived chat still works. */
  async archiveChat(storedId: string, archived = true) {
    await setSessionArchived(storedId, archived, this.profile)
    if (archived) this.sessions = this.sessions.filter((s) => s.id !== storedId)
    if (archived && this.chat?.storedId === storedId) this.navigate('#/')
    this.flash(archived ? 'Archived. Find it under ⋮ → Archived chats.' : 'Restored to the chat list')
    this.scheduleSessionsRefresh()
  }

  /**
   * A new chat with this chat's messages up to and including `itemId`; the
   * original stays as it is. Hermes copies the first N messages that have text
   * (yours and its replies), so N is counted the same way here.
   */
  async branchFrom(itemId: string) {
    const chat = this.chat
    if (!chat?.liveId) throw new Error('Open the chat first')
    const items = chat.transcript.items
    const at = items.findIndex((i) => i.id === itemId)
    if (at < 0) throw new Error('That message is no longer here')
    const counted = (i: (typeof items)[number]) =>
      i.kind === 'user' || (i.kind === 'assistant' && !!i.text.trim()) || (i.kind === 'notice' && !!i.compacted)
    const count = items.slice(0, at + 1).filter(counted).length
    if (this.gw.canonical) {
      await this.branchOnGateway(chat, chat.liveId, count)
      return
    }
    const res = await this.gw.request<{ stored_session_id: string; title?: string; messages?: { role: string; text?: string }[] }>(
      'session.branch',
      { session_id: chat.liveId, count, idempotency_key: uuid() },
      60_000,
    )
    // Check the copy ends where it should (Hermes and the screen can count a hidden row differently).
    const target = items[at]
    const last = res.messages?.filter((m) => (m.text ?? '').trim()).pop()
    const want = target.kind === 'user' || target.kind === 'assistant' ? target.text.trim().slice(0, 60) : ''
    const ok = !want || !last || (last.text ?? '').includes(want.slice(0, 40))
    this.scheduleSessionsRefresh()
    this.navigate(`#/s/${encodeURIComponent(res.stored_session_id)}`)
    this.flash(ok ? `Branched into "${res.title || 'a new chat'}". The original is unchanged.` : 'Branched, but it may start a message earlier or later than the one you picked.')
  }

  async deleteChat(storedId: string) {
    await deleteSession(storedId, this.profile)
    this.sessions = this.sessions.filter((s) => s.id !== storedId)
    if (this.chat?.storedId === storedId) {
      this.chat = null
      this.navigate('#/')
    }
    this.scheduleSessionsRefresh()
  }

  /**
   * Send what is queued right away. Hermes cannot take one message back out of
   * its queue for a dashboard chat; Stop empties the whole queue, so: stop the
   * running turn, wait for it to end, then send the queued text as a new message
   * (no copy is left to run again later).
   */
  async sendQueuedNow() {
    const chat = this.chat
    if (!chat?.liveId || !chat.queued.length) return
    const text = chat.queued.join('\n\n')
    if (this.gw.canonical) {
      // The session gateway keeps the queue through a stop and runs it next: stopping is enough.
      await this.gw.request('session.interrupt', { session_id: chat.liveId, ...(await this.freshGenerationOf(chat)) })
      return
    }
    await this.gw.request('session.interrupt', { session_id: chat.liveId })
    chat.queued = []
    const until = Date.now() + 15_000
    let lastCheck = Date.now()
    while (chat.transcript.running && Date.now() < until && this.chat === chat) {
      await new Promise((r) => setTimeout(r, 300))
      if (Date.now() - lastCheck > 2500) {
        lastCheck = Date.now()
        void this.join(true)
      }
    }
    if (this.chat !== chat) return
    await this.send(text, [])
  }

  async interrupt() {
    const chat = this.chat
    const sid = chat?.liveId
    if (!chat || !sid) return
    const stop = async () =>
      this.gw.request('session.interrupt', { session_id: sid, ...(await this.freshGenerationOf(chat)), ...(this.gw.canonical ? { hold_queue: true } : {}) })
    try {
      try {
        await stop()
      } catch (e) {
        // Our turn number was behind (a turn started elsewhere): read it fresh and try once more.
        if (!this.gw.canonical || !(e instanceof RpcError) || e.code !== 4001) throw e
        await this.readCas(chat, sid)
        await stop()
      }
    } catch (e) {
      this.flash((e as Error).message)
    }
  }

  // ── misc ───────────────────────────────────────────────────────────

  setSetting<K extends keyof Settings>(key: K, value: Settings[K]) {
    this.settings[key] = value
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(this.settings))
    } catch {
      /* storage unavailable */
    }
  }

  private toastTimer: ReturnType<typeof setTimeout> | null = null
  flash(msg: string) {
    this.toast = msg
    if (this.toastTimer) clearTimeout(this.toastTimer)
    this.toastTimer = setTimeout(() => (this.toast = ''), 3500)
  }
}

export const app = new AppState()
// Handy for debugging from the browser console (and used by the tests).
;(globalThis as unknown as { __talariaApp: AppState }).__talariaApp = app
