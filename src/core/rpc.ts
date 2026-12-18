/**
 * JSON-RPC client for Hermes' tui_gateway over the dashboard WebSocket (/api/ws).
 *
 * Wire format (tui_gateway/ws.py): newline-delimited JSON-RPC 2.0 both ways.
 *  - client → server requests:   {jsonrpc, id, method, params}
 *  - server → client responses:  {jsonrpc, id, result | error}
 *  - server events:              {jsonrpc, method: "event", params: {type, session_id, payload}}
 *  - server → client requests:   {jsonrpc, id: "srq-…", method: "approval" | "clarify" | …, params}
 *    answered with {jsonrpc, id, result}. Pending ones are re-delivered by
 *    session.activate / session.resume as `open_requests`.
 */

export interface GatewayEvent {
  type: string
  session_id?: string
  payload?: Record<string, unknown>
  seq?: number
}

export interface ServerRequest {
  id: string
  method: string
  params: Record<string, unknown>
}

export class RpcError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message)
    this.name = 'RpcError'
  }
}

/** Hermes doesn't have this method (JSON-RPC -32601): a feature this Hermes build lacks. */
export function isUnknownMethod(e: unknown): boolean {
  return e instanceof RpcError && e.code === -32601
}

export type ConnectionState = 'idle' | 'connecting' | 'open' | 'reconnecting' | 'auth-required' | 'closed'

export interface SocketLike {
  readyState: number
  send(data: string): void
  close(code?: number, reason?: string): void
  onopen: ((ev: unknown) => void) | null
  onmessage: ((ev: { data: unknown }) => void) | null
  onclose: ((ev: { code: number }) => void) | null
  onerror: ((ev: unknown) => void) | null
}

export interface GatewayOptions {
  /** Returns a fresh URL (with a single-use ticket) for each attempt. */
  url: () => Promise<string>
  /** Throw this kind of error from `url` to stop retrying until the user signs in. */
  isAuthError?: (e: unknown) => boolean
  socketFactory?: (url: string) => SocketLike
  requestTimeoutMs?: number
  pingIntervalMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
}

interface Pending {
  resolve: (v: unknown) => void
  reject: (e: Error) => void
  timer: unknown
}

const OPEN = 1

export class Gateway {
  state: ConnectionState = 'idle'
  /**
   * Hermes's newer session gateway (`dashboard.sessions: gateway`, the default since late 2026)
   * speaks a stricter dialect: closed parameter sets, generation-stamped controls, approvals as
   * events. It says so in its first frame (`gateway.ready` with `session_authority: true`); verbs it
   * lacks may still be answered by a legacy fallback, so "unknown method" is not a reliable sign.
   */
  canonical = false
  /**
   * The Hermes profile the app's chats live in (null = the dashboard's own). On the session gateway a
   * session belongs to one profile's authority, so every per-session verb must name it, not just
   * session.create: without it the request lands on the launch profile, which never subscribed the
   * session and answers `permission_denied` (field=subscription).
   */
  profile: string | null = null
  /** This connection's `gateway.ready` has arrived (it decides `canonical`). */
  private readySeen = false
  private ws: SocketLike | null = null
  private nextId = 1
  private pending = new Map<string, Pending>()
  private attempt = 0
  private retryTimer: unknown = null
  private pingTimer: unknown = null
  private wanted = false
  private eventHandlers = new Set<(e: GatewayEvent) => void>()
  private requestHandlers = new Set<(r: ServerRequest) => void>()
  private stateHandlers = new Set<(s: ConnectionState) => void>()
  private openHandlers = new Set<() => void>()
  private readonly opts: Required<Omit<GatewayOptions, 'isAuthError'>> & Pick<GatewayOptions, 'isAuthError'>

  constructor(opts: GatewayOptions) {
    this.opts = {
      socketFactory: (url) => new WebSocket(url) as unknown as SocketLike,
      requestTimeoutMs: 30_000,
      pingIntervalMs: 15_000,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      ...opts,
    }
  }

  onEvent(fn: (e: GatewayEvent) => void) {
    this.eventHandlers.add(fn)
    return () => this.eventHandlers.delete(fn)
  }
  onServerRequest(fn: (r: ServerRequest) => void) {
    this.requestHandlers.add(fn)
    return () => this.requestHandlers.delete(fn)
  }
  onState(fn: (s: ConnectionState) => void) {
    this.stateHandlers.add(fn)
    return () => this.stateHandlers.delete(fn)
  }
  /** Fires after every successful (re)connect, once capabilities are declared. */
  onOpen(fn: () => void) {
    this.openHandlers.add(fn)
    return () => this.openHandlers.delete(fn)
  }

  private setState(s: ConnectionState) {
    if (this.state === s) return
    this.state = s
    for (const fn of this.stateHandlers) fn(s)
  }

  /** Start (or keep) a connection. Safe to call repeatedly, e.g. on app foreground. */
  start() {
    this.wanted = true
    if (this.ws && (this.state === 'open' || this.state === 'connecting')) return
    if (this.retryTimer) {
      this.opts.clearTimer(this.retryTimer)
      this.retryTimer = null
    }
    void this.connect()
  }

  stop() {
    this.wanted = false
    if (this.retryTimer) this.opts.clearTimer(this.retryTimer)
    this.retryTimer = null
    this.teardown('closed')
  }

  /** Drop the current socket and reconnect now (used when the socket seems dead). */
  reconnectNow() {
    this.teardown('reconnecting')
    this.attempt = 0
    if (this.wanted) void this.connect()
  }

