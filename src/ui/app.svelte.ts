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
  deleteSession,
  type AuthProvider,
} from '../core/api'
import { Gateway, RpcError, type ConnectionState, type GatewayEvent, type ServerRequest } from '../core/rpc'
import {
  addUserMessage,
  applyEvent,
  emptyTranscript,
  fromHistory,
  reconcile,
  lastUserIndex,
  type HistoryMessage,
  type Transcript,
} from '../core/transcript'
import {
  promptFromPendingApproval,
  promptFromRequest,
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
  inflight?: { assistant?: string; streaming?: boolean } | null
  open_requests?: { id: string; method: string; params: Record<string, unknown> }[] | null
  pending_approval?: Record<string, unknown> | null
  queued?: { user?: string } | null
}

const SETTINGS_KEY = 'talaria.settings'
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
}

const DEFAULT_SETTINGS: Settings = { showThinking: true, showTools: true, busyMode: 'steer' }

function loadSettings(): Settings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    if (raw) return { ...DEFAULT_SETTINGS, ...JSON.parse(raw) }
  } catch {
    /* storage unavailable */
  }
  return { ...DEFAULT_SETTINGS }
}

function parseRoute(hash: string): { view: 'list' } | { view: 'chat'; storedId: string | null } {
  const m = hash.match(/^#\/s\/(.+)$/)
  if (m) return { view: 'chat', storedId: decodeURIComponent(m[1]) }
  if (hash === '#/new') return { view: 'chat', storedId: null }
  return { view: 'list' }
}

export class AppState {
  auth = $state<'checking' | 'signed-in' | 'signed-out' | 'error'>('checking')
  authError = $state('')
  providers = $state<AuthProvider[]>([])
  conn = $state<ConnectionState>('idle')
  sessions = $state<SessionRow[]>([])
  sessionsLoaded = $state(false)
  sessionsError = $state('')
  live = $state<Record<string, LiveSession>>({})
  route = $state<{ view: 'list' } | { view: 'chat'; storedId: string | null }>(parseRoute(location.hash))
  chat = $state<ChatState | null>(null)
  prompts = $state<Prompt[]>([])
  settings = $state(loadSettings())
  /** Hermes profile the chat list and new chats use; null = the dashboard's own profile. */
  profile = $state<string | null>(loadProfile())
  profiles = $state<ProfileInfo[]>([])
  toast = $state('')

  readonly gw: Gateway
  private activeTimer: ReturnType<typeof setInterval> | null = null
  private refreshSessionsTimer: ReturnType<typeof setTimeout> | null = null
  private lastRejoin = 0
  /** Last time a live event for the open chat arrived (or we sent something). */
  private lastChatEventAt = 0
  private watchdogTimer: ReturnType<typeof setInterval> | null = null
  private joinSeq = 0

  constructor() {
    this.gw = new Gateway({ url: gatewayUrl, isAuthError: (e) => e instanceof AuthRequiredError })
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
    })
    addEventListener('online', () => this.onForeground())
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
    if (!this.activeTimer) {
      this.activeTimer = setInterval(() => {
        if (document.visibilityState === 'visible' && this.conn === 'open') void this.refreshActive()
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
    if (!chat.transcript.running) return
    const now = Date.now()
    if (now - this.lastChatEventAt > 8_000 && now - this.lastRejoin > 8_000) void this.join(true)
  }

  // ── connection lifecycle ───────────────────────────────────────────

  private async onConnected() {
    await Promise.all([this.refreshProfiles(), this.refreshSessions(), this.refreshActive()])
    this.onRoute()
    if (this.chat && (this.chat.storedId || this.chat.liveId)) void this.join(true)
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
    if (this.chat && (this.chat.liveId || this.chat.storedId)) void this.join(true)
  }

  // ── routing ─────────────────────────────────────────────────────────

  private onRoute() {
    const route = parseRoute(location.hash)
    this.route = route
    if (route.view === 'chat') {
      const same = this.chat && (route.storedId === null ? this.chat.storedId === null : this.chat.storedId === route.storedId)
      if (!same) this.openChat(route.storedId)
    }
  }

  navigate(hash: string) {
    if (location.hash === hash) this.onRoute()
    else location.hash = hash
  }

  private openChat(storedId: string | null) {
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
        const res = await this.gw.request<{ sessions: Record<string, unknown>[] }>('session.list', this.scoped({ limit: 500 }))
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

  async refreshActive() {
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
      this.checkWaitingWithoutCard()
    } catch {
      /* transient */
    }
  }

  /** Live state for a stored session id, if it is running in this Hermes process. */
  liveFor(storedId: string | null | undefined): LiveSession | undefined {
    if (!storedId) return undefined
    return this.live[storedId] ?? Object.values(this.live).find((l) => l.id === storedId)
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
  async join(quiet: boolean) {
    const chat = this.chat
    if (!chat || this.conn !== 'open') return
    const seq = ++this.joinSeq
    this.lastRejoin = Date.now()
    if (!quiet) chat.loading = true
    try {
      if (!quiet || Object.keys(this.live).length === 0) await this.refreshActive()
      const live = this.liveFor(chat.storedId) ?? (chat.liveId ? Object.values(this.live).find((l) => l.id === chat.liveId) : undefined)
      let res: JoinResult
      if (live) {
        res = await this.gw.request<JoinResult>('session.activate', { session_id: live.id })
      } else if (chat.storedId) {
        res = await this.gw.request<JoinResult>('session.resume', this.scoped({ session_id: chat.storedId }))
      } else return
      if (seq !== this.joinSeq || this.chat !== chat) return
      this.applySnapshot(chat, res)
    } catch (e) {
      if (seq !== this.joinSeq || this.chat !== chat) return
      if (!quiet) chat.error = (e as Error).message || 'Could not open this chat'
    } finally {
      if (seq === this.joinSeq && this.chat === chat) chat.loading = false
    }
  }

  private applySnapshot(chat: ChatState, res: JoinResult) {
    chat.liveId = res.session_id
    if (res.stored_session_id && !chat.storedId) chat.storedId = res.stored_session_id
    if (res.info?.title) chat.title = res.info.title
    if (res.info) this.applyInfo(chat, res.info)
    chat.error = ''
    const t = chat.transcript
    const running = !!res.running
    // Keep the live streaming row while a turn is in flight; the server's
    // history only has finished messages.
    const streamingTail = t.items.filter((i) => i.kind === 'assistant' && i.streaming)
    let fresh = fromHistory(res.messages ?? [])
    const inflightText = res.inflight?.assistant ?? ''
    if (running && inflightText && streamingTail.length === 0) {
      fresh = [...fresh, { kind: 'assistant', id: `inflight-${res.session_id}`, text: inflightText, reasoning: '', streaming: true }]
    }
    // If live updates were missed, the server's in-flight text is ahead of ours.
    const tail = streamingTail[streamingTail.length - 1]
    if (running && tail && tail.kind === 'assistant' && inflightText.length > tail.text.length) tail.text = inflightText
    const settledCount = t.items.length - (running ? streamingTail.length : 0)
    t.items = running && streamingTail.length
      ? [...reconcile(t.items.slice(0, settledCount), fresh), ...streamingTail]
      : reconcile(t.items, fresh)
    t.running = running
    if (!running) t.status = ''

    // A message Hermes is holding to run after this turn.
    const queuedText = res.queued?.user ?? ''
    if (queuedText && !chat.queued.includes(queuedText)) chat.queued = [queuedText]
    if (!queuedText && !running) chat.queued = []

    // The snapshot is authoritative: asks answered elsewhere while we were away disappear.
    let prompts = res.open_requests
      ? this.prompts.filter((p) => p.sessionId !== res.session_id)
      : this.prompts.filter((p) => !(p.sessionId === res.session_id && p.kind === 'approval' && p.legacy))
    const open = res.open_requests ?? []
    for (const r of open) {
      const prompt = promptFromRequest({ id: r.id, method: r.method, params: { session_id: res.session_id, ...r.params } })
      if (prompt) prompts = upsertPrompt(prompts, prompt)
    }
    if (!open.some((r) => r.method === 'approval') && res.pending_approval) {
      prompts = upsertPrompt(prompts, promptFromPendingApproval(res.session_id, res.pending_approval))
    }
    this.prompts = prompts
  }

  private async refreshHistory(chat: ChatState) {
    if (!chat.liveId) return
    try {
      const res = await this.gw.request<{ messages: HistoryMessage[] }>('session.history', { session_id: chat.liveId })
      if (this.chat !== chat || chat.transcript.running) return
      chat.transcript.items = reconcile(chat.transcript.items, fromHistory(res.messages ?? []))
    } catch {
      /* keep the live view */
    }
  }

  // ── events ─────────────────────────────────────────────────────────

  private onEvent(ev: GatewayEvent) {
    const p = (ev.payload ?? {}) as Record<string, unknown>
    switch (ev.type) {
      case 'request.cancel':
        this.prompts = this.prompts.filter((x) => x.id !== p.id)
        return
      case 'approval.cancelled':
        this.prompts = this.prompts.filter((x) => !(x.kind === 'approval' && x.sessionId === ev.session_id))
        return
      case 'sessions.changed':
        this.scheduleSessionsRefresh()
        return
      case 'session.info': {
        if (this.chat && ev.session_id === this.chat.liveId) this.applyInfo(this.chat, p)
        return
      }
      case 'session.title': {
        const title = typeof p.title === 'string' ? p.title : ''
        if (title && this.chat && ev.session_id === this.chat.liveId) this.chat.title = title
        this.scheduleSessionsRefresh()
        return
      }
    }
    const chat = this.chat
    if (chat && ev.session_id && ev.session_id === chat.liveId) {
      this.lastChatEventAt = Date.now()
      if (ev.type === 'session.replay_gap' || ev.type === 'session.reclaimed') {
        // Hermes says some live updates were dropped: take a fresh snapshot.
        void this.join(true)
        return
      }
      // A queued message starts running: move it from the queue into the chat.
      if (ev.type === 'message.start' && chat.queued.length && !chat.transcript.running) {
        addUserMessage(chat.transcript, chat.queued.shift()!)
      }
      const { needsSnapshot } = applyEvent(chat.transcript, ev)
      if (needsSnapshot) {
        this.prompts = this.prompts.filter((x) => x.sessionId !== chat.liveId || x.kind !== 'approval' || !x.legacy)
        void this.refreshHistory(chat)
        this.scheduleSessionsRefresh()
      }
    } else if (ev.type === 'message.start' || ev.type === 'message.complete') {
      this.scheduleSessionsRefresh()
    }
  }

  private onServerRequest(req: ServerRequest) {
    const prompt = promptFromRequest(req)
    if (!prompt) return // not ours to answer (desktop-window bridges); another client will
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
      if (prompt.kind === 'approval' && prompt.legacy) {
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

  async send(text: string, files: OutgoingFile[]) {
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
      } else if (f.kind === 'pdf') {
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
    // While Hermes is busy, a normal send is queued to run after the current turn.
    if (chat.transcript.running) {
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
      await this.gw.request('prompt.submit', { session_id: sid, text: submitted || ' ' })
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

  private applyInfo(chat: ChatState, info: Record<string, unknown>) {
    const str = (v: unknown) => (typeof v === 'string' ? v : '')
    if (str(info.model)) chat.info.model = str(info.model)
    if (str(info.provider)) chat.info.provider = str(info.provider)
    if (str(info.reasoning_effort)) chat.info.reasoning = str(info.reasoning_effort)
    if (str(info.title) && !chat.title) chat.title = str(info.title)
    if (typeof info.yolo === 'boolean') chat.info.yolo = info.yolo
    if (str(info.approval_mode)) chat.info.approvalMode = str(info.approval_mode)
  }

  // ── edit / retry ───────────────────────────────────────────────────

  /** Text of the last user message being edited in the composer (null = not editing). */
  editing = $state<string | null>(null)

  /**
   * Replace the last user message (and everything after it) with `text` and
   * run it again. Uses Hermes' rewind: prompt.submit with confirm_truncate.
   */
  async rewindLast(text: string) {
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
      await this.gw.request('prompt.submit', {
        session_id: sid,
        text: body,
        truncate_before_row_id: last.row_id,
        confirm_truncate: true,
        ...(ordinal === 0 ? { confirm_empty_truncate: true } : {}),
      })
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
    const res = await this.gw.request<{ status: string; text?: string }>('session.steer', { session_id: chat.liveId, text: body })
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

  async deleteChat(storedId: string) {
    await deleteSession(storedId, this.profile)
    this.sessions = this.sessions.filter((s) => s.id !== storedId)
    if (this.chat?.storedId === storedId) {
      this.chat = null
      this.navigate('#/')
    }
    this.scheduleSessionsRefresh()
  }

  async interrupt() {
    const sid = this.chat?.liveId
    if (!sid) return
    try {
      await this.gw.request('session.interrupt', { session_id: sid })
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
