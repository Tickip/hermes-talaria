#!/usr/bin/env node
/**
 * Mock Hermes dashboard + tui_gateway for development and end-to-end tests.
 *
 * Speaks the same wire protocol Talaria uses against real Hermes:
 *   POST /auth/password-login, GET /api/auth/me, POST /api/auth/ws-ticket,
 *   GET /api/files/read|download, GET /api/media, WS /api/ws (newline JSON-RPC).
 * Serves the built app at /dashboard-plugins/talaria/app/ like the real plugin route.
 *
 * Login: hermes / hermes
 *
 * Messages that trigger scripted agent behaviour:
 *   "approve …"  → asks for approval of a shell command
 *   "clarify …"  → asks a multiple-choice question
 *   "sudo …"     → asks for a sudo password
 *   "file …"     → replies with MEDIA: files (markdown, html, image)
 *   "long …"     → streams a long markdown reply with code
 *   anything else → short echo with a code block
 *
 * Test hooks (POST): /__mock/reset, /__mock/drop, /__mock/ask, /__mock/stream, /__mock/seed
 */
import http from 'node:http'
import { readFileSync, existsSync, statSync } from 'node:fs'
import { extname, join, normalize, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { randomBytes } from 'node:crypto'
import { WebSocketServer } from 'ws'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const PORT = Number(process.env.PORT || argValue('--port') || 9119)
const APP_DIR = [join(root, 'release/talaria/dashboard/app'), join(root, 'dist/app')].find((d) => existsSync(join(d, 'index.html')))

function argValue(name) {
  const i = process.argv.indexOf(name)
  return i >= 0 ? process.argv[i + 1] : undefined
}

const TYPES = { '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png' }

const PNG_1PX = 'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAIAAAAlC+aJAAAAQUlEQVR4nO3PQQ0AIBDAsANPCMG/qJPAZ+oUZM+0j/V0wMwAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD8bgFOBQJBIhCK5wAAAABJRU5ErkJggg=='
const FILES = {
  '/home/hermes/out/report.md': { mime: 'text/markdown', data: Buffer.from('# Weekly report\n\n- Uptime: **99.9%**\n- Jobs run: 42\n\n```python\nprint("hello from the report")\n```\n') },
  '/home/hermes/out/page.html': { mime: 'text/html', data: Buffer.from('<!doctype html><html><body style="font-family:sans-serif"><h1>Generated page</h1><p id="p">Static content.</p><script>document.getElementById("p").textContent="Scripts ran."</script></body></html>') },
  '/home/hermes/out/chart.png': { mime: 'image/png', data: Buffer.from(PNG_1PX, 'base64') },
}

// ── state ───────────────────────────────────────────────────────────────
let state
function reset() {
  for (const x of state?.procs?.values() ?? []) clearInterval(x.timer)
  state = {
    procs: new Map(), // background processes: id → process
    cron: seedCron(), // scheduled jobs: id → job
    authed: new Set(),
    tickets: new Set(),
    sessions: new Map(), // storedId → session
    live: new Map(), // liveId → session
    sockets: new Set(),
    answers: [],
    attachments: [],
    seq: 0,
    fullReads: 0,
    failHistory: 0,
    readCostMs: 0,
    approvalModes: {},
  }
  const s = newSession('Welcome to the mock', [
    { role: 'user', text: 'Hi Hermes' },
    { role: 'assistant', text: 'Hello! This is the **mock** Hermes. Try sending `approve`, `clarify`, `sudo`, `file` or `long`.' },
  ])
  s.startedAt = now() - 3600
}
const now = () => Date.now() / 1000
const rid = (p) => `${p}${randomBytes(5).toString('hex')}`

const PROFILES = [
  { name: 'default', display_name: 'default', model: 'mock-model', is_default: true },
  { name: 'hostops', display_name: 'hostops', model: 'Qwen3.8-Flash' },
  { name: 'storyteller', display_name: 'storyteller', model: 'mock-large' },
]
const LAUNCH_PROFILE = 'default'
const profileOf = (p) => (p && p.profile) || LAUNCH_PROFILE

function newSession(title, messages = [], profile = LAUNCH_PROFILE) {
  const storedId = rid('20261106_')
  const s = { storedId, profile, rev: 0, model: 'mock-model', provider: 'local', reasoning: 'medium', steers: [], queue: [], pinned: false, yolo: false, liveId: null, title, messages: [], running: false, status: 'idle', open: new Map(), sockets: new Set(), startedAt: now(), lastActive: now(), inflight: '', pendingImages: [] }
  for (const m of messages) addMessage(s, m)
  state.sessions.set(storedId, s)
  return s
}

function addMessage(s, m) {
  state.seq += 1
  s.messages.push({ row_id: state.seq, timestamp: now(), ...m })
  s.lastActive = now()
}

function goLive(s) {
  if (!s.liveId) {
    s.liveId = rid('sid-')
    state.live.set(s.liveId, s)
  }
  return s
}

// ── scheduled jobs (Hermes cron) ────────────────────────────────────────
function seedCron() {
  const iso = (msAgo) => new Date(Date.now() - msAgo).toISOString()
  const jobs = [
    { id: 'job_digest', name: 'Morning news digest', prompt: 'Summarise overnight headlines on local AI and email me the top 5.', schedule_display: 'Every day at 07:30', enabled: true, state: 'scheduled', deliver: 'local', model: 'qwen3-32b', last_run_at: iso(3 * 3600e3), next_run_at: iso(-20 * 3600e3), last_status: 'ok', last_error: null, profile: 'default', runs: [] },
    { id: 'job_backup', name: 'Check backups', prompt: null, script: 'restic -r /mnt/backup snapshots --latest 1', no_agent: true, schedule_display: 'Every 6 hours', enabled: true, state: 'scheduled', deliver: 'local', last_run_at: iso(5 * 3600e3), next_run_at: iso(-3600e3), last_status: 'error', last_error: 'repository is locked by PID 4411', profile: 'default', runs: [] },
    { id: 'job_weekly', name: 'Weekly repo report', prompt: 'Go through my GitHub repos and write a short report of what changed this week.', schedule_display: 'Mondays at 09:00', enabled: false, state: 'paused', deliver: 'local', model: 'qwen3-32b', last_run_at: iso(8 * 86400e3), next_run_at: null, last_status: 'ok', last_error: null, profile: 'default', runs: [] },
  ]
  for (const j of jobs) {
    if (!j.last_run_at) continue
    const t = Date.parse(j.last_run_at) / 1000
    j.runs.push({ id: `cron_${j.id}_${Math.round(t)}`, title: `${j.name} run`, started_at: t, ended_at: t + 95, last_active: t + 95, message_count: 4, end_reason: j.last_status === 'error' ? 'error' : 'completed', is_active: false, source: 'cron' })
    j.runs.push({ id: `cron_${j.id}_${Math.round(t - 86400)}`, title: `${j.name} run`, started_at: t - 86400, ended_at: t - 86400 + 80, last_active: t - 86400 + 80, message_count: 4, end_reason: 'completed', is_active: false, source: 'cron' })
  }
  return new Map(jobs.map((j) => [j.id, j]))
}
const cronTimers = new Map()
const publicJob = (j) => { const { runs, ...rest } = j; return rest }

// ── background processes ────────────────────────────────────────────────
function procRow(x) {
  const up = Math.round(((x.exitedAt ?? Date.now()) - x.started) / 1000)
  return {
    session_id: x.id, command: x.command, cwd: x.cwd, pid: x.pid, status: x.status, uptime_seconds: up,
    started_at: new Date(x.started).toISOString(), started_epoch: x.started / 1000, output_preview: x.output.slice(-200),
    output_tail: x.output.slice(-4000), exit_code: x.exitCode ?? null, exited_at: x.exitedAt ? x.exitedAt / 1000 : null,
    completion_reason: x.reason ?? null, notify_on_complete: true,
  }
}
function finishProc(x, code, reason) {
  clearInterval(x.timer)
  x.status = 'exited'
  x.exitCode = code
  x.reason = reason
  x.exitedAt = Date.now()
  x.output += reason === 'killed' ? '\n[terminated]\n' : `\n[exited ${code}]\n`
}
function startProc(s, command, seconds) {
  const x = { id: rid('proc_'), sessionKey: s.storedId, command, cwd: '/home/hermes/project', pid: 4000 + state.procs.size, status: 'running', started: Date.now(), output: `$ ${command}\n`, timer: null }
  let n = 0
  x.timer = setInterval(() => {
    n++
    x.output += `[${new Date().toISOString().slice(11, 19)}] tick ${n}: compiled ${n * 3} modules\n`
    if (seconds && n >= seconds) finishProc(x, 0, 'completed')
  }, 1000)
  state.procs.set(x.id, x)
  return x
}

// ── wire helpers ────────────────────────────────────────────────────────
function send(ws, frame) {
  if (ws.readyState === 1) ws.send(JSON.stringify(frame) + '\n')
}
function emit(s, type, payload) {
  if (s.muted) return // test hook: simulate live updates that never reach the client
  const params = { type, session_id: s.liveId, ...(payload ? { payload } : {}) }
  for (const ws of s.sockets) send(ws, { jsonrpc: '2.0', method: 'event', params })
}
function broadcast(type, payload = {}) {
  for (const ws of state.sockets) send(ws, { jsonrpc: '2.0', method: 'event', params: { type, session_id: '', payload } })
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/** Server→client request fanned out to every attached client; first answer wins. */
function ask(s, method, params) {
  goLive(s)
  const id = rid('srq-')
  return new Promise((resolve) => {
    const req = { id, method, params: { session_id: s.liveId, ...params }, resolve }
    s.open.set(id, req)
    s.status = 'waiting'
    for (const ws of s.sockets) if (ws.serverRequests) send(ws, { jsonrpc: '2.0', id, method, params: req.params })
  })
}

function settle(s, id, result) {
  const req = s.open.get(id)
  if (!req) return false
  s.open.delete(id)
  s.status = s.running ? 'working' : 'idle'
  // Like Hermes: an answer is NOT announced to the other devices (only timeouts/interrupts are).
  state.answers.push({ method: req.method, result })
  req.resolve(result)
  return true
}

/** What session.usage reports (and message.complete / session info carry). */
function usageFor(s) {
  const n = s.messages.length
  const used = 9000 + n * 300
  return {
    model: s.model, input: 12000 + n * 900, output: 800 + n * 160, reasoning: n * 40, prompt: 12000 + n * 900,
    completion: 800 + n * 160, total: 12800 + n * 1060, calls: Math.max(1, Math.ceil(n / 2)),
    context_used: used, context_max: 32768, context_percent: Math.min(100, Math.round((used / 32768) * 100)),
    context_source: 'provider_usage', context_estimated: false, avg_latency_s: 2.4, avg_tps: 38.5,
  }
}

function snapshot(s, omit = false) {
  if (!omit) state.fullReads += 1
  return {
    session_id: s.liveId,
    stored_session_id: s.storedId,
    session_key: s.storedId,
    message_count: s.messages.length,
    messages: omit ? [] : s.messages,
    messages_omitted: omit,
    running: s.running,
    status: s.status,
    info: { title: s.title, model: s.model, provider: s.provider, reasoning_effort: s.reasoning, yolo: s.yolo, approval_mode: state.approvalModes[s.profile] || 'manual', usage: usageFor(s) },
    queued: s.queue.length ? { user: s.queue[0] } : null,
    inflight: s.running ? { assistant: s.inflight, user: s.inflightUser || '', streaming: true } : null,
    open_requests: [...s.open.values()].map((r) => ({ id: r.id, method: r.method, params: r.params })),
  }
}

// ── scripted agent ──────────────────────────────────────────────────────
async function stream(s, text, { chunk = 6, interval = 25 } = {}) {
  for (let i = 0; i < text.length; i += chunk) {
    if (s.interrupted) return // Stop: the turn ends where it is
    const piece = text.slice(i, i + chunk)
    s.inflight += piece
    emit(s, 'message.delta', { text: piece })
    await sleep(interval)
  }
}

async function runTurn(s, rawText, { streamOpts } = {}) {
  let text = rawText
  s.inflightUser = rawText
  s.running = true
  s.status = 'working'
  s.inflight = ''
  emit(s, 'message.start', {})
  broadcast('sessions.changed', {})
  const lower = text.toLowerCase()
  let reply
  emit(s, 'reasoning.delta', { text: 'Considering the request. ' })
  await sleep(40)
  emit(s, 'reasoning.delta', { text: 'Choosing an approach.' })

  if (lower.startsWith('approve')) {
    await stream(s, 'I need to run a command for this. ')
    emit(s, 'tool.start', { tool_id: 'tc1', name: 'terminal', context: 'rm -rf ./build && make', args: { command: 'rm -rf ./build && make' } })
    const res = await ask(s, 'approval', { command: 'rm -rf ./build && make', description: 'Recursive delete in the project folder', choices: ['once', 'session', 'always', 'deny'] })
    if (res.choice === 'deny') {
      emit(s, 'tool.complete', { tool_id: 'tc1', name: 'terminal', summary: 'denied', duration_s: 0.01, error: 'denied' })
      reply = 'Okay — I did **not** run it.'
    } else {
      emit(s, 'tool.complete', { tool_id: 'tc1', name: 'terminal', summary: 'build ok', result_text: 'make: Nothing to be done.', duration_s: 1.4 })
      addMessage(s, { role: 'assistant', text: 'I need to run a command for this. ' })
      addMessage(s, { role: 'tool', name: 'terminal', context: 'rm -rf ./build && make', tool_call_id: 'tc1' })
      reply = `Approved (${res.choice}). The build finished.`
    }
  } else if (lower.startsWith('clarify')) {
    const res = await ask(s, 'clarify', { questions: [{ qid: 'q1', question: 'Which environment should I deploy to?', choices: ['staging', 'production'] }] })
    reply = `Deploying to **${res.answers?.q1 ?? '?'}**.`
  } else if (lower.startsWith('sudo')) {
    const res = await ask(s, 'sudo', { command: 'apt-get install -y htop' })
    reply = `Thanks — received a password of ${String(res.value || '').length} characters.`
  } else if (lower.startsWith('missing')) {
    reply = 'Here it is:\n\nMEDIA:/home/hermes/code/docs/gone.html'
  } else if (lower.startsWith('file')) {
    reply = 'Here are your files:\n\nMEDIA:/home/hermes/out/report.md\nMEDIA:/home/hermes/out/page.html\nMEDIA:/home/hermes/out/chart.png'
  } else if (lower.startsWith('long')) {
    reply = longReply(40)
  } else {
    const images = s.pendingImages.length ? ` I received ${s.pendingImages.length} image(s).` : ''
    const refs = [...text.matchAll(/@file:(\S+)/g)].map((m) => m[1])
    if (refs.length) text = text.replace(/@file:\S+\s*/g, '').trim() + ` [files: ${refs.join(', ')}]`
    reply = `You said: "${text}".${images}\n\n\`\`\`js\nconsole.log(${JSON.stringify(text)})\n\`\`\``
  }
  s.pendingImages = []
  await stream(s, reply, streamOpts)
  if (s.interrupted) {
    // Like Hermes: what streamed so far is kept, the turn ends, the queue was emptied.
    s.interrupted = false
    if (s.inflight) addMessage(s, { role: 'assistant', text: s.inflight })
    s.running = false
    s.status = 'idle'
    s.inflight = ''
    emit(s, 'message.complete', { text: '', status: 'interrupted' })
    return
  }
  while (s.steers.length) {
    const extra = `\n\n↪ Noted your correction: "${s.steers.shift()}".`
    await stream(s, extra, streamOpts)
    reply += extra
  }
  addMessage(s, { role: 'assistant', text: reply, reasoning: 'Considering the request. Choosing an approach.' })
  s.running = false
  s.status = 'idle'
  s.inflight = ''
  emit(s, 'message.complete', { text: reply, status: 'complete', usage: usageFor(s) })
  broadcast('sessions.changed', {})
  // Hermes runs queued messages one after another.
  if (s.queue.length) {
    const next = s.queue.shift()
    addMessage(s, { role: 'user', text: next })
    void runTurn(s, next)
  }
}

function longReply(paragraphs) {
  const out = ['## A long answer']
  for (let i = 1; i <= paragraphs; i++) {
    out.push(`Paragraph ${i}. Lorem ipsum dolor sit amet, consectetur adipiscing elit, sed do eiusmod tempor incididunt ut labore et dolore magna aliqua.`)
    if (i % 10 === 0) out.push('```bash\nfor i in $(seq 1 3); do echo "step $i"; done\n```')
  }
  return out.join('\n\n')
}

// ── JSON-RPC methods ────────────────────────────────────────────────────
const methods = {
  'client.capabilities': (ws, p) => {
    ws.serverRequests = !!p.server_requests
    return { server_requests: true }
  },
  'profiles.list': () => ({ profiles: PROFILES.map((p) => ({ ...p, path: `/home/hermes/.hermes/profiles/${p.name}` })) }),
  'session.list': (ws, p) => ({
    sessions: [...state.sessions.values()]
      .filter((s) => s.profile === profileOf(p))
      .sort((a, b) => b.lastActive - a.lastActive)
      .map((s) => ({ id: s.storedId, title: s.title, preview: s.messages.find((m) => m.role === 'user')?.text ?? '', started_at: s.lastActive, message_count: s.messages.length, source: 'tui' })),
  }),
  'session.usage': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    return usageFor(s)
  },
  // Background processes (tools/process_registry): owned by the chat that started them.
  'process.list': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    return { processes: [...state.procs.values()].filter((x) => x.sessionKey === s.storedId).map(procRow) }
  },
  'process.kill': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    const x = state.procs.get(p.process_id)
    if (!x || x.sessionKey !== s.storedId) throw rpcError(4044, `no such process: ${p.process_id}`)
    if (x.status !== 'running') return { status: 'already_exited', session_id: x.id, command: x.command, exit_code: x.exitCode }
    finishProc(x, -15, 'killed')
    return { status: 'killed', session_id: x.id, command: x.command, exit_code: -15, output: x.output.slice(-2000) }
  },
  'process.stop': () => {
    let killed = 0
    for (const x of state.procs.values()) if (x.status === 'running') { finishProc(x, -15, 'killed'); killed++ }
    return { killed }
  },
  'agents.list': () => ({
    processes: [...state.procs.values()].map((x) => ({ session_id: x.id, command: x.command.slice(0, 80), status: x.status, uptime: Math.round((Date.now() - x.started) / 1000) })),
  }),
  // Read-only: what a chat is waiting on, without joining it (Talaria's notification watcher).
  'session.events.since': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    return { events: [], latest_seq: 0, truncated: false, count: 0, epoch: 1, open_requests: [...s.open.values()].map((r) => ({ id: r.id, method: r.method, params: r.params })) }
  },
  // Copy the chat's first `count` visible messages into a new chat (Hermes: methods_session_branch).
  'session.branch': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    let visible = s.messages.filter((m) => (m.role === 'user' || m.role === 'assistant') && String(m.text || '').trim())
    if (!visible.length) throw rpcError(4008, 'nothing to branch — send a message first')
    if (Number.isInteger(p.count) && p.count > 0) visible = visible.slice(0, p.count)
    const title = p.name || `${s.title || 'Chat'} (branch)`
    const b = goLive(newSession(title, visible.map((m) => ({ role: m.role, text: m.text })), s.profile))
    broadcast('sessions.changed', {})
    return { session_id: b.liveId, stored_session_id: b.storedId, title, parent: s.storedId, message_count: visible.length, messages: b.messages }
  },
  // Delegated subagents of a chat (Hermes: methods_subagents).
  'subagent.list': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4001, 'session not found or not owned by this transport')
    return { subagents: (s.subagents ?? []).filter((x) => x.status === 'running').map((x) => ({ subagent_id: x.id, depth: 1, goal: x.goal, model: 'mock-small', started_at: x.started / 1000, status: 'running', tool_count: x.tools, last_tool: x.last })), delegations: [] }
  },
  'subagent.interrupt': (ws, p) => {
    const s = state.live.get(p.session_id)
    const x = s?.subagents?.find((y) => y.id === p.subagent_id)
    if (!x) throw rpcError(4044, 'no such subagent')
    x.stop = true
    return { found: true }
  },
  'session.active_list': () => ({
    sessions: [...state.live.values()].map((s) => ({ id: s.liveId, session_key: s.storedId, status: s.status, title: s.title, last_active: s.lastActive, message_count: s.messages.length, model: 'mock', preview: '', started_at: s.startedAt, current: false })),
  }),
  'session.create': (ws, p) => {
    if (p.profile && !PROFILES.some((x) => x.name === p.profile)) throw rpcError(4040, `Profile '${p.profile}' does not exist.`)
    const s = goLive(newSession('', [], profileOf(p)))
    s.sockets.add(ws)
    broadcast('sessions.changed', {})
    return { ...snapshot(s), info: { title: '' } }
  },
  'session.resume': (ws, p) => {
    const s = state.sessions.get(p.session_id) ?? state.live.get(p.session_id)
    if (!s || (!s.liveId && s.profile !== profileOf(p))) throw rpcError(4007, 'session not found')
    goLive(s).sockets.add(ws)
    return snapshot(s, !!p.omit_messages)
  },
  'session.activate': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session no longer live; retry resume')
    s.sockets.add(ws)
    return snapshot(s, !!p.omit_messages)
  },
  'session.history': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    if (state.failHistory > 0) {
      state.failHistory -= 1
      throw rpcError(5000, 'simulated slow read timed out')
    }
    state.fullReads += 1
    return { count: s.messages.length, messages: s.messages }
  },
  'image.attach_bytes': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    s.pendingImages.push(p.filename)
    state.attachments.push({ filename: p.filename, bytes: Buffer.from(p.content_base64 || '', 'base64').length })
    return { attached: true, name: p.filename }
  },
  'pdf.attach': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    s.pendingImages.push(p.filename)
    state.attachments.push({ kind: 'pdf', filename: p.filename, bytes: Buffer.from(p.content_base64 || '', 'base64').length })
    return { attached: true, filename: p.filename, pages_attached: 1, pages: [], count: 1, text: '' }
  },
  'file.attach': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    const b64 = String(p.data_url || '').split(',')[1] || ''
    state.attachments.push({ kind: 'file', filename: p.name, bytes: Buffer.from(b64, 'base64').length })
    const path = `/home/hermes/uploads/${p.name}`
    return { attached: true, name: p.name, path, ref_path: path, ref_text: `@file:${path}`, uploaded: true }
  },
  'prompt.submit': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    if (s.running && p.queued) {
      s.queue.push(String(p.text ?? ''))
      return { status: 'queued' }
    }
    if (s.running) throw rpcError(4009, 'session busy')
    if (p.truncate_before_row_id != null) {
      if (!p.confirm_truncate) throw rpcError(4029, 'truncation parameters require confirm_truncate=true')
      const idx = s.messages.findIndex((m) => m.row_id === p.truncate_before_row_id)
      if (idx < 0) throw rpcError(4018, 'truncation target not found')
      if (idx === 0 && !p.confirm_empty_truncate) throw rpcError(4031, 'confirm_empty_truncate required')
      s.messages.splice(idx)
      state.truncations = (state.truncations || 0) + 1
    }
    const text = String(p.text ?? '')
    addMessage(s, { role: 'user', text })
    if (!s.title) s.title = text.slice(0, 40)
    void runTurn(s, text)
    return { status: 'accepted' }
  },
  'session.steer': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s || !s.running) return { status: 'rejected', text: p.text }
    s.steers.push(String(p.text))
    addMessage(s, { role: 'user', text: String(p.text), display_kind: 'steer' })
    return { status: 'queued', text: p.text }
  },
  'model.options': (ws, p) => {
    const s = state.live.get(p.session_id)
    return {
      model: s?.model, provider: s?.provider,
      providers: [
        { slug: 'local', name: 'Local llama.cpp', models: ['mock-model', 'Qwen3.8-Flash'], authenticated: true, is_current: s?.provider === 'local' },
        { slug: 'openrouter', name: 'OpenRouter', models: ['big-expensive-model'], authenticated: true },
        { slug: 'nokey', name: 'Needs key', models: ['hidden-model'], authenticated: false },
      ],
    }
  },
  'config.get': (ws, p) => {
    if (p.key === 'approvals.mode') return { value: state.approvalModes[profileOf(p)] || 'manual' }
    throw rpcError(4002, `unsupported key ${p.key}`)
  },
  'complete.slash': (ws, p) => {
    const text = String(p.text || '')
    const catalog = [
      ['/help', 'List commands'], ['/title', 'Rename this chat'], ['/usage', 'Token usage'],
      ['/joke', 'Ask for a joke (skill)'], ['/draft', 'Start a draft in the box'],
    ]
    if (text.includes(' ')) return { items: [], replace_from: 0 }
    return { items: catalog.filter(([c]) => c.startsWith(text)).map(([c, m]) => ({ text: c, display: c, meta: m })), replace_from: 0 }
  },
  'slash.exec': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    const [cmd, ...rest] = String(p.command).trim().split(/\s+/)
    if (cmd === '/help') return { output: 'Commands:\n  /help   list commands\n  /title  rename this chat\n  /usage  token usage' }
    if (cmd === '/usage') return { output: 'Tokens this session: 1234 in / 567 out' }
    if (cmd === '/title') {
      s.title = rest.join(' ')
      broadcast('sessions.changed', {})
      return { output: `Title set: ${s.title}` }
    }
    if (cmd === '/joke' || cmd === '/draft') throw rpcError(4018, 'dispatch required')
    throw rpcError(4040, `unknown command ${cmd}`)
  },
  'command.dispatch': (ws, p) => {
    if (p.name === 'joke') return { type: 'send', message: 'Tell me a short joke please', display: '/joke' }
    if (p.name === 'draft') return { type: 'prefill', message: 'Dear Hermes, ', notice: 'Draft started' }
    throw rpcError(4040, 'unknown command')
  },
  'config.set': (ws, p) => {
    if (p.key === 'approvals.mode') {
      if (!['manual', 'smart', 'off'].includes(p.value)) throw rpcError(4002, 'unknown approval mode')
      state.approvalModes[profileOf(p)] = p.value
      return { key: 'approvals.mode', value: p.value }
    }
    const s = state.live.get(p.session_id)
    if (!s) throw rpcError(4007, 'session not found')
    if (p.key === 'yolo') {
      s.yolo = ['on', '1', 'true', 'yes'].includes(String(p.value))
      emit(s, 'session.info', { model: s.model, provider: s.provider, reasoning_effort: s.reasoning, yolo: s.yolo })
      return { key: 'yolo', value: s.yolo ? '1' : '0', scope: 'session' }
    }
    if (p.key === 'model') {
      const m = String(p.value).match(/^(\S+)(?:.*--provider (\S+))?/)
      if (m[1] === 'big-expensive-model' && !p.confirm_expensive_model) {
        return { key: 'model', confirm_required: true, confirm_message: 'big-expensive-model costs a lot. Switch anyway?' }
      }
      s.model = m[1]
      if (m[2]) s.provider = m[2]
      emit(s, 'session.info', { model: s.model, provider: s.provider, reasoning_effort: s.reasoning })
      return { key: 'model', value: s.model }
    }
    if (p.key === 'reasoning') {
      s.reasoning = String(p.value)
      emit(s, 'session.info', { model: s.model, provider: s.provider, reasoning_effort: s.reasoning })
      return { key: 'reasoning', value: s.reasoning }
    }
    throw rpcError(4002, `unsupported key ${p.key}`)
  },
  'session.interrupt': (ws, p) => {
    const s = state.live.get(p.session_id)
    if (s) {
      s.queue = [] // Stop empties the queue (Hermes: queued_prompt = None)
      if (s.running) s.interrupted = true
    }
    if (s) for (const [id, req] of [...s.open.entries()]) {
      settle(s, id, { choice: 'deny' })
      emit(s, 'request.cancel', { id, method: req.method, reason: 'interrupted' }) // Hermes announces these
    }
    return { ok: true }
  },
  'approval.respond': (ws, p) => {
    const s = state.live.get(p.session_id)
    const req = s && [...s.open.values()].find((r) => r.method === 'approval')
    if (!req) throw rpcError(4008, 'no pending approval')
    settle(s, req.id, { choice: p.choice })
    return { resolved: true }
  },
}

