<script lang="ts">
  import type { ToolItem } from '../core/transcript'
  import { formatDuration } from './format'

  let { tool }: { tool: ToolItem } = $props()
  let open = $state(false)

  const argsText = $derived(tool.args && Object.keys(tool.args).length ? JSON.stringify(tool.args, null, 2) : '')
</script>

<div class="tool" class:error={tool.status === 'error'} data-testid="tool-row">
  <button class="head" onclick={() => (open = !open)} aria-expanded={open}>
    <span class="state">
      {#if tool.status === 'running'}<span class="spinner"></span>{:else if tool.status === 'error'}✗{:else}✓{/if}
    </span>
    <span class="name">{tool.name}</span>
    <span class="ctx">{tool.summary || tool.context}</span>
    {#if tool.durationS != null}<span class="dur">{formatDuration(tool.durationS)}</span>{/if}
    <span class="chev">{open ? '▾' : '▸'}</span>
  </button>
  {#if open}
    <div class="body">
      {#if tool.context}<div class="label">Call</div><pre>{tool.context}</pre>{/if}
      {#if argsText}<div class="label">Arguments</div><pre>{argsText}</pre>{/if}
      {#if tool.result}<div class="label">Output</div><pre>{tool.result}</pre>{/if}
      {#if !tool.context && !argsText && !tool.result}<div class="label">No details</div>{/if}
    </div>
  {/if}
</div>

<style>
  .tool { border: 1px solid var(--border); border-radius: 10px; background: var(--bg-sunken); font-size: 13px; }
  .tool.error { border-color: color-mix(in srgb, var(--danger) 50%, var(--border)); }
  .head { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; padding: 8px 10px; min-height: 40px; text-align: left; }
  .state { width: 16px; text-align: center; color: var(--ok); }
  .error .state { color: var(--danger); }
  .name { font-family: var(--mono); font-weight: 600; white-space: nowrap; }
  .ctx { flex: 1; min-width: 0; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dur { color: var(--text-faint); font-size: 12px; }
  .chev { color: var(--text-faint); }
  .body { padding: 0 10px 10px; }
  .label { color: var(--text-faint); font-size: 12px; margin: 6px 0 4px; }
  pre { margin: 0; padding: 8px; background: var(--code-bg); border-radius: 6px; font-family: var(--mono); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow-y: auto; }
</style>
