export interface UsageDay {
  day: string
  input_tokens: number
  output_tokens: number
  reasoning_tokens?: number
  estimated_cost?: number
  actual_cost?: number
  sessions: number
  api_calls: number
}

export interface UsageReport {
  daily: UsageDay[]
  by_model: { model: string; input_tokens: number; output_tokens: number; estimated_cost?: number; sessions: number; api_calls: number }[]
  totals: {
    total_input: number
    total_output: number
    total_reasoning?: number
    total_estimated_cost?: number
    total_actual_cost?: number
    total_sessions: number
    total_api_calls: number
  }
  period_days: number
}

/** Token use per day, from what Hermes saved for each chat. */
export async function usageReport(days: number, profile: string | null): Promise<UsageReport> {
  const q = new URLSearchParams({ days: String(days) })
  if (profile) q.set('profile', profile)
  const res = await api(`/api/analytics/usage?${q}`)
  return jsonOrThrow<UsageReport>(res, 'Loading usage')
}

/** A job Hermes runs on a schedule (its built-in scheduler, not the system crontab). */
export interface CronJob {
  id: string
  name?: string | null
  prompt?: string | null
  script?: string | null
  no_agent?: boolean | null
  schedule_display?: string | null
  schedule?: { display?: string; expr?: string } | null
  enabled: boolean
  state?: string | null
  deliver?: string | null
  model?: string | null
  workdir?: string | null
  last_run_at?: string | null
  next_run_at?: string | null
  last_status?: string | null
  last_error?: string | null
  last_delivery_error?: string | null
  profile?: string | null
  profile_name?: string | null
}

/** One run of a job: an agent session (openable as a chat) or a script-only fire. */
export interface CronRun {
  id?: string | null
  title?: string | null
  started_at?: number | string | null
  ended_at?: number | string | null
  end_reason?: string | null
  status?: string | null
  error?: string | null
  is_active?: boolean
  message_count?: number | null
  profile?: string | null
}

function cronPath(id: string, action = '', profile?: string | null): string {
  const q = profile ? `?${new URLSearchParams({ profile })}` : ''
  return `/api/cron/jobs/${encodeURIComponent(id)}${action ? `/${action}` : ''}${q}`
}

/** Every scheduled job (all profiles). */
export async function listCronJobs(): Promise<CronJob[]> {
  const res = await api('/api/cron/jobs?profile=all')
  const body = await jsonOrThrow<CronJob[] | { jobs: CronJob[] }>(res, 'Loading scheduled jobs')
  return Array.isArray(body) ? body : (body.jobs ?? [])
}

export async function cronJobRuns(job: CronJob, limit = 10): Promise<CronRun[]> {
  const res = await api(cronPath(job.id, 'runs', job.profile) + `${job.profile ? '&' : '?'}limit=${limit}`)
  const body = await jsonOrThrow<{ runs?: CronRun[] }>(res, 'Loading runs')
  return body.runs ?? []
}

/** pause / resume / trigger (run now) / cancel (stop the current run). */
export async function cronAction(job: CronJob, action: 'pause' | 'resume' | 'trigger' | 'cancel'): Promise<unknown> {
  const res = await api(cronPath(job.id, action, job.profile), { method: 'POST' })
  const what = { pause: 'Pausing', resume: 'Resuming', trigger: 'Starting the job', cancel: 'Stopping the run' }[action]
  return jsonOrThrow<unknown>(res, what)
}

/**
 * HTTP side of the Hermes dashboard: base path, login, WebSocket tickets, files.
 *
 * Talaria is served by the dashboard itself (as a plugin page), so every call is
 * same-origin and the dashboard's session cookies ride along automatically.
 */

export class AuthRequiredError extends Error {
  constructor(message = 'Sign in required') {
    super(message)
    this.name = 'AuthRequiredError'
  }
}

const PLUGIN_MARKER = '/dashboard-plugins/'

/** Dashboard prefix when Hermes is reverse-proxied under a sub-path ('' normally). */
export function basePath(pathname: string = location.pathname): string {
  const i = pathname.indexOf(PLUGIN_MARKER)
  return i >= 0 ? pathname.slice(0, i) : ''
}

/** Loopback/--insecure dashboards authenticate with a token instead of cookies. */
let sessionToken: string | null = null

export async function api(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  if (sessionToken && !headers.has('X-Hermes-Session-Token')) {
    headers.set('X-Hermes-Session-Token', sessionToken)
  }
  return fetch(basePath() + path, { credentials: 'include', ...init, headers })
}