function rpcError(code, message) {
  const e = new Error(message)
  e.code = code
  return e
}

function onFrame(ws, frame) {
  if (frame.method === 'gateway.ping') return send(ws, { jsonrpc: '2.0', id: frame.id, result: { ok: true } })
  if (frame.method && frame.id !== undefined) {
    const fn = methods[frame.method]
    if (!fn) return send(ws, { jsonrpc: '2.0', id: frame.id, error: { code: -32601, message: `unknown method ${frame.method}` } })
    try {
      send(ws, { jsonrpc: '2.0', id: frame.id, result: fn(ws, frame.params ?? {}) })
    } catch (e) {
      send(ws, { jsonrpc: '2.0', id: frame.id, error: { code: e.code ?? -32603, message: e.message } })
    }
    return
  }
  // Response to a server→client request.
  if (typeof frame.id === 'string' && (frame.result || frame.error)) {
    for (const s of state.live.values()) if (settle(s, frame.id, frame.result ?? { error: frame.error })) return
  }
}

// ── HTTP ────────────────────────────────────────────────────────────────
function cookieAuthed(req) {
  const m = (req.headers.cookie || '').match(/mock_session=([a-f0-9]+)/)
  return !!(m && state.authed.has(m[1]))
}

function json(res, code, body, headers = {}) {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...headers })
  res.end(JSON.stringify(body))
}

