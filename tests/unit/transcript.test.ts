import { describe, expect, it } from 'vitest'
import { addUserMessage, applyEvent, emptyTranscript, fromHistory, reconcile } from '../../src/core/transcript'

const ev = (type: string, payload: Record<string, unknown> = {}) => ({ type, session_id: 's1', payload })

describe('transcript', () => {
  it('streams deltas into one assistant row and finalises on complete', () => {
    const t = emptyTranscript()
    addUserMessage(t, 'hi')
    applyEvent(t, ev('message.start'))
    applyEvent(t, ev('message.delta', { text: 'Hel' }))
    applyEvent(t, ev('message.delta', { text: 'lo' }))
    expect(t.items).toHaveLength(2)
    expect(t.items[1]).toMatchObject({ kind: 'assistant', text: 'Hello', streaming: true })
    const r = applyEvent(t, ev('message.complete', { text: 'Hello!' }))
    expect(r.needsSnapshot).toBe(true)
    expect(t.items[1]).toMatchObject({ text: 'Hello!', streaming: false })
    expect(t.running).toBe(false)
  })

  it('splits text around tool calls', () => {
    const t = emptyTranscript()
    applyEvent(t, ev('message.delta', { text: 'Let me check.' }))
    applyEvent(t, ev('tool.start', { tool_id: 'x', name: 'terminal', context: 'ls' }))
    applyEvent(t, ev('tool.complete', { tool_id: 'x', name: 'terminal', summary: 'ok', duration_s: 1 }))
    applyEvent(t, ev('message.delta', { text: 'Done' }))
    applyEvent(t, ev('message.complete', { text: 'Done.' }))
    expect(t.items.map((i) => i.kind)).toEqual(['assistant', 'tool', 'assistant'])
    expect(t.items[0]).toMatchObject({ text: 'Let me check.', streaming: false })
    expect(t.items[1]).toMatchObject({ status: 'done', summary: 'ok' })
    expect(t.items[2]).toMatchObject({ text: 'Done.' })
  })

  it('keeps reasoning separate from text', () => {
    const t = emptyTranscript()
    applyEvent(t, ev('reasoning.delta', { text: 'hmm' }))
    applyEvent(t, ev('message.delta', { text: 'answer' }))
    expect(t.items[0]).toMatchObject({ reasoning: 'hmm', text: 'answer' })
  })

  it('reports errors as notices', () => {
    const t = emptyTranscript()
    applyEvent(t, ev('message.complete', { text: '', status: 'error', error: 'model down' }))
    expect(t.items.at(-1)).toMatchObject({ kind: 'notice', level: 'error', text: 'model down' })
  })

  it('maps history roles', () => {
    const items = fromHistory([
      { role: 'user', text: 'q', row_id: 1 },
      { role: 'assistant', text: 'a', reasoning: 'r', row_id: 2 },
      { role: 'tool', name: 'read_file', context: 'x.py', tool_call_id: 'c1' },
      { role: 'assistant', text: '  ', row_id: 3 },
    ])
    expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'tool'])
    expect(items[1]).toMatchObject({ reasoning: 'r' })
  })

  it('reconcile keeps ids of unchanged rows so the DOM (and scroll) stays put', () => {
    const t = emptyTranscript()
    addUserMessage(t, 'hello', ['blob:x'])
    applyEvent(t, ev('message.delta', { text: 'hi' }))
    applyEvent(t, ev('message.complete', { text: 'hi' }))
    const before = t.items.map((i) => i.id)
    const fresh = fromHistory([
      { role: 'user', text: 'hello', row_id: 10 },
      { role: 'assistant', text: 'hi', row_id: 11 },
    ])
    const merged = reconcile(t.items, fresh)
    expect(merged.map((i) => i.id)).toEqual(before)
    expect(merged[0]).toMatchObject({ images: ['blob:x'] })
  })
})

describe('file references in user messages', () => {
  it('become file labels', async () => {
    const { splitFileRefs } = await import('../../src/core/transcript')
    expect(splitFileRefs('@file:/home/u/uploads/notes.txt\n\nread this')).toEqual({ text: 'read this', files: ['notes.txt'] })
    expect(splitFileRefs('@file:"/tmp/my file.md" and @file:/a/b.py')).toEqual({ text: 'and', files: ['my file.md', 'b.py'] })
    expect(splitFileRefs('email me at a@file:x')).toEqual({ text: 'email me at a@file:x', files: [] })
    const items = fromHistory([{ role: 'user', text: '@file:/x/report.csv\n\nsummarize', row_id: 1 }])
    expect(items[0]).toMatchObject({ text: 'summarize', files: ['report.csv'] })
  })
})
