<script lang="ts">
  /**
   * How full a chat's context is: a thin bar with a tick where Hermes will
   * compact, and the numbers. Amber when getting close, red once past it.
   */
  import { app, compactAt, type ContextSize } from './app.svelte'
  import { compactNumber } from './format'

  let { ctx, size = 'chip', stale = false }: { ctx: ContextSize; size?: 'chip' | 'mini'; stale?: boolean } = $props()

  const pct = $derived(Math.min(100, Math.round((ctx.used / ctx.max) * 100)))
  const at = $derived(compactAt(ctx.max, app.compression))
  const atPct = $derived(at ? Math.round((at / ctx.max) * 100) : null)
  const level = $derived(at == null ? 'ok' : ctx.used >= at ? 'over' : ctx.used >= at - ctx.max * 0.1 ? 'near' : 'ok')
  const title = $derived(
    `${ctx.used.toLocaleString()} of ${ctx.max.toLocaleString()} tokens in context (${pct}%)` +
      (at ? `. Hermes compacts at about ${at.toLocaleString()} (${atPct}%).` : '') +
      (ctx.estimated ? ' Estimated.' : ''),
  )
</script>

<span class="meter {size} {level}" class:stale title={title} aria-label={title} data-testid={size === 'chip' ? 'context-meter' : 'context-mini'}>
  <span class="bar">
    <span class="fill" style:width={`${pct}%`}></span>
    {#if atPct != null}<span class="tick" style:left={`${atPct}%`}></span>{/if}
  </span>
  {#if size === 'chip'}
    <span class="txt tok">{compactNumber(ctx.used)}/{compactNumber(ctx.max)}</span>
    <span class="txt pct">{pct}%</span>
  {:else}
    <span class="txt">{pct}%</span>
  {/if}
</span>

<style>
  .meter { display: inline-flex; align-items: center; gap: 6px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .bar { position: relative; display: inline-block; background: color-mix(in srgb, var(--text) 12%, transparent); border-radius: 999px; overflow: visible; }
  .chip .bar { width: 46px; height: 6px; }
  .mini .bar { width: 28px; height: 4px; }
  .fill { position: absolute; inset: 0 auto 0 0; border-radius: 999px; background: var(--ok); }
  .near .fill { background: var(--warn); }
  .over .fill { background: var(--danger); }
  .tick { position: absolute; top: -2px; bottom: -2px; width: 2px; margin-left: -1px; background: var(--text-dim); border-radius: 1px; }
  .txt { color: var(--text-dim); }
  .chip .txt { font-size: 12px; }
  .mini .txt { font-size: 11px; color: var(--text-faint); }
  .near .txt { color: var(--warn); }
  .over .txt { color: var(--danger); }
  .stale { opacity: .55; }
  .chip .pct { display: none; }
  /* Phones: the percentage takes less room next to the chat title. */
  @media (max-width: 520px) {
    .chip .tok { display: none; }
    .chip .pct { display: inline; }
    .chip .bar { width: 32px; }
  }
</style>