async function readBody(req) {
  const chunks = []
  for await (const c of req) chunks.push(c)
  const text = Buffer.concat(chunks).toString('utf8')
  try {
    return text ? JSON.parse(text) : {}
  } catch {
    return {}
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x')
  const path = url.pathname

  if (path === '/' ) {
    res.writeHead(302, { Location: '/dashboard-plugins/talaria/app/index.html' })
    return res.end()
  }
  if (path.startsWith('/dashboard-plugins/talaria/app/')) {
    if (!APP_DIR) return json(res, 404, { detail: 'build the app first (npm run build)' })
    let rel = path.slice('/dashboard-plugins/talaria/app/'.length) || 'index.html'
    const file = normalize(join(APP_DIR, rel))
    if (!file.startsWith(APP_DIR) || !existsSync(file) || !statSync(file).isFile()) return json(res, 404, { detail: 'File not found' })
    res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-store' })
    return res.end(readFileSync(file))
  }

  // test hooks
  if (path.startsWith('/__mock/')) {
    const q = Object.fromEntries(url.searchParams)
    const findSession = () => state.sessions.get(q.session) ?? [...state.sessions.values()].find((s) => s.title === q.title)
    switch (path) {
      case '/__mock/reset':
        for (const ws of state.sockets) ws.terminate()
        reset()
        return json(res, 200, { ok: true })
      case '/__mock/drop':
        for (const ws of state.sockets) ws.terminate()
        return json(res, 200, { dropped: true })
      case '/__mock/block': // refuse new sockets until /__mock/unblock
        state.blocked = true
        return json(res, 200, { ok: true })
      case '/__mock/unblock':
        state.blocked = false
        return json(res, 200, { ok: true })
      case '/__mock/seed': {
        const n = Number(q.messages || 200)
        const msgs = []
        for (let i = 1; i <= n / 2; i++) {
          msgs.push({ role: 'user', text: `Question number ${i}` })
          const filler = q.size ? '\n\n' + 'Lorem ipsum dolor sit amet, consectetur adipiscing elit. '.repeat(Math.ceil(Number(q.size) / 57)) : ''
          msgs.push({ role: 'assistant', text: `Answer number ${i}.\n\n${i % 5 === 0 ? '```py\nprint(' + i + ')\n```\n\n' : ''}Some more text to make this message a little taller than one line on a phone screen.${filler}` })
        }
        const s = newSession(q.title || 'Long chat', msgs, q.profile || LAUNCH_PROFILE)
        broadcast('sessions.changed', {})
        return json(res, 200, { storedId: s.storedId })
      }
      case '/__mock/ask': {
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const kind = q.kind || 'approval'
        const params = kind === 'approval' ? { command: 'shutdown -r now', description: 'Reboot the server', choices: ['once', 'deny'] }
          : kind === 'clarify' ? { questions: [{ qid: 'q1', question: 'Pick a color', choices: ['red', 'blue'] }] }
          : { command: 'apt-get upgrade' }
        void ask(s, kind, params).then((r) => {
          addMessage(s, { role: 'assistant', text: `Answer received: ${JSON.stringify(r)}` })
          emit(s, 'message.complete', { text: '', status: 'complete' })
        })
        return json(res, 200, { liveId: s.liveId })
      }
      case '/__mock/stream': {
        // A turn started from another device (desktop): stream a reply into the session.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const n = Number(q.paragraphs || 20)
        addMessage(s, { role: 'user', text: q.prompt || 'Desktop question' })
        s.inflightUser = q.prompt || 'Desktop question'
        s.running = true
        s.status = 'working'
        s.inflight = ''
        emit(s, 'message.start', {})
        const reply = longReply(n)
        void stream(s, reply, { chunk: Number(q.chunk || 20), interval: Number(q.interval || 30) }).then(() => {
          addMessage(s, { role: 'assistant', text: reply })
          s.running = false
          s.status = 'idle'
          emit(s, 'message.complete', { text: reply, status: 'complete' })
        })
        return json(res, 200, { liveId: s.liveId })
      }
      case '/__mock/silent': {
        // A long tool run with no live updates (e.g. a command producing lots of output).
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const secs = Number(q.seconds || 20)
        addMessage(s, { role: 'user', text: q.prompt || 'Run the big job' })
        s.inflightUser = q.prompt || 'Run the big job'
        s.running = true
        s.status = 'working'
        s.inflight = ''
        emit(s, 'message.start', {})
        emit(s, 'tool.start', { tool_id: 'big1', name: 'terminal', context: 'big-job --all' })
        void sleep(secs * 1000).then(async () => {
          emit(s, 'tool.complete', { tool_id: 'big1', name: 'terminal', summary: 'done', duration_s: secs })
          const reply = 'The big job finished: 12,345 rows processed.'
          await stream(s, reply)
          addMessage(s, { role: 'assistant', text: reply })
          s.running = false
          s.status = 'idle'
          emit(s, 'message.complete', { text: reply, status: 'complete' })
        })
        return json(res, 200, { liveId: s.liveId })
      }
      case '/__mock/failhistory':
        state.failHistory = Number(q.count || 1)
        return json(res, 200, { ok: true })
      case '/__mock/research': {
        // Like the screenshot: commentary, a tool, thinking, another tool, then the answer.
        // Hermes saves each segment as it goes; the in-flight text accumulates all deltas.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const pause = Number(q.pause || 6) * 1000
        const prompt = q.prompt || 'Is the night really clean?'
        addMessage(s, { role: 'user', text: prompt })
        s.inflightUser = prompt
        s.running = true
        s.status = 'working'
        s.inflight = ''
        emit(s, 'message.start', {})
        void (async () => {
          const comment = 'Fair hit on "clean" — first, the data:'
          if (q.late) {
            // Real-world ordering seen on Hermes: the tool starts first, then the sealed
            // commentary arrives flagged as not streamed (its text differs slightly).
            await stream(s, comment.replace(/:$/, ''))
            emit(s, 'tool.start', { tool_id: 'r1', name: 'terminal', context: 'python3 query.py' })
            emit(s, 'message.interim', { text: comment, already_streamed: false })
          } else {
            await stream(s, comment)
            emit(s, 'message.interim', { text: comment, already_streamed: true })
            emit(s, 'tool.start', { tool_id: 'r1', name: 'terminal', context: 'python3 query.py' })
          }
          addMessage(s, { role: 'assistant', text: comment })
          await sleep(300)
          emit(s, 'tool.complete', { tool_id: 'r1', name: 'terminal', summary: 'ok', duration_s: 0.3 })
          addMessage(s, { role: 'tool', name: 'terminal', context: 'python3 query.py', tool_call_id: 'r1' })
          emit(s, 'reasoning.delta', { text: 'Checking churn timestamps.' })
          emit(s, 'tool.start', { tool_id: 'r2', name: 'terminal', context: 'python3 churn.py' })
          await sleep(pause) // long silent tool — the phone may re-check meanwhile
          emit(s, 'tool.complete', { tool_id: 'r2', name: 'terminal', summary: 'ok', duration_s: pause / 1000 })
          addMessage(s, { role: 'tool', name: 'terminal', context: 'python3 churn.py', tool_call_id: 'r2' })
          const answer = 'Final answer: the ceiling issue was real, so "clean" was wrong.'
          await stream(s, answer)
          addMessage(s, { role: 'assistant', text: answer })
          s.running = false
          s.status = 'idle'
          s.inflight = ''
          emit(s, 'message.complete', { text: answer, status: 'complete' })
        })()
        return json(res, 200, { liveId: s.liveId })
      }
      case '/__mock/cost':
        state.readCostMs = Number(q.ms || 0)
        return json(res, 200, { readCostMs: state.readCostMs })
      case '/__mock/mute': {
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        s.muted = q.off !== '1'
        return json(res, 200, { muted: s.muted })
      }
      case '/__mock/answer': {
        // The desktop answers the open question (the phone hears nothing about it).
        const s = findSession()
        const req = s && [...s.open.values()][0]
        if (!req) return json(res, 404, { detail: 'nothing open' })
        settle(s, req.id, req.method === 'approval' ? { choice: 'once' } : { answers: { q1: 'red' } })
        return json(res, 200, { ok: true })
      }
      case '/__mock/wake': {
        // A background job finished: Hermes starts a turn in the chat with a notification it wrote itself.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const text = '[IMPORTANT: Background process proc_16fa completed normally (exit code 0).\nCommand: cd ~/work && timeout 600 python3 -m pytest tests/test_levels.py -q 2>&1 | tail -15\nOutput:\nNo module named pytest\n]'
        addMessage(s, { role: 'user', text, display_kind: 'process_complete', display_metadata: { display_text: 'Background Process Finished: cd ~/work && timeout 600 python3 -m pytest tests/test_levels.py -q 2>&1 | tail -15' } })
        Object.assign(s, { inflightUser: text, running: true, status: 'working', inflight: '' })
        emit(s, 'status.update', { kind: 'process', text: 'Background Process Finished' })
        emit(s, 'message.start', {})
        void (async () => {
          const answer = 'The test run finished, but pytest is not installed in that environment.'
          await stream(s, answer)
          addMessage(s, { role: 'assistant', text: answer })
          Object.assign(s, { running: false, status: 'idle', inflight: '' })
          emit(s, 'message.complete', { text: answer, status: 'complete' })
        })()
        return json(res, 200, { ok: true })
      }
      case '/__mock/review': {
        // Hermes's after-reply self-improvement review saved something.
        const s = findSession()
        if (!s?.liveId) return json(res, 404, { detail: 'not live' })
        emit(s, 'review.summary', { text: `💾 Self-improvement review: ${q.text || "Skill 'nightly-checks' created · Memory updated"}` })
        return json(res, 200, { ok: true })
      }
      case '/__mock/notice': {
        const s = findSession()
        if (!s?.liveId) return json(res, 404, { detail: 'not live' })
        if (q.clear) emit(s, 'notification.clear', { key: q.key || 'n1' })
        else emit(s, 'notification.show', { text: q.text || 'Still starting the agent', level: q.level || 'info', kind: 'agent', ttl_ms: q.ttl ? Number(q.ttl) : null, key: q.key || 'n1', id: q.key || 'n1' })
        return json(res, 200, { ok: true })
      }
      case '/__mock/delegate': {
        // A turn that delegates two tasks to subagents; the second runs long unless stopped.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const prompt = 'audit both modules'
        addMessage(s, { role: 'user', text: prompt })
        Object.assign(s, { inflightUser: prompt, running: true, status: 'working', inflight: '' })
        emit(s, 'message.start', {})
        const longMs = Number(q.long || 4000)
        void (async () => {
          emit(s, 'tool.start', { tool_id: 'd1', name: 'delegate_task', context: '2 tasks', args: { tasks: 2 } })
          s.subagents = []
          const tasks = [{ goal: 'Audit the merge code', ms: 1200 }, { goal: 'Audit the nightly runner', ms: longMs }]
          await Promise.all(tasks.map(async (task, i) => {
            const child = newSession(`${task.goal} (subagent)`, [{ role: 'user', text: task.goal }, { role: 'assistant', text: 'Looking at it now.' }], s.profile)
            const x = { id: `sa_${i}`, goal: task.goal, started: Date.now(), tools: 0, last: '', status: 'running', stop: false }
            s.subagents.push(x)
            const base = { subagent_id: x.id, goal: task.goal, task_index: i, task_count: 2, model: 'mock-small', child_session_id: child.storedId, depth: 1 }
            emit(s, 'subagent.start', { ...base, text: task.goal })
            const t0 = Date.now()
            let n = 0
            while (Date.now() - t0 < task.ms && !x.stop) {
              n++
              x.tools = n
              x.last = `terminal: grep -n merge src/${i}.py (${n})`
              emit(s, 'subagent.tool', { ...base, tool_name: 'terminal', tool_preview: `grep -n merge src/${i}.py (${n})`, tool_count: n })
              await sleep(300)
            }
            x.status = x.stop ? 'interrupted' : 'completed'
            emit(s, 'subagent.complete', { ...base, status: x.status, summary: x.stop ? 'Stopped by the user.' : `Found 2 issues in ${task.goal.split(' ').pop()}.`, duration_seconds: (Date.now() - t0) / 1000, tool_count: n, files_written: x.stop ? [] : [`src/${i}.py`] })
          }))
          emit(s, 'tool.complete', { tool_id: 'd1', name: 'delegate_task', summary: '2 tasks done', duration_s: 1 })
          addMessage(s, { role: 'tool', name: 'delegate_task', context: '2 tasks', tool_call_id: 'd1' })
          const answer = 'Both audits are back.'
          await stream(s, answer)
          addMessage(s, { role: 'assistant', text: answer })
          Object.assign(s, { running: false, status: 'idle', inflight: '' })
          emit(s, 'message.complete', { text: answer, status: 'complete' })
        })()
        return json(res, 200, { ok: true })
      }
      case '/__mock/edit': {
        // A turn that edits a file (patch with a stored diff) and runs a failing command.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        goLive(s)
        const prompt = 'fix the merge'
        addMessage(s, { role: 'user', text: prompt })
        Object.assign(s, { inflightUser: prompt, running: true, status: 'working', inflight: '' })
        emit(s, 'message.start', {})
        void (async () => {
          const pArgs = { path: '/srv/app/tools/merge.py', old_string: '    return a', new_string: '    if b:\n        return b\n    return a' }
          const diff = '--- a/tools/merge.py\n+++ b/tools/merge.py\n@@ -10,2 +10,4 @@\n def merge(a, b):\n-    return a\n+    if b:\n+        return b\n+    return a\n'
          emit(s, 'tool.start', { tool_id: 'e1', name: 'patch', context: pArgs.path, args: pArgs })
          await sleep(200)
          emit(s, 'tool.complete', { tool_id: 'e1', name: 'patch', args: pArgs, result: { success: true, diff }, summary: 'patched', duration_s: 0.1 })
          addMessage(s, { role: 'tool', name: 'patch', context: pArgs.path, args: pArgs, tool_call_id: 'e1', content: JSON.stringify({ success: true, diff }) })
          const tArgs = { command: 'pytest -q tests/test_merge.py' }
          emit(s, 'reasoning.delta', { text: 'The patch is in; run the merge tests to check it.' })
          addMessage(s, { role: 'assistant', text: '', reasoning: 'The patch is in; run the merge tests to check it.' })
          emit(s, 'tool.start', { tool_id: 'e2', name: 'terminal', context: tArgs.command, args: tArgs })
          await sleep(200)
          const out = { output: 'F.\n=== FAILURES ===\ntest_merge_prefers_b: assert merge(1, 2) == 2\n1 failed, 1 passed in 0.03s', exit_code: 1, error: null }
          emit(s, 'tool.complete', { tool_id: 'e2', name: 'terminal', args: tArgs, result: out, summary: '1 failed', duration_s: 0.8 })
          addMessage(s, { role: 'tool', name: 'terminal', context: tArgs.command, args: tArgs, tool_call_id: 'e2' })
          const answer = 'Patched the merge; one test still fails.'
          await stream(s, answer)
          addMessage(s, { role: 'assistant', text: answer })
          Object.assign(s, { running: false, status: 'idle', inflight: '' })
          emit(s, 'message.complete', { text: answer, status: 'complete' })
        })()
        return json(res, 200, { ok: true })
      }
      case '/__mock/compact': {
        // Hermes compacts the context mid-turn and restates the running request as a user row.
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        const restated = `[STILL IN PROGRESS — this is the active request, restated after the compaction boundary because it was not finished yet. Continue it; do not start over.]\n${s.inflightUser ?? ''}`
        addMessage(s, { role: 'user', text: restated })
        s.inflightUser = restated
        broadcast('sessions.changed', {})
        return json(res, 200, { ok: true })
      }
      case '/__mock/surface':
        state.surface = q.name || 'dashboard'
        return json(res, 200, { ok: true })
      case '/__mock/cronspeed':
        state.cronRunMs = Number(q.ms || 1500)
        return json(res, 200, { ok: true })
      case '/__mock/proc': {
        // The agent starts a background process in this chat (e.g. a dev server).
        const s = findSession()
        if (!s) return json(res, 404, { detail: 'no session' })
        const x = startProc(s, q.command || 'npm run dev', Number(q.seconds || 0))
        return json(res, 200, { id: x.id })
      }
      case '/__mock/reclaim': {
        // Hermes reaps an idle live session (idle_timeout / lru_evict): the live id dies.
        const s = findSession()
        if (!s || !s.liveId) return json(res, 404, { detail: 'not live' })
        const dead = s.liveId
        state.live.delete(dead)
        s.liveId = null
        s.sockets.clear()
        s.status = 'idle'
        broadcast('session.reclaimed', { session_id: dead, stored_session_id: s.storedId, reason: 'idle_timeout' })
        return json(res, 200, { dead })
      }
      case '/__mock/state': {
        const s = findSession()
        return json(res, 200, {
          answers: state.answers, attachments: state.attachments, sockets: state.sockets.size, truncations: state.truncations || 0, fullReads: state.fullReads,
          ...(s ? { session: { title: s.title, model: s.model, provider: s.provider, reasoning: s.reasoning, messages: s.messages } } : {}),
        })
      }
    }
    return json(res, 404, {})
  }

  // auth
  if (path === '/api/auth/providers') return json(res, 200, { providers: [{ name: 'basic', display_name: 'Password', supports_password: true }] })
  if (path === '/auth/password-login' && req.method === 'POST') {
    const body = await readBody(req)
    if (body.username !== 'hermes' || body.password !== 'hermes') return json(res, 401, { detail: 'Invalid credentials' })
    const token = randomBytes(12).toString('hex')
    state.authed.add(token)
    return json(res, 200, { ok: true, next: '/' }, { 'Set-Cookie': `mock_session=${token}; Path=/; HttpOnly; SameSite=Lax` })
  }
  if (path === '/auth/logout') {
    res.writeHead(302, { Location: '/login', 'Set-Cookie': 'mock_session=; Path=/; Max-Age=0' })
    return res.end()
  }
  if (!cookieAuthed(req)) return json(res, 401, { detail: 'Unauthorized' })
  if (path === '/api/auth/me') return json(res, 200, { user_id: 'hermes', provider: 'basic' })
  if (path === '/api/auth/ws-ticket' && req.method === 'POST') {
    const t = randomBytes(16).toString('hex')
    state.tickets.add(t)
    return json(res, 200, { ticket: t, ttl_seconds: 30 })
  }
  // Config (only what Talaria reads): when Hermes compacts.
  if (path === '/api/config' && req.method === 'GET') return json(res, 200, { compression: { enabled: true, threshold: 0.5, threshold_tokens: null } })
  // Scheduled jobs, as /api/cron/* serves them.
  if (path === '/api/cron/jobs' && req.method === 'GET') return json(res, 200, [...state.cron.values()].map(publicJob))
  const cm = path.match(/^\/api\/cron\/jobs\/([^/]+)(?:\/(runs|pause|resume|trigger|cancel))?$/)
  if (cm) {
    const j = state.cron.get(decodeURIComponent(cm[1]))
    if (!j) return json(res, 404, { detail: 'Job not found' })
    const action = cm[2]
    if (!action && req.method === 'GET') return json(res, 200, publicJob(j))
    if (action === 'runs') return json(res, 200, { runs: [...j.runs].sort((a, b) => b.started_at - a.started_at), limit: 20 })
    if (req.method !== 'POST') return json(res, 405, {})
    if (action === 'pause') Object.assign(j, { enabled: false, state: 'paused', next_run_at: null })
    if (action === 'resume') Object.assign(j, { enabled: true, state: 'scheduled', next_run_at: new Date(Date.now() + 3600e3).toISOString() })
    if (action === 'trigger') {
      if (j.runs.some((r) => r.is_active)) return json(res, 409, { detail: 'Job is already running or was claimed by another scheduler' })
      const t = Date.now() / 1000
      const run = { id: `cron_${j.id}_${Math.round(t)}`, title: `${j.name} run`, started_at: t, ended_at: null, last_active: t, message_count: 1, end_reason: null, is_active: true, source: 'cron' }
      j.runs.push(run)
      Object.assign(j, { last_run_at: new Date().toISOString(), state: 'running' })
      const ms = Number(state.cronRunMs ?? 1500)
      cronTimers.set(run.id, setTimeout(() => {
        Object.assign(run, { ended_at: Date.now() / 1000, is_active: false, end_reason: 'completed', message_count: 4 })
        Object.assign(j, { state: j.enabled ? 'scheduled' : 'paused', last_status: 'ok', last_error: null })
      }, ms))
      return json(res, 200, publicJob(j))
    }
    if (action === 'cancel') {
      const run = j.runs.find((r) => r.is_active)
      if (!run) return json(res, 200, { cancelled: false, job_id: j.id })
      clearTimeout(cronTimers.get(run.id))
      Object.assign(run, { ended_at: Date.now() / 1000, is_active: false, end_reason: 'cancelled' })
      Object.assign(j, { state: j.enabled ? 'scheduled' : 'paused', last_status: 'cancelled' })
      return json(res, 200, { cancelled: true, job_id: j.id })
    }
    return json(res, 200, publicJob(j))
  }
  // Usage per day, as /api/analytics/usage serves it (local models: no cost).
  if (path === '/api/analytics/usage' && req.method === 'GET') {
    const days = Number(url.searchParams.get('days') || 30)
    const daily = []
    for (let i = days - 1; i >= 0; i--) {
      if (i % 4 === 2) continue // some days unused
      const d = new Date(Date.now() - i * 86400000)
      const day = d.toISOString().slice(0, 10)
      const input = 40000 + ((i * 7919) % 90000)
      const output = 3000 + ((i * 104729) % 9000)
      daily.push({ day, input_tokens: input, output_tokens: output, cache_read_tokens: 0, reasoning_tokens: Math.round(output / 5), estimated_cost: 0, actual_cost: 0, sessions: 1 + (i % 3), api_calls: 6 + (i % 9) })
    }
    const sum = (k) => daily.reduce((a, r) => a + r[k], 0)
    return json(res, 200, {
      daily,
      by_model: [{ model: 'qwen3-32b', input_tokens: Math.round(sum('input_tokens') * 0.8), output_tokens: Math.round(sum('output_tokens') * 0.8), estimated_cost: 0, sessions: 20, api_calls: 120 },
        { model: 'llama-3.3-70b', input_tokens: Math.round(sum('input_tokens') * 0.2), output_tokens: Math.round(sum('output_tokens') * 0.2), estimated_cost: 0, sessions: 5, api_calls: 30 }],
      totals: { total_input: sum('input_tokens'), total_output: sum('output_tokens'), total_cache_read: 0, total_reasoning: sum('reasoning_tokens'), total_estimated_cost: 0, total_actual_cost: 0, total_sessions: sum('sessions'), total_api_calls: sum('api_calls') },
      period_days: days,
    })
  }
  // Search across chats (FTS in Hermes): one hit per chat, snippet with >>> <<< around the match.
  if (path === '/api/sessions/search' && req.method === 'GET') {
    const q = (url.searchParams.get('q') || '').trim().toLowerCase()
    const profile = url.searchParams.get('profile') || LAUNCH_PROFILE
    if (!q) return json(res, 200, { results: [] })
    const results = []
    for (const s of state.sessions.values()) {
      if (s.profile !== profile) continue
      const m = s.messages.find((x) => (x.text || '').toLowerCase().includes(q))
      const titleHit = (s.title || '').toLowerCase().includes(q)
      if (!m && !titleHit) continue
      let snippet = `Session title matched: ${q}`
      if (m) {
        const t = m.text
        const i = t.toLowerCase().indexOf(q)
        snippet = (i > 30 ? '...' : '') + t.slice(Math.max(0, i - 30), i) + '>>>' + t.slice(i, i + q.length) + '<<<' + t.slice(i + q.length, i + q.length + 60) + '...'
      }
      results.push({ id: s.storedId, session_id: s.storedId, title: s.title, snippet, role: m?.role ?? null, last_active: s.lastActive, session_started: s.startedAt, profile })
    }
    return json(res, 200, { results: results.slice(0, Number(url.searchParams.get('limit') || 20)) })
  }
  // Session list as the dashboard serves it (includes pinned).
  if (path === '/api/sessions' && req.method === 'GET') {
    const profile = url.searchParams.get('profile') || LAUNCH_PROFILE
    const limit = Number(url.searchParams.get('limit') || 20)
    const offset = Number(url.searchParams.get('offset') || 0)
    const archived = url.searchParams.get('archived') || 'exclude'
    const all = [...state.sessions.values()].filter((s) => s.profile === profile)
      .filter((s) => (archived === 'include' ? true : archived === 'only' ? !!s.archived : !s.archived))
      .sort((a, b) => b.lastActive - a.lastActive)
    const page = all.slice(offset, offset + limit).map((s) => ({
      id: s.storedId, title: s.title || null, preview: s.messages.find((m) => m.role === 'user')?.text ?? '',
      started_at: s.startedAt, last_active: s.lastActive, message_count: s.messages.length, source: 'tui', pinned: s.pinned,
      unread: s.lastRead != null && s.lastActive > s.lastRead,
      archived: !!s.archived,
    }))
    return json(res, 200, { sessions: page, total: all.length, limit, offset })
  }
  // Session rename / delete (dashboard REST with mutation identity).
  const sm = path.match(/^\/api\/sessions\/([^/]+)(\/mutation-snapshot)?$/)
  if (sm) {
    const s = state.sessions.get(decodeURIComponent(sm[1]))
    if (sm[2]) return json(res, 200, { session_id: sm[1], exists: !!s, runtime_revision: s?.rev ?? 0, runtime_generation: s ? 0 : null })
    if (!s) return json(res, 404, { detail: 'not_found' })
    if (req.method === 'PATCH') {
      const body = await readBody(req)
      if (!body.request_id || body.expected_revision !== s.rev) return json(res, 409, { detail: 'revision_conflict' })
      if (body.title !== undefined && body.title !== null) s.title = String(body.title)
      if (typeof body.pinned === 'boolean') s.pinned = body.pinned
      // Read-state watermark (Hermes: last_read_at; NULL = never tracked = read).
      if (typeof body.unread === 'boolean') s.lastRead = body.unread ? 0 : now()
      if (typeof body.archived === 'boolean') s.archived = body.archived
      s.rev += 1
      broadcast('sessions.changed', {})
      return json(res, 200, { ok: true, title: s.title })
    }
    if (req.method === 'DELETE') {
      if (!url.searchParams.get('request_id') || Number(url.searchParams.get('expected_revision')) !== s.rev) return json(res, 409, { detail: 'revision_conflict' })
      if (s.running) return json(res, 409, { detail: 'session_busy' })
      state.sessions.delete(s.storedId)
      if (s.liveId) state.live.delete(s.liveId)
      broadcast('sessions.changed', {})
      return json(res, 200, { ok: true })
    }
  }
  const filePath = url.searchParams.get('path') || ''
  // Like Hermes: /api/files/* only serves its own managed folder; files anywhere else go through /api/fs/*.
  const MANAGED = '/home/hermes/.hermes/files/'
  const anyFile = FILES[filePath]
  const f = filePath.startsWith(MANAGED) ? anyFile : undefined
  if (path === '/api/files/ticket' && req.method === 'POST') {
    // Hermes only serves this on its "webapp" surface; the dashboard (where Talaria lives) 404s it.
    if (state.surface !== 'webapp') return json(res, 404, { detail: 'Not Found' })
    const body = await readBody(req)
    if (body.route !== 'download' || !FILES[body.path]) return json(res, 404, { detail: 'File not found' })
    const t = randomBytes(8).toString('hex')
    state.fileTickets = state.fileTickets || new Map()
    state.fileTickets.set(t, body.path)
    return json(res, 200, { ticket: t })
  }
  if (path === '/api/fs/read-text') {
    if (!anyFile) return json(res, 404, { detail: 'File not found' })
    return json(res, 200, { text: anyFile.data.toString('utf8'), size: anyFile.data.length, truncated: false })
  }
  if (path === '/api/fs/read-data-url') {
    if (!anyFile) return json(res, 404, { detail: 'File not found' })
    return json(res, 200, { dataUrl: `data:${anyFile.mime};base64,${anyFile.data.toString('base64')}` })
  }
  if (path === '/api/fs/download') {
    const t = url.searchParams.get('ticket')
    if (t && state.fileTickets?.get(t) !== filePath) return json(res, 403, { detail: 'Invalid file ticket' })
    if (!anyFile) return json(res, 404, { detail: 'File not found' })
    res.writeHead(200, { 'Content-Type': anyFile.mime, 'Content-Disposition': `attachment; filename="${filePath.split('/').pop()}"` })
    return res.end(req.method === 'HEAD' ? undefined : anyFile.data)
  }
  if (path === '/api/files/read') {
    if (!f) return json(res, 404, { detail: 'File not found' })
    return json(res, 200, { name: filePath.split('/').pop(), path: filePath, size: f.data.length, mime_type: f.mime, data_url: `data:${f.mime};base64,${f.data.toString('base64')}` })
  }
  if (path === '/api/media') {
    if (!f || !f.mime.startsWith('image/')) return json(res, 415, { detail: 'Unsupported media type' })
    return json(res, 200, { data_url: `data:${f.mime};base64,${f.data.toString('base64')}` })
  }
  if (path === '/api/files/download') {
    if (!f) return json(res, 404, { detail: 'File not found' })
    res.writeHead(200, { 'Content-Type': f.mime, 'Content-Disposition': `attachment; filename="${filePath.split('/').pop()}"` })
    return res.end(f.data)
  }
  json(res, 404, { detail: 'Not found' })
})

