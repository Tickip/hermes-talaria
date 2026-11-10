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

describe('turn sync helpers', () => {
  it('inflightRemainder drops text already shown this turn', async () => {
    const { inflightRemainder } = await import('../../src/core/transcript')
    const items = fromHistory([
      { role: 'user', text: 'q' },
      { role: 'assistant', text: 'Fair hit. First, the data:' },
      { role: 'tool', name: 'terminal', context: 'python3', tool_call_id: 'a' },
    ])
    expect(inflightRemainder(items, 'Fair hit. First, the data:')).toBe('')
    expect(inflightRemainder(items, 'Fair hit. First, the data:Here it is.')).toBe('Here it is.')
    expect(inflightRemainder(items, 'Fair hit. First, the data:\n\nHere it is.').trim()).toBe('Here it is.')
    expect(inflightRemainder([{ kind: 'user', id: 'u', text: 'q' }], 'all new')).toBe('all new')
    // Same text with different spacing / extra punctuation must not come back as a duplicate.
    expect(inflightRemainder(items, 'Fair hit.  First,\nthe data:')).toBe('')
    expect(inflightRemainder(items, 'Fair  hit. First, the data:\n\nMore.').trim()).toBe('More.')
    expect(inflightRemainder(items, 'Something unrelated entirely')).toBe('')
  })

  it('replaceTail swaps only the current turn for the saved one', async () => {
    const { replaceTail } = await import('../../src/core/transcript')
    const current = fromHistory([
      { role: 'user', text: 'old q', row_id: 1 },
      { role: 'assistant', text: 'old a', row_id: 2 },
      { role: 'user', text: 'new q', row_id: 3 },
      { role: 'assistant', text: 'Fair hit.', row_id: 4 },
      { role: 'tool', name: 'terminal', context: 'x', tool_call_id: 't1' },
      { role: 'assistant', text: 'Fair hit.', row_id: 5 }, // duplicate from a bad merge
    ])
    const fresh = fromHistory([
      { role: 'user', text: 'old q', row_id: 1 },
      { role: 'assistant', text: 'old a', row_id: 2 },
      { role: 'user', text: 'new q', row_id: 3 },
      { role: 'assistant', text: 'Fair hit.', row_id: 4 },
      { role: 'tool', name: 'terminal', context: 'x', tool_call_id: 't1' },
      { role: 'assistant', text: 'Final answer.', row_id: 6 },
    ])
    const out = replaceTail(current, fresh)
    expect(out.map((i) => (i.kind === 'tool' ? 'tool' : (i as { text: string }).text))).toEqual(['old q', 'old a', 'new q', 'Fair hit.', 'tool', 'Final answer.'])
    expect(out[0].id).toBe(current[0].id)
  })
})

describe('row ids stay unique', () => {
  it('a live tool row merged with its saved twin never yields duplicate ids', async () => {
    const { uniqueIds } = await import('../../src/core/transcript')
    const t = emptyTranscript()
    addUserMessage(t, 'q')
    applyEvent(t, ev('message.delta', { text: 'Fair hit.' }))
    applyEvent(t, ev('tool.start', { tool_id: 'call_1', name: 'terminal', context: 'a' }))
    applyEvent(t, ev('reasoning.delta', { text: 'hmm' }))
    applyEvent(t, ev('tool.start', { tool_id: 'call_2', name: 'terminal', context: 'b' }))
    // A mid-turn snapshot: the saved history now has the commentary, both tools and a thinking row,
    // in a different shape than the live view.
    const fresh = fromHistory([
      { role: 'user', text: 'q', row_id: 1 },
      { role: 'assistant', text: 'Fair hit.', row_id: 2 },
      { role: 'tool', name: 'terminal', context: 'a', tool_call_id: 'call_1' },
      { role: 'assistant', text: '', reasoning: 'hmm', row_id: 3 },
      { role: 'tool', name: 'terminal', context: 'b', tool_call_id: 'call_2' },
    ])
    const merged = reconcile(t.items, fresh)
    const ids = merged.map((i) => i.id)
    expect(new Set(ids).size).toBe(ids.length)
    // A repeated tool.start for a tool already on screen updates it instead of adding a twin.
    const t2 = { ...emptyTranscript(), items: merged }
    applyEvent(t2, ev('tool.start', { tool_id: 'call_2', name: 'terminal', context: 'b' }))
    expect(t2.items.filter((i) => i.kind === 'tool')).toHaveLength(2)
    expect(uniqueIds([{ kind: 'notice', id: 'x', text: '', level: 'info' }, { kind: 'notice', id: 'x', text: '', level: 'info' }]).map((i) => i.id)).toEqual(['x', 'x~2'])
  })
})

describe('interim commentary', () => {
  it('a late interim (after tool.start, already_streamed=false) updates the streamed text instead of duplicating it', () => {
    const t = emptyTranscript()
    addUserMessage(t, 'q')
    applyEvent(t, ev('message.delta', { text: "You're right to flag it — let me check" }))
    applyEvent(t, ev('tool.start', { tool_id: 'c1', name: 'terminal', context: 'docker inspect' }))
    applyEvent(t, ev('message.interim', { text: "You're right to flag it — let me check:", already_streamed: false }))
    applyEvent(t, ev('tool.complete', { tool_id: 'c1', name: 'terminal' }))
    const texts = t.items.filter((i) => i.kind === 'assistant').map((i) => (i as { text: string }).text)
    expect(texts).toEqual(["You're right to flag it — let me check:"])
    expect(t.items.map((i) => i.kind)).toEqual(['user', 'assistant', 'tool'])
  })

  it('genuinely new commentary still appears', () => {
    const t = emptyTranscript()
    addUserMessage(t, 'q')
    applyEvent(t, ev('tool.start', { tool_id: 'c1', name: 'terminal' }))
    applyEvent(t, ev('message.interim', { text: 'Checking the logs next.', already_streamed: false }))
    expect(t.items.filter((i) => i.kind === 'assistant')).toHaveLength(1)
  })
})

describe('compaction restatement', () => {
  it('is a quiet note, not a new message, so the turn still starts at your prompt', async () => {
    const { fromHistory, lastUserIndex, stripRestated } = await import('../../src/core/transcript')
    const items = fromHistory([
      { role: 'user', text: 'Reevaluate' },
      { role: 'assistant', text: 'Looking.' },
      { role: 'user', text: '[STILL IN PROGRESS — this is the active request, restated after the compaction boundary because it was not finished yet. Continue it; do not start over.]\nReevaluate' },
      { role: 'assistant', text: 'Continuing.' },
    ] as never)
    expect(items.map((i) => i.kind)).toEqual(['user', 'assistant', 'notice', 'assistant'])
    expect(lastUserIndex(items)).toBe(0)
    expect(stripRestated('[STILL IN PROGRESS — x.]\nReevaluate')).toEqual({ text: 'Reevaluate', restated: true })
    expect(stripRestated('plain')).toEqual({ text: 'plain', restated: false })
  })
})
