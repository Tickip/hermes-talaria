import { describe, expect, it } from 'vitest'
import { approvalChoices, clarifyAnswerText, promptFromRequest, promptFromShared, upsertPrompt, type ClarifyPrompt } from '../../src/core/prompts'
import { usageFromStats } from '../../src/core/gateway'

describe('prompts', () => {
  it('derives approval choices like Hermes', () => {
    expect(approvalChoices({})).toEqual(['once', 'session', 'always', 'deny'])
    expect(approvalChoices({ allow_permanent: false })).toEqual(['once', 'session', 'deny'])
    expect(approvalChoices({ smart_denied: true })).toEqual(['once', 'deny'])
    expect(approvalChoices({ choices: ['once', 'deny'] })).toEqual(['once', 'deny'])
  })
  it('normalises clarify, sudo and secret asks', () => {
    const c = promptFromRequest({ id: 'a', method: 'clarify', params: { session_id: 's', questions: [{ qid: 'q', question: 'Q?', choices: ['x'] }] } })
    expect(c).toMatchObject({ kind: 'clarify', questions: [{ qid: 'q', choices: ['x'], multiSelect: false }] })
    expect(promptFromRequest({ id: 'b', method: 'sudo', params: { session_id: 's', command: 'apt' } })).toMatchObject({ kind: 'secret', visible: false })
    expect(promptFromRequest({ id: 'c', method: 'vault.code', params: { session_id: 's' } })).toMatchObject({ kind: 'secret', visible: true })
    expect(promptFromRequest({ id: 'd', method: 'terminal.read', params: {} })).toBeNull()
  })
  it('never shows a replayed ask twice', () => {
    const p = promptFromRequest({ id: 'a', method: 'sudo', params: { session_id: 's' } })!
    expect(upsertPrompt(upsertPrompt([], p), p)).toHaveLength(1)
  })
})

describe('session gateway asks', () => {
  it('reads an approval event payload', () => {
    const p = promptFromShared('s1', { kind: 'approval', prompt_id: 'p1', execution_generation: 3, command: 'rm -rf x', description: 'delete', choices: ['once', 'deny', 'session'] })
    expect(p).toEqual({ kind: 'approval', id: 'p1', sessionId: 's1', generation: 3, command: 'rm -rf x', description: 'delete', choices: ['once', 'deny', 'session'] })
  })

  it('reads a clarify event as a one-question card', () => {
    const p = promptFromShared('s1', { kind: 'clarify', prompt_id: 'c1', execution_generation: 2, question: ' Which env? ', choices: ['a', 'b'], multi_select: true }) as ClarifyPrompt
    expect(p.questions).toEqual([{ qid: 'c1', question: 'Which env?', choices: ['a', 'b'], multiSelect: true }])
    expect(clarifyAnswerText(p, { c1: 'a, b' })).toBe('a, b')
  })

  it('ignores asks without an id or a turn number', () => {
    expect(promptFromShared('s1', { kind: 'approval', execution_generation: 1 })).toBeNull()
    expect(promptFromShared('s1', { kind: 'approval', prompt_id: 'p' })).toBeNull()
    expect(promptFromShared('', { kind: 'approval', prompt_id: 'p', execution_generation: 1 })).toBeNull()
  })

  it('maps session.stats onto the usage the app shows', () => {
    const u = usageFromStats({ input_tokens: 900, output_tokens: 100, cache_read_tokens: 100, total_tokens: 1000, api_calls: 2, context_tokens: 8000, context_length: 32000, compression_count: 1, tokens_per_s: 40 })
    expect(u).toMatchObject({ input: 900, output: 100, total: 1000, calls: 2, context_used: 8000, context_max: 32000, context_percent: 25, cache_hit_pct: 10, compressions: 1, avg_tps: 40 })
  })
})
