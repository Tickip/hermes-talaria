import { describe, expect, it } from 'vitest'
import { extractMedia } from '../../src/core/media'

describe('extractMedia', () => {
  it('lifts MEDIA lines out of the text', () => {
    const r = extractMedia('Here:\n\nMEDIA:/tmp/out/report.md\nMEDIA:/tmp/a.html')
    expect(r.text).toBe('Here:')
    expect(r.media.map((m) => [m.name, m.kind])).toEqual([['report.md', 'markdown'], ['a.html', 'html']])
  })
  it('handles inline directives with trailing punctuation and quotes', () => {
    const r = extractMedia('Open MEDIA:/tmp/x.png. Also MEDIA:"/tmp/my file.txt"')
    expect(r.media.map((m) => m.path)).toEqual(['/tmp/x.png', '/tmp/my file.txt'])
    expect(r.text).toBe('Open . Also')
  })
  it('ignores non-paths', () => {
    expect(extractMedia('MEDIA: hello').media).toHaveLength(0)
  })
})