async function jsonOrThrow<T>(res: Response, what: string): Promise<T> {
  if (res.status === 401) throw new AuthRequiredError()
  if (!res.ok) {
    let detail = ''
    try {
      const body = await res.json()
      detail = typeof body?.detail === 'string' ? body.detail : ''
    } catch {
      /* not JSON */
    }
    throw new Error(detail || `${what} failed (${res.status})`)
  }
  return (await res.json()) as T
}

/** Extract the dashboard's injected session token from its index HTML (loopback mode only). */
export function parseSessionToken(html: string): string | null {
  const m = html.match(/__HERMES_SESSION_TOKEN__\s*=\s*["']([^"']+)["']/)
  return m ? m[1] : null
}

async function discoverLoopbackToken(): Promise<string | null> {
  try {
    const res = await fetch(basePath() + '/', { credentials: 'include' })
    if (!res.ok) return null
    return parseSessionToken(await res.text())
  } catch {
    return null
  }
}

export type AuthState = 'signed-in' | 'signed-out'

export async function checkAuth(): Promise<AuthState> {
  const res = await api('/api/auth/me')
  if (res.ok) return 'signed-in'
  if (res.status !== 401) throw new Error(`Hermes answered ${res.status}`)
  if (!sessionToken) {
    const token = await discoverLoopbackToken()
    if (token) {
      sessionToken = token
      const again = await api('/api/auth/me')
      if (again.ok) return 'signed-in'
      sessionToken = null
    }
  }
  return 'signed-out'
}

export interface AuthProvider {
  name: string
  display_name: string
  supports_password: boolean
}

export async function listProviders(): Promise<AuthProvider[]> {
  const res = await api('/api/auth/providers')
  const body = await jsonOrThrow<{ providers: AuthProvider[] }>(res, 'Loading sign-in options')
  return body.providers ?? []
}

export async function passwordLogin(provider: string, username: string, password: string): Promise<void> {
  const res = await api('/auth/password-login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ provider, username, password, next: '' }),
  })
  if (res.status === 401) throw new Error('Wrong username or password')
  if (res.status === 429) throw new Error('Too many attempts. Wait a moment and try again.')
  await jsonOrThrow<unknown>(res, 'Sign in')
}

export async function logout(): Promise<void> {
  await api('/auth/logout', { method: 'POST', redirect: 'manual' }).catch(() => undefined)
}

/** A fresh, single-use WebSocket URL for /api/ws. Mint immediately before connecting. */
export async function gatewayUrl(): Promise<string> {
  const scheme = location.protocol === 'https:' ? 'wss:' : 'ws:'
  const root = `${scheme}//${location.host}${basePath()}/api/ws`
  if (sessionToken) return `${root}?token=${encodeURIComponent(sessionToken)}`
  const res = await api('/api/auth/ws-ticket', { method: 'POST' })
  const body = await jsonOrThrow<{ ticket: string }>(res, 'Connecting')
  return `${root}?ticket=${encodeURIComponent(body.ticket)}`
}

/**
 * Files Hermes points to (MEDIA:/path) can be anywhere on its machine. Hermes
 * serves those through /api/fs/* (what its desktop app uses); the older
 * /api/files/* only covers its own managed folder, so it is the fallback.
 */
function fsQuery(path: string, profile?: string | null): URLSearchParams {
  const q = new URLSearchParams({ path })
  if (profile) q.set('profile', profile)
  return q
}

/** A download link for a file on the Hermes machine (ticketed, as Hermes's desktop app does). */
export async function downloadUrl(path: string, profile?: string | null): Promise<string> {
  try {
    const res = await api('/api/files/ticket', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ route: 'download', path, ...(profile ? { profile } : {}) }),
    })
    if (res.ok) {
      const { ticket } = (await res.json()) as { ticket?: string }
      if (ticket) {
        const q = fsQuery(path, profile)
        q.set('ticket', ticket)
        return `${basePath()}/api/fs/download?${q}`
      }
    }
  } catch {
    /* fall through */
  }
  // No ticket (older Hermes): the sign-in cookie or token on the plain /api/fs link.
  const q = fsQuery(path, profile)
  if (sessionToken) q.set('token', sessionToken)
  const head = await api(`/api/fs/download?${fsQuery(path, profile)}`, { method: 'HEAD' }).catch(() => null)
  if (head?.ok) return `${basePath()}/api/fs/download?${q}`
  // Say why instead of quietly trying the old route (which only covers Hermes's own folder).
  if (head?.status === 404) throw new Error(`Hermes can't find this file. It may have been moved, renamed or never saved: ${path}`)
  if (head?.status === 403) throw new Error(`Hermes won't share this file (it's in a protected location): ${path}`)
  if (head?.status === 413) throw new Error(`This file is too large for Hermes to send: ${path}`)
  if (head?.status === 401) throw new AuthRequiredError()
  const old = new URLSearchParams({ path })
  if (sessionToken) old.set('token', sessionToken)
  return `${basePath()}/api/files/download?${old}`
}

