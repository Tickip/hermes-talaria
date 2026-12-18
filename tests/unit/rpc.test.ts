import { describe, expect, it } from 'vitest'
import { Gateway, type SocketLike } from '../../src/core/rpc'

class FakeSocket implements SocketLike {
  readyState = 0
  sent: Record<string, unknown>[] = []
  onopen: ((ev: unknown) => void) | null = null
  onmessage: ((ev: { data: unknown }) => void) | null = null
  onclose: ((ev: { code: number }) => void) | null = null
  onerror: ((ev: unknown) => void) | null = null
  send(d: string) { this.sent.push(JSON.parse(d)) }
  close() { this.readyState = 3; this.onclose?.({ code: 1000 }) }
  open() { this.readyState = 1; this.onopen?.({}) }
  push(frame: unknown) { this.onmessage?.({ data: JSON.stringify(frame) + '\n' }) }
  /** Answer every outstanding request with an empty result. */
  ackAll() { for (const f of this.sent) if (f.id && f.method) this.push({ jsonrpc: '2.0', id: f.id, result: {} }) }
}

const flush = () => new Promise((r) => setTimeout(r, 0))

function setup() {
  const sockets: FakeSocket[] = []
  const timers: (() => void)[] = []
  const gw = new Gateway({
    url: async () => 'ws://x/api/ws?ticket=t',
    socketFactory: () => { const s = new FakeSocket(); sockets.push(s); return s },
    setTimer: (fn) => { timers.push(fn); return timers.length },
    clearTimer: () => undefined,
  })
  return { gw, sockets, timers }
}

describe('Gateway', () => {
  it('declares server-request support, then reports open', async () => {
    const { gw, sockets } = setup()
    let opened = 0
    gw.onOpen(() => opened++)
    gw.start()
    await flush()
    sockets[0].open()
    expect(sockets[0].sent[0]).toMatchObject({ method: 'client.capabilities', params: { server_requests: true } })
    sockets[0].ackAll()
    await flush()
    expect(gw.state).toBe('open')
    expect(opened).toBe(1)
  })

  it('routes events, server requests and responses', async () => {
    const { gw, sockets } = setup()
    const events: string[] = []
    const asks: string[] = []
    gw.onEvent((e) => events.push(e.type))
    gw.onServerRequest((r) => asks.push(r.method))
    gw.start(); await flush(); sockets[0].open(); sockets[0].ackAll(); await flush()
    const p = gw.request<{ ok: boolean }>('session.list')
    const req = sockets[0].sent.at(-1)!
    sockets[0].push({ jsonrpc: '2.0', method: 'event', params: { type: 'message.delta', session_id: 's', payload: { text: 'x' } } })
    sockets[0].push({ jsonrpc: '2.0', id: 'srq-1', method: 'approval', params: { session_id: 's' } })
    sockets[0].push({ jsonrpc: '2.0', id: req.id, result: { ok: true } })
    expect(await p).toEqual({ ok: true })
    expect(events).toEqual(['message.delta'])
    expect(asks).toEqual(['approval'])
    gw.respond('srq-1', { choice: 'once' })
    expect(sockets[0].sent.at(-1)).toEqual({ jsonrpc: '2.0', id: 'srq-1', result: { choice: 'once' } })
  })

  it('reconnects after a drop and fires onOpen again', async () => {
    const { gw, sockets, timers } = setup()
    let opened = 0
    gw.onOpen(() => opened++)
    gw.start(); await flush(); sockets[0].open(); sockets[0].ackAll(); await flush()
    sockets[0].close()
    expect(gw.state).toBe('reconnecting')
    timers.at(-1)!()
    await flush()
    sockets[1].open(); sockets[1].ackAll(); await flush()
    expect(gw.state).toBe('open')
    expect(opened).toBe(2)
  })

  it("detects Hermes's session gateway from its ready frame, even when the legacy fallback answers the handshake", async () => {
    const { gw, sockets, timers } = setup()
    gw.start(); await flush(); sockets[0].open()
    sockets[0].push({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: { session_authority: true } } })
    sockets[0].ackAll() // client.capabilities succeeds (legacy fallback), as on real Hermes
    await flush()
    expect(gw.state).toBe('open')
    expect(gw.canonical).toBe(true)
    timers.at(-1)!() // ping timer
    await flush()
    expect(sockets[0].sent.at(-1)).toMatchObject({ method: 'ping', params: {} })
  })

  it('an older Hermes (ready frame without session_authority) stays on the legacy dialect', async () => {
    const { gw, sockets } = setup()
    gw.start(); await flush(); sockets[0].open()
    sockets[0].push({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: { change_events: true } } })
    sockets[0].ackAll()
    await flush()
    expect(gw.canonical).toBe(false)
  })

  it('with no ready frame, a -32601 handshake still means the gateway', async () => {
    const { gw, sockets } = setup()
    gw.start(); await flush(); sockets[0].open()
    const caps = sockets[0].sent[0]
    sockets[0].push({ jsonrpc: '2.0', id: caps.id, error: { code: -32601, message: 'unknown method: client.capabilities' } })
    await flush()
    expect(gw.canonical).toBe(true)
  })

  it('on the session gateway, per-session verbs name the chat\'s profile', async () => {
    const { gw, sockets } = setup()
    gw.profile = 'hostops'
    gw.start(); await flush(); sockets[0].open()
    sockets[0].push({ jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', payload: { session_authority: true } } })
    sockets[0].ackAll(); await flush()
    void gw.request('prompt.submit', { session_id: 's1', text: 'hi' })
    expect(sockets[0].sent.at(-1)).toMatchObject({ method: 'prompt.submit', params: { session_id: 's1', text: 'hi', profile: 'hostops' } })
    void gw.request('session.mutate', { session_id: 's1', profile: 'voice' })
    expect(sockets[0].sent.at(-1)!.params).toMatchObject({ profile: 'voice' }) // an explicit profile wins
    void gw.request('session.list', { limit: 5 })
    expect(sockets[0].sent.at(-1)!.params).not.toHaveProperty('profile') // only verbs about one chat
  })

  it('the legacy dialect and the dashboard profile send no profile', async () => {
    const { gw, sockets } = setup()
    gw.profile = 'hostops'
    gw.start(); await flush(); sockets[0].open(); sockets[0].ackAll(); await flush()
    expect(gw.canonical).toBe(false)
    void gw.request('prompt.submit', { session_id: 's1', text: 'hi' })
    expect(sockets[0].sent.at(-1)!.params).not.toHaveProperty('profile')
    gw.profile = null
    gw.canonical = true
    void gw.request('prompt.submit', { session_id: 's1', text: 'hi' })
    expect(sockets[0].sent.at(-1)!.params).not.toHaveProperty('profile')
  })

  it('a ping Hermes refuses does not drop a working connection', async () => {
    const { gw, sockets, timers } = setup()
    gw.start(); await flush(); sockets[0].open(); sockets[0].ackAll(); await flush()
    expect(gw.canonical).toBe(false)
    timers.at(-1)!()
    await flush()
    const ping = sockets[0].sent.at(-1)!
    expect(ping.method).toBe('gateway.ping')
    sockets[0].push({ jsonrpc: '2.0', id: ping.id, error: { code: -32601, message: 'unknown method' } })
    await flush()
    expect(gw.state).toBe('open')
    expect(sockets).toHaveLength(1)
  })
})
