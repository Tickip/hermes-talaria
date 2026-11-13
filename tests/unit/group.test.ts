import { describe, expect, it } from 'vitest'
import { groupForDisplay, type Item } from '../../src/core/transcript'

const tool = (id: string, name = 'patch'): Item => ({ kind: 'tool', id, toolId: id, name, context: '', status: 'done' })
const think = (id: string, r: string): Item => ({ kind: 'assistant', id, text: '', reasoning: r, streaming: false })
const say = (id: string, t: string): Item => ({ kind: 'assistant', id, text: t, reasoning: '', streaming: false })
const user = (id: string): Item => ({ kind: 'user', id, text: 'hi' })

describe('grouping tool calls for display', () => {
  it('leaves a single call alone and groups two or more, folding thinking into the call it led to', () => {
    const items = [user('u'), think('a1', 'look first'), tool('t1'), say('s', 'Now the fix:'), think('a2', 'edit one'), tool('t2'), think('a3', 'edit two'), tool('t3'), tool('t4'), say('s2', 'Done.')]
    const blocks = groupForDisplay(items, false)
    expect(blocks.map((b) => (b.type === 'group' ? `G(${b.tools.map((t) => t.tool.id).join(',')})` : b.item.id))).toEqual(['u', 'a1', 't1', 's', 'G(t2,t3,t4)', 's2'])
    const g = blocks[4]
    expect(g.type === 'group' && g.tools.map((t) => t.thinking)).toEqual(['edit one', 'edit two', ''])
  })

  it('keeps thinking after the last call: as the live line while running, as a normal item otherwise', () => {
    const items = [tool('t1'), tool('t2'), think('a', 'next I will…')]
    const live = groupForDisplay(items, true)
    expect(live).toHaveLength(1)
    expect(live[0].type === 'group' && live[0].pendingThinking).toBe('next I will…')
    const done = groupForDisplay(items, false)
    expect(done.map((b) => (b.type === 'group' ? 'G' : b.item.id))).toEqual(['G', 'a'])
  })
})
