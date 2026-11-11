import { describe, expect, it } from 'vitest'
import { diffTexts, diffsFor, parseUnified } from '../../src/core/diff'

describe('file-edit diffs', () => {
  it('reads the unified diff Hermes stores with a patch result', () => {
    const result = JSON.stringify({
      success: true,
      diff: '--- a/tools/merge.py\n+++ b/tools/merge.py\n@@ -10,3 +10,4 @@\n def merge(a, b):\n-    return a\n+    if b:\n+        return b\n     return a\n',
    })
    const [d] = diffsFor('patch', { path: '/repo/tools/merge.py', old_string: 'x', new_string: 'y' }, result)
    expect(d.path).toBe('/repo/tools/merge.py')
    expect(d.added).toBe(2)
    expect(d.removed).toBe(1)
    expect(d.lines[0]).toEqual({ kind: 'hunk', text: '@@ -10,3 +10,4 @@' })
  })

  it('falls back to diffing old and new text', () => {
    const d = diffTexts('a\nb\nc', 'a\nB\nc\nd', 'f.txt')
    expect(d.lines.map((l) => `${l.kind}:${l.text}`)).toEqual(['ctx:a', 'del:b', 'add:B', 'ctx:c', 'add:d'])
    expect([d.added, d.removed]).toEqual([2, 1])
  })

  it('strips terminal colours from an inline diff', () => {
    const d = parseUnified('\x1b[31m-old\x1b[0m\n\x1b[32m+new\x1b[0m', 'x.py')!
    expect(d.lines).toEqual([{ kind: 'del', text: 'old' }, { kind: 'add', text: 'new' }])
  })

  it('splits a V4A patch per file and shows a written file as additions', () => {
    const v4a = diffsFor('patch', { patch: '*** Begin Patch\n*** Update File: a.py\n@@ def f\n-x = 1\n+x = 2\n*** Add File: b.py\n+print(1)\n*** End Patch' }, undefined)
    expect(v4a.map((d) => [d.path, d.added, d.removed])).toEqual([['a.py', 1, 1], ['b.py', 1, 0]])
    const [w] = diffsFor('write_file', { path: 'n.md', content: '# Title\nbody' }, undefined)
    expect(w).toMatchObject({ path: 'n.md', added: 2, removed: 0, whole: true })
    expect(diffsFor('terminal', { command: 'ls' }, undefined)).toEqual([])
  })
})