/** Start a download in this window (the Android app hands it to the system's downloader). */
export async function startDownload(path: string, name: string, profile?: string | null): Promise<void> {
  const url = await downloadUrl(path, profile)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

export interface FileRead {
  name: string
  size: number
  mime_type: string
  data_url: string
}

/** Old route: Hermes's managed folder only. */
export async function readFile(path: string): Promise<FileRead> {
  const res = await api(`/api/files/read?${new URLSearchParams({ path })}`)
  return jsonOrThrow<FileRead>(res, 'Opening file')
}

/** A text file's contents (Markdown, HTML, code, logs). */
export async function readText(path: string, profile?: string | null): Promise<string> {
  const res = await api(`/api/fs/read-text?${fsQuery(path, profile)}`)
  if (res.ok) return ((await res.json()) as { text: string }).text ?? ''
  if (res.status === 401) throw new AuthRequiredError()
  if (res.status === 404 && !path.includes('/.hermes/')) throw new Error(`Hermes can't find this file. It may have been moved, renamed or never saved: ${path}`)
  if (res.status === 403) throw new Error(`Hermes won't share this file (it's in a protected location): ${path}`)
  try {
    return decodeDataUrlText((await readFile(path)).data_url)
  } catch {
    let detail = ''
    try {
      detail = ((await res.json()) as { detail?: string }).detail ?? ''
    } catch {
      /* not JSON */
    }
    throw new Error(detail || `Opening file failed (${res.status})`)
  }
}

/** An image as a data: URL. */
export async function readImage(path: string, profile?: string | null): Promise<string> {
  const res = await api(`/api/fs/read-data-url?${fsQuery(path, profile)}`)
  if (res.ok) return ((await res.json()) as { dataUrl: string }).dataUrl
  const media = await api(`/api/media?${new URLSearchParams({ path })}`)
  if (media.ok) return ((await media.json()) as { data_url: string }).data_url
  return (await readFile(path)).data_url
}

export function decodeDataUrlText(dataUrl: string): string {
  const comma = dataUrl.indexOf(',')
  const b64 = dataUrl.slice(comma + 1)
  const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
  return new TextDecoder().decode(bytes)
}

// ── chat rename / delete (dashboard REST, same protocol the dashboard uses) ──

/** v4 UUID; `crypto.randomUUID` only exists on secure (HTTPS) pages. */
export function uuid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

interface MutationSnapshot {
  exists: boolean
  runtime_revision: number
  runtime_generation: number | null
}

async function mutationIdentity(id: string, profile: string | null) {
  const q = profile ? `?${new URLSearchParams({ profile })}` : ''
  const res = await api(`/api/sessions/${encodeURIComponent(id)}/mutation-snapshot${q}`)
  const snap = await jsonOrThrow<MutationSnapshot>(res, 'Reading chat')
  if (!snap.exists) throw new Error('That chat no longer exists')
  return { request_id: uuid(), expected_revision: snap.runtime_revision, expected_generation: snap.runtime_generation ?? 0 }
}

async function patchSession(id: string, fields: Record<string, unknown>, profile: string | null, what: string) {
  const identity = await mutationIdentity(id, profile)
  const res = await api(`/api/sessions/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...fields, ...identity, profile: profile || undefined }),
  })
  await jsonOrThrow<unknown>(res, what)
}

export async function renameSession(id: string, title: string, profile: string | null): Promise<void> {
  await patchSession(id, { title }, profile, 'Renaming chat')
}

/** Pinned chats are stored by Hermes, so they match the desktop app. */
export async function pinSession(id: string, pinned: boolean, profile: string | null): Promise<void> {
  await patchSession(id, { pinned }, profile, pinned ? 'Pinning chat' : 'Unpinning chat')
}

/** A chat whose messages match a search, with the matching passage (>>> <<< mark the match). */
export interface ChatSearchHit {
  id: string
  title: string
  snippet: string
  lastActive: number
}

/** Search every chat's messages (Hermes's full-text index), one hit per chat. */
export async function searchChats(q: string, profile: string | null, limit = 30): Promise<ChatSearchHit[]> {
  const params = new URLSearchParams({ q, limit: String(limit) })
  if (profile) params.set('profile', profile)
  const res = await api(`/api/sessions/search?${params}`)
  const body = await jsonOrThrow<{ results?: Record<string, unknown>[] }>(res, 'Searching')
  return (body.results ?? []).map((r) => ({
    id: String(r.id || r.session_id || ''),
    title: String(r.title || ''),
    snippet: String(r.snippet || ''),
    lastActive: Number(r.last_active || r.session_started || r.started_at || 0),
  })).filter((r) => r.id)
}

/** Hide a chat from the list without deleting it (Hermes's archived flag, shared with the desktop). */
export async function setSessionArchived(id: string, archived: boolean, profile: string | null): Promise<void> {
  await patchSession(id, { archived }, profile, archived ? 'Archiving chat' : 'Restoring chat')
}

/** Archived chats only, newest activity first. */
export async function listArchivedSessions(profile: string | null): Promise<StoredSessionRow[]> {
  const q = new URLSearchParams({ limit: '100', offset: '0', order: 'recent', archived: 'only', ...(profile ? { profile } : {}) })
  const res = await api(`/api/sessions?${q}`)
  const page = await jsonOrThrow<{ sessions: StoredSessionRow[] }>(res, 'Loading archived chats')
  return page.sessions ?? []
}

/** When Hermes compacts a conversation (config.yaml `compression`). */
export interface CompressionConfig {
  enabled: boolean
  /** Share of the context window, e.g. 0.5. */
  threshold: number
  /** Optional absolute cap in tokens. */
  thresholdTokens: number | null
}

export async function compressionConfig(profile: string | null): Promise<CompressionConfig | null> {
  const q = profile ? `?${new URLSearchParams({ profile })}` : ''
  const res = await api(`/api/config${q}`)
  if (!res.ok) return null
  const cfg = (await res.json()) as { compression?: Record<string, unknown> }
  const c = cfg.compression ?? {}
  const t = Number(c.threshold)
  const tt = Number(c.threshold_tokens)
  return { enabled: c.enabled !== false, threshold: t > 0 && t <= 1 ? t : 0.5, thresholdTokens: tt > 0 ? tt : null }
}

/** Hermes's read-state watermark (shared with the desktop app): read = no dot until new activity. */
export async function setSessionUnread(id: string, unread: boolean, profile: string | null): Promise<void> {
  await patchSession(id, { unread }, profile, unread ? 'Marking unread' : 'Marking read')
}

export interface StoredSessionRow {
  id: string
  title?: string | null
  preview?: string | null
  started_at?: number | null
  last_active?: number | null
  message_count?: number | null
  source?: string | null
  pinned?: boolean
  unread?: boolean
}

/** The dashboard's session list (includes pinned state), newest activity first. */
export async function listStoredSessions(profile: string | null, max = 500): Promise<StoredSessionRow[]> {
  const out: StoredSessionRow[] = []
  for (let offset = 0; offset < max; offset += 100) {
    const q = new URLSearchParams({ limit: '100', offset: String(offset), order: 'recent', ...(profile ? { profile } : {}) })
    const res = await api(`/api/sessions?${q}`)
    const page = await jsonOrThrow<{ sessions: StoredSessionRow[]; total?: number }>(res, 'Loading chats')
    out.push(...(page.sessions ?? []))
    if ((page.sessions ?? []).length < 100 || (page.total != null && out.length >= page.total)) break
  }
  return out
}

export async function deleteSession(id: string, profile: string | null): Promise<void> {
  const identity = await mutationIdentity(id, profile)
  const q = new URLSearchParams({
    request_id: identity.request_id,
    expected_revision: String(identity.expected_revision),
    expected_generation: String(identity.expected_generation),
    ...(profile ? { profile } : {}),
  })
  const res = await api(`/api/sessions/${encodeURIComponent(id)}?${q}`, { method: 'DELETE' })
  if (res.status === 409) throw new Error("Can't delete a chat that is still running. Stop it first.")
  await jsonOrThrow<unknown>(res, 'Deleting chat')
}
