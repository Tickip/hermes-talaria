import { describe, expect, it } from 'vitest'
import { approvalChoices, promptFromRequest, upsertPrompt } from '../../src/core/prompts'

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
