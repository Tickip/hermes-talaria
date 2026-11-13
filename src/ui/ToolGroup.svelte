<script lang="ts">
  /**
   * Two or more tool calls in a row, in one card. Rows get slimmer as the card
   * fills (down to a floor), then the card just grows. The thinking before each
   * call is folded into its row (💭). From 5 calls, a summary line on top.
   */
  import type { GroupedTool } from '../core/transcript'
  import { diffsFor, isEditTool } from '../core/diff'
  import { app } from './app.svelte'
  import ToolRow from './ToolRow.svelte'

  let { tools, pendingThinking = '' }: { tools: GroupedTool[]; pendingThinking?: string } = $props()

  const rowHeight = $derived(tools.length <= 2 ? 38 : tools.length <= 4 ? 32 : 28)

  const summary = $derived.by(() => {
    if (tools.length < 5) return null
    const byName = new Map<string, number>()
    for (const t of tools) byName.set(t.tool.name, (byName.get(t.tool.name) ?? 0) + 1)
    const names = [...byName.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3).map(([n, c]) => `${c} ${n}`)
    let added = 0
    let removed = 0
    const files = new Set<string>()
    for (const t of tools) {
      if (!isEditTool(t.tool.name)) continue
      for (const d of diffsFor(t.tool.name, t.tool.args, t.tool.output, t.tool.inlineDiff)) {
        added += d.added
        removed += d.removed
        if (d.path) files.add(d.path.split('/').pop() || d.path)
      }
    }
    return { names, added, removed, files: [...files] }
  })
</script>

<div class="group" data-testid="tool-group">
  {#if summary}
    <div class="ghead" data-testid="tool-group-summary">
      <b>{tools.length} tool calls</b>
      <span>· {summary.names.join(' · ')}</span>
      {#if summary.added || summary.removed}
        <span>· <span class="plus">+{summary.added}</span> <span class="minus">−{summary.removed}</span>{summary.files.length === 1 ? ` in ${summary.files[0]}` : summary.files.length > 1 ? ` across ${summary.files.length} files` : ''}</span>
      {/if}
    </div>
  {/if}
  {#each tools as t (t.tool.id)}
    <ToolRow tool={t.tool} compact {rowHeight} thinking={t.thinking} />
  {/each}
  {#if pendingThinking.trim() && app.settings.showThinking}
    <div class="pending" style:min-height={`${rowHeight}px`} data-testid="tool-group-thinking"><span class="spinner"></span> 💭 thinking…</div>
  {/if}
</div>

<style>
  .group { border: 1px solid var(--border); border-radius: 10px; background: var(--bg-sunken); overflow: hidden; min-width: 0; }
  .group > :global(.tool + .tool), .group > :global(.tool + .pending) { border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
  .group > :global(.ghead + .tool) { border-top: 0; }
  .ghead { display: flex; flex-wrap: wrap; align-items: center; gap: 4px 6px; padding: 6px 10px; font-size: 12px; color: var(--text-faint); border-bottom: 1px solid var(--border); }
  .ghead b { color: var(--text-dim); font-weight: 600; }
  .plus { color: var(--ok); font-family: var(--mono); }
  .minus { color: var(--danger); font-family: var(--mono); }
  .pending { display: flex; align-items: center; gap: 8px; padding: 0 10px; font-size: 12px; color: var(--text-faint); font-style: italic; }
</style>
