/**
 * Interactive asks from the agent (server→client requests) normalised into cards.
 *
 * Hermes sends each ask to every device attached to the session; the first
 * answer wins and the rest receive `request.cancel`. Asks still waiting when a
 * device (re)joins come back in `open_requests` — that is what lets a card
 * appear even though it was asked while the phone was asleep.
 */
import type { ServerRequest } from './rpc'

export interface ApprovalPrompt {
  kind: 'approval'
  id: string
  sessionId: string
  command: string
  description: string
  choices: string[]
  /** Legacy snapshot approval without a request id: answered via approval.respond. */
  legacy?: boolean
  /** Session-gateway ask: answered via approval.respond with this turn's generation. */
  generation?: number
}

export interface ClarifyQuestion {
  qid: string
  question: string
  choices: string[]
  multiSelect: boolean
}

export interface ClarifyPrompt {
  kind: 'clarify'
  id: string
  sessionId: string
  questions: ClarifyQuestion[]
  answers: Record<string, string>
  /** Session-gateway ask: answered via clarify.respond with this turn's generation. */
  generation?: number
}

export interface SecretPrompt {
  kind: 'secret'
  id: string
  sessionId: string
  /** Original request method (sudo, secret, vault.unlock_prompt, vault.code…). */
  method: string
  title: string
  detail: string
  /** Show the value while typing (one-time codes), otherwise masked. */
  visible: boolean
}

export type Prompt = ApprovalPrompt | ClarifyPrompt | SecretPrompt

const s = (v: unknown) => (typeof v === 'string' ? v : '')

export const DEFAULT_APPROVAL_CHOICES = ['once', 'session', 'always', 'deny']

export function approvalChoices(params: Record<string, unknown>): string[] {
  const raw = params.choices
  if (Array.isArray(raw) && raw.length) return raw.filter((c): c is string => typeof c === 'string')
  const choices = ['once']
  if (!params.smart_denied && params.allow_session !== false) {
    choices.push('session')
    if (params.allow_permanent !== false) choices.push('always')
  }
  return [...choices, 'deny']
}

/** Returns null for asks this client does not render (window-owned bridges etc.). */
export function promptFromRequest(req: ServerRequest): Prompt | null {
  const p = req.params
  const sessionId = s(p.session_id)
  switch (req.method) {
    case 'approval':
      return {
        kind: 'approval',
        id: req.id,
        sessionId,
        command: s(p.command),
        description: s(p.description),
        choices: approvalChoices(p),
      }
    case 'clarify': {
      const qs = Array.isArray(p.questions) ? p.questions : []
      const questions: ClarifyQuestion[] = qs.map((q: Record<string, unknown>, i: number) => ({
        qid: s(q.qid) || String(i),
        question: s(q.question),
        choices: Array.isArray(q.choices) ? q.choices.filter((c): c is string => typeof c === 'string') : [],
        multiSelect: q.multi_select === true,
      }))
      const answers: Record<string, string> = {}
      if (p.answers && typeof p.answers === 'object') {
        for (const [k, v] of Object.entries(p.answers as Record<string, unknown>)) if (typeof v === 'string') answers[k] = v
      }
      return { kind: 'clarify', id: req.id, sessionId, questions, answers }
    }
    case 'sudo':
    case 'display.install.sudo':
      return {
        kind: 'secret', id: req.id, sessionId, method: req.method,
        title: 'Sudo password', detail: s(p.command), visible: false,
      }
    case 'secret':
      return {
        kind: 'secret', id: req.id, sessionId, method: req.method,
        title: s(p.prompt) || `Value for ${s(p.env_var)}`, detail: s(p.env_var), visible: false,
      }
    case 'vault.unlock_prompt':
      return {
        kind: 'secret', id: req.id, sessionId, method: req.method,
        title: `Unlock ${s(p.display_name) || s(p.backend) || 'password manager'}`, detail: 'Master password', visible: false,
      }
    case 'vault.code':
      return {
        kind: 'secret', id: req.id, sessionId, method: req.method,
        title: 'One-time code', detail: [s(p.site), s(p.hint)].filter(Boolean).join(' — '), visible: true,
      }
    default:
      return null
  }
}

/**
 * An ask from Hermes's session gateway: an `approval.request` / `clarify.request` event, or an
 * entry of the resume snapshot's `prompts`. Same shape either way.
 */
export function promptFromShared(sessionId: string, p: Record<string, unknown>): Prompt | null {
  const id = s(p.prompt_id)
  const generation = p.execution_generation
  if (!id || !sessionId || typeof generation !== 'number') return null
  const choices = Array.isArray(p.choices) ? p.choices.filter((c): c is string => typeof c === 'string') : []
  if (p.kind === 'approval') {
    return {
      kind: 'approval', id, sessionId, generation,
      command: s(p.command), description: s(p.description),
      choices: choices.length ? choices : ['once', 'deny'],
    }
  }
  if (p.kind === 'clarify') {
    const question = s(p.question).trim()
    if (!question) return null
    return {
      kind: 'clarify', id, sessionId, generation, answers: {},
      questions: [{ qid: id, question, choices, multiSelect: p.multi_select === true }],
    }
  }
  return null
}

/** A clarify card's answers as the one string the session gateway takes. */
export function clarifyAnswerText(prompt: ClarifyPrompt, answers: Record<string, string>): string {
  if (prompt.questions.length === 1) return answers[prompt.questions[0].qid] ?? ''
  return prompt.questions
    .map((q) => (answers[q.qid] ? `${q.question}: ${answers[q.qid]}` : ''))
    .filter(Boolean)
    .join('\n')
}

/** Snapshot approval (session.resume `pending_approval`) for servers without request ids. */
export function promptFromPendingApproval(sessionId: string, pa: Record<string, unknown>): ApprovalPrompt {
  const rid = s(pa.request_id)
  return {
    kind: 'approval',
    id: rid || `legacy-${sessionId}`,
    sessionId,
    command: s(pa.command),
    description: s(pa.description),
    choices: approvalChoices(pa),
    legacy: true,
  }
}

export function choiceLabel(choice: string): string {
  switch (choice) {
    case 'once': return 'Allow once'
    case 'session': return 'Allow this session'
    case 'always': return 'Always allow'
    case 'deny': return 'Deny'
    default: return choice
  }
}

/** Insert or replace by id, so a replayed ask never shows twice. */
export function upsertPrompt(list: Prompt[], prompt: Prompt): Prompt[] {
  const i = list.findIndex((p) => p.id === prompt.id)
  if (i === -1) return [...list, prompt]
  const copy = list.slice()
  copy[i] = prompt
  return copy
}
