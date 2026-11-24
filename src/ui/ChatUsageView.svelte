<script lang="ts">
  import { onMount } from 'svelte'
  import { app, compactAt, type ChatUsage } from './app.svelte'
  import { compactNumber } from './format'

  let usage = $state<ChatUsage | null>(null)
  let error = $state('')
  let loading = $state(true)

  onMount(async () => {
    try {
      usage = await app.chatUsage()
      if (!usage) error = 'Send a message first: usage is counted once the chat is running.'
    } catch (e) {
      error = (e as Error).message || 'Could not load usage'
    } finally {
      loading = false
    }
  })

  const pct = $derived(Math.max(0, Math.min(100, usage?.context_percent ?? 0)))
  const compactTokens = $derived(usage?.context_max ? compactAt(usage.context_max, app.compression) : null)
</script>

<div class="usage" data-testid="chat-usage">
  {#if loading}
    <div class="dim"><span class="spinner"></span> Loading…</div>
  {:else if error}
    <div class="dim">{error}</div>
  {:else if usage}
    {#if usage.context_max}
      <div class="ctx">
        <div class="ctx-head">
          <span>Context in use</span>
          <span class="num" data-testid="context-percent">{pct}%</span>
        </div>
        <div class="meter" role="meter" aria-valuemin="0" aria-valuemax="100" aria-valuenow={pct} aria-label="Context in use">
          <div class="fill" class:high={pct >= 80} style:width={`${pct}%`}></div>
        </div>
        <div class="sub">
          {compactNumber(usage.context_used)} of {compactNumber(usage.context_max)} tokens{usage.context_estimated ? ' (estimated)' : ''}.
          {#if compactTokens}Hermes compacts at about {compactNumber(compactTokens)} ({Math.round((compactTokens / (usage.context_max ?? 1)) * 100)}%).{/if}
        </div>
      </div>
    {/if}

    <div class="tiles">
      <div class="tile"><div class="big">{compactNumber(usage.input)}</div><div class="lbl">tokens read</div></div>
      <div class="tile"><div class="big">{compactNumber(usage.output)}</div><div class="lbl">tokens written</div></div>
      {#if usage.reasoning}<div class="tile"><div class="big">{compactNumber(usage.reasoning)}</div><div class="lbl">of those thinking</div></div>{/if}
      <div class="tile"><div class="big">{usage.calls ?? 0}</div><div class="lbl">model calls</div></div>
      {#if usage.avg_tps}<div class="tile"><div class="big">{usage.avg_tps}</div><div class="lbl">tokens / second</div></div>{/if}
      {#if usage.avg_latency_s}<div class="tile"><div class="big">{usage.avg_latency_s}s</div><div class="lbl">per model call</div></div>{/if}
      {#if usage.cache_hit_pct}<div class="tile"><div class="big">{usage.cache_hit_pct}%</div><div class="lbl">read from cache</div></div>{/if}
      {#if usage.compressions}<div class="tile"><div class="big">{usage.compressions}</div><div class="lbl">times summarised</div></div>{/if}
    </div>
    <p class="note">
      {#if usage.model}<span class="mono">{usage.model}</span> · {/if}counted since Hermes last opened this chat, from the numbers
      your model server reports with each reply. "Read" includes the whole conversation sent again on every call.
    </p>
    <a class="more" href="#/usage">Usage per day →</a>
  {/if}
</div>

<style>
  .usage { padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 14px; }
  .dim { color: var(--text-dim); padding: 12px 0; }
  .ctx-head { display: flex; justify-content: space-between; font-weight: 500; margin-bottom: 6px; }
  .num { font-variant-numeric: tabular-nums; }
  .meter { height: 10px; border-radius: 999px; background: var(--bg-sunken); overflow: hidden; }
  .fill { height: 100%; border-radius: 999px; background: var(--accent); }
  .fill.high { background: var(--warn); }
  .sub { font-size: 13px; color: var(--text-dim); margin-top: 6px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(120px, 1fr)); gap: 8px; }
  .tile { background: var(--bg-sunken); border-radius: 12px; padding: 10px 12px; }
  .big { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .lbl { font-size: 13px; color: var(--text-dim); }
  .note { font-size: 13px; color: var(--text-dim); margin: 0; }
  .more { font-size: 14px; }
  .mono { font-family: var(--mono); font-size: 12px; }
</style>
