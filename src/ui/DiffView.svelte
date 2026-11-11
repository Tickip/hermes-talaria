<script lang="ts">
  /** One file's changes: red for removed lines, green for added, dim for unchanged context. */
  import type { FileDiff } from '../core/diff'
  import { copyText } from './format'

  let { diff }: { diff: FileDiff } = $props()
  const MAX = 400
  let all = $state(false)
  const shown = $derived(all ? diff.lines : diff.lines.slice(0, MAX))
  let copied = $state(false)

  async function copy() {
    const text = diff.lines
      .map((l) => (l.kind === 'add' ? '+' : l.kind === 'del' ? '-' : l.kind === 'hunk' ? '' : ' ') + l.text)
      .join('\n')
    copied = await copyText(text)
    setTimeout(() => (copied = false), 1500)
  }
  const base = $derived(diff.path.split('/').pop() || diff.path || 'file')
</script>

<div class="diff" data-testid="diff-view">
  <div class="file">
    <span class="fname" title={diff.path}>{base}</span>
    {#if diff.whole}<span class="whole">{diff.removed ? 'rewritten' : 'new file'}</span>{/if}
    <span class="plus">+{diff.added}</span><span class="minus">−{diff.removed}</span>
    <button class="mini" onclick={copy}>{copied ? 'Copied' : 'Copy'}</button>
  </div>
  {#if diff.path && diff.path !== base}<div class="fpath">{diff.path}</div>{/if}
  <div class="lines" role="table" aria-label={`Changes to ${base}`}>
    {#each shown as l, i (i)}
      <div class="ln {l.kind}" role="row" data-kind={l.kind}><span class="sign" aria-hidden="true">{l.kind === 'add' ? '+' : l.kind === 'del' ? '−' : ''}</span><span class="txt">{l.text || ' '}</span></div>
    {/each}
  </div>
  {#if diff.lines.length > MAX && !all}
    <button class="more" onclick={() => (all = true)}>Show all {diff.lines.length} lines</button>
  {/if}
</div>

<style>
  .diff { border: 1px solid var(--border); border-radius: 8px; overflow: hidden; background: var(--code-bg); }
  .file { display: flex; align-items: center; gap: 8px; padding: 6px 8px; border-bottom: 1px solid var(--border); font-size: 12px; }
  .fname { font-family: var(--mono); font-weight: 600; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; flex: 1; }
  .whole { color: var(--text-dim); }
  .plus { color: var(--ok); font-family: var(--mono); }
  .minus { color: var(--danger); font-family: var(--mono); }
  .mini { border: 0; background: transparent; color: var(--text-dim); font-size: 12px; padding: 2px 6px; border-radius: 6px; }
  .fpath { font-family: var(--mono); font-size: 11px; color: var(--text-faint); padding: 4px 8px 0; overflow-wrap: anywhere; }
  .lines { font-family: var(--mono); font-size: 12px; line-height: 1.45; max-height: 50vh; overflow: auto; padding: 4px 0; }
  .ln { display: flex; min-width: max-content; padding-right: 10px; }
  .sign { width: 18px; flex: none; text-align: center; user-select: none; }
  .txt { white-space: pre; }
  .ln.add { background: color-mix(in srgb, var(--ok) 16%, transparent); }
  .ln.add .sign { color: var(--ok); }
  .ln.del { background: color-mix(in srgb, var(--danger) 16%, transparent); }
  .ln.del .sign { color: var(--danger); }
  .ln.ctx .txt { color: var(--text-dim); }
  .ln.hunk { color: var(--accent); background: color-mix(in srgb, var(--accent) 8%, transparent); padding-left: 6px; }
  .more { width: 100%; border: 0; border-top: 1px solid var(--border); background: transparent; color: var(--accent); padding: 6px; font-size: 12px; }
</style>