const wss = new WebSocketServer({ noServer: true })
server.on('upgrade', (req, socket, head) => {
  const url = new URL(req.url, 'http://x')
  const ticket = url.searchParams.get('ticket')
  if (url.pathname !== '/api/ws' || state.blocked || !ticket || !state.tickets.delete(ticket)) {
    socket.write('HTTP/1.1 403 Forbidden\r\n\r\n')
    return socket.destroy()
  }
  wss.handleUpgrade(req, socket, head, (ws) => {
    state.sockets.add(ws)
    send(ws, { jsonrpc: '2.0', method: 'event', params: { type: 'gateway.ready', session_id: '', payload: { replay_epoch: 'mock', change_events: true } } })
    // Like tui_gateway/ws.py: pings and answers are handled by the reader at once;
    // RPCs run one at a time in arrival order. Reading a transcript costs time per message.
    ws.chain = Promise.resolve()
    ws.on('message', (data) => {
      for (const line of String(data).split('\n')) {
        if (!line.trim()) continue
        let frame
        try {
          frame = JSON.parse(line)
        } catch {
          continue
        }
        const immediate = frame.method === 'gateway.ping' || (typeof frame.id === 'string' && !frame.method)
        if (immediate) {
          onFrame(ws, frame)
          continue
        }
        ws.chain = ws.chain.then(async () => {
          const reads = ['session.activate', 'session.resume', 'session.history']
          if (state.readCostMs && reads.includes(frame.method) && !frame.params?.omit_messages) {
            const s = state.sessions.get(frame.params?.session_id) ?? state.live.get(frame.params?.session_id)
            if (s) await sleep(state.readCostMs * s.messages.length)
          }
          if (ws.readyState === 1) onFrame(ws, frame)
        })
      }
    })
    ws.on('close', () => {
      state.sockets.delete(ws)
      for (const s of state.sessions.values()) s.sockets.delete(ws)
    })
  })
})

reset()
server.listen(PORT, '0.0.0.0', () => {
  console.log(`mock Hermes on http://127.0.0.1:${PORT}/  (login hermes / hermes)${APP_DIR ? '' : '  — app not built yet'}`)
})