  private async connect() {
    this.setState(this.attempt === 0 && this.state !== 'reconnecting' ? 'connecting' : 'reconnecting')
    let url: string
    try {
      url = await this.opts.url()
    } catch (e) {
      if (this.opts.isAuthError?.(e)) {
        this.setState('auth-required')
        return
      }
      this.scheduleRetry()
      return
    }
    if (!this.wanted) return
    this.readySeen = false
    const ws = this.opts.socketFactory(url)
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      void this.afterOpen()
    }
    ws.onmessage = (ev) => {
      if (this.ws !== ws) return
      this.receive(typeof ev.data === 'string' ? ev.data : String(ev.data))
    }
    ws.onclose = () => {
      if (this.ws !== ws) return
      this.ws = null
      this.failPending(new RpcError('Connection lost'))
      this.stopPing()
      if (this.wanted) {
        this.setState('reconnecting')
        this.scheduleRetry()
      } else this.setState('closed')
    }
    ws.onerror = () => {
      /* onclose follows */
    }
  }

  private async afterOpen() {
    try {
      await this.request('client.capabilities', { server_requests: true }, 10_000)
      if (!this.readySeen) this.canonical = false
    } catch (e) {
      // No ready frame: guess from the refusal (-32601 = a gateway without the legacy fallback).
      if (!this.readySeen) this.canonical = isUnknownMethod(e)
    }
    this.attempt = 0
    this.setState('open')
    this.startPing()
    for (const fn of this.openHandlers) fn()
  }

  private scheduleRetry() {
    if (!this.wanted || this.retryTimer) return
    const delay = Math.min(15_000, 1000 * 2 ** Math.min(this.attempt, 4))
    this.attempt += 1
    this.retryTimer = this.opts.setTimer(() => {
      this.retryTimer = null
      if (this.wanted) void this.connect()
    }, delay)
  }

  private teardown(next: ConnectionState) {
    this.stopPing()
    const ws = this.ws
    this.ws = null
    if (ws) {
      ws.onopen = ws.onmessage = ws.onclose = ws.onerror = null
      try {
        ws.close()
      } catch {
        /* already closed */
      }
    }
    this.failPending(new RpcError('Connection closed'))
    this.setState(next)
  }

  private startPing() {
    this.stopPing()
    const tick = () => {
      this.pingTimer = this.opts.setTimer(async () => {
        if (this.state !== 'open') return
        try {
          await this.request(this.canonical ? 'ping' : 'gateway.ping', {}, 10_000)
          tick()
        } catch (e) {
          // Hermes answered, just not with a pong: the link is alive.
          if (e instanceof RpcError && e.code !== undefined) tick()
          else if (this.state === 'open') this.reconnectNow()
        }
      }, this.opts.pingIntervalMs)
    }
    tick()
  }

  private stopPing() {
    if (this.pingTimer) this.opts.clearTimer(this.pingTimer)
    this.pingTimer = null
  }

  private failPending(err: Error) {
    for (const [id, p] of this.pending) {
      this.opts.clearTimer(p.timer)
      p.reject(err)
      this.pending.delete(id)
    }
  }

  private send(frame: unknown) {
    if (!this.ws || this.ws.readyState !== OPEN) throw new RpcError('Not connected')
    this.ws.send(JSON.stringify(frame) + '\n')
  }

  request<T = unknown>(method: string, params: Record<string, unknown> = {}, timeoutMs?: number): Promise<T> {
    const id = `t${this.nextId++}`
    if (this.canonical && this.profile && typeof params.session_id === 'string' && !('profile' in params)) {
      params = { ...params, profile: this.profile }
    }
    return new Promise<T>((resolve, reject) => {
      try {
        this.send({ jsonrpc: '2.0', id, method, params })
      } catch (e) {
        reject(e as Error)
        return
      }
      const timer = this.opts.setTimer(() => {
        this.pending.delete(id)
        reject(new RpcError(`${method} timed out`))
      }, timeoutMs ?? this.opts.requestTimeoutMs)
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer })
    })
  }

  /** Answer a server→client request (approval, clarify, sudo, secret…). */
  respond(id: string, result: Record<string, unknown>) {
    this.send({ jsonrpc: '2.0', id, result })
  }

  respondError(id: string, code: number, message: string) {
    this.send({ jsonrpc: '2.0', id, error: { code, message } })
  }

  /** Each WebSocket message carries one or more whole newline-terminated frames. */
  private receive(chunk: string) {
    for (const line of chunk.split('\n')) {
      const text = line.trim()
      if (!text) continue
      let frame: Record<string, unknown>
      try {
        frame = JSON.parse(text)
      } catch {
        continue
      }
      this.dispatch(frame)
    }
  }

  private dispatch(frame: Record<string, unknown>) {
    const id = frame.id as string | number | null | undefined
    const method = frame.method as string | undefined
    if (method === 'event') {
      const params = frame.params as GatewayEvent
      if (params?.type === 'gateway.ready') {
        this.readySeen = true
        this.canonical = (params.payload as Record<string, unknown> | undefined)?.session_authority === true
      }
      if (params && typeof params.type === 'string') for (const fn of this.eventHandlers) fn(params)
      return
    }
    if (typeof method === 'string' && typeof id === 'string') {
      const req: ServerRequest = { id, method, params: (frame.params as Record<string, unknown>) ?? {} }
      if (this.requestHandlers.size === 0) {
        try {
          this.respondError(id, -32601, 'no handler')
        } catch {
          /* closed */
        }
        return
      }
      for (const fn of this.requestHandlers) fn(req)
      return
    }
    if (id === undefined || id === null) return
    const p = this.pending.get(String(id))
    if (!p) return
    this.pending.delete(String(id))
    this.opts.clearTimer(p.timer)
    if (frame.error) {
      const err = frame.error as { message?: string; code?: number; data?: unknown }
      p.reject(new RpcError(err.message || 'Hermes request failed', err.code, err.data))
    } else p.resolve(frame.result)
  }
}
