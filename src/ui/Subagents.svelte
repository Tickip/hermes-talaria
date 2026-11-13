<script lang="ts">
  /**
   * The subagents a delegate call started: one line each (status, goal, what
   * it's doing now), expandable for its summary, changed files, its own chat
   * and a Stop button.
   */
  import type { SubagentInfo } from '../core/transcript'
  import { app } from './app.svelte'

  let { subagents }: { subagents: SubagentInfo[] } = $props()
  let open = $state<Record<string, boolean>>({})
  let stopping = $state<Record<string, boolean>>({})
  let confirm = $state<string | null>(null)

  let now = $state(Date.now())
  $effect(() => {
    if (!subagents.some((s) => s.status === 'running')) return
    const t = setInterval(() => (now = Date.now()), 1000)
    return () => clearInterval(t)
  })
  function elapsed(s: SubagentInfo): string {
    const sec = s.durationS ?? Math.max(0, (now - s.startedAt) / 1000)
    if (sec < 60) return `${Math.round(sec)}s`
    if (sec < 3600) return `${Math.floor(sec / 60)}m ${Math.round(sec % 60)}s`
    return `${Math.floor(sec / 3600)}h ${Math.round((sec % 3600) / 60)}m`
  }
  const label = { running: 'Running', done: 'Done', failed: 'Failed', stopped: 'Stopped' } as const

  async function stop(s: SubagentInfo) {
    if (confirm !== s.id) {
      confirm = s.id
      setTimeout(() => confirm === s.id && (confirm = null), 4000)
      return
    }
    confirm = null
    stopping[s.id] = true
    try {
      await app.stopSubagent(s.id)
      app.flash('Stopping that subagent')
    } catch (e) {
      app.flash((e as Error).message || 'Could not stop it')
    } finally {
      delete stopping[s.id]
    }
  }
</script>

<div class="subs" data-testid="subagents">
  {#each subagents as s (s.id)}
    <div class="sub {s.status}" data-testid="subagent">
      <button class="line" onclick={() => (open[s.id] = !open[s.id])} aria-expanded={!!open[s.id]}>
        <span class="dot" aria-hidden="true">{#if s.status === 'running'}<span class="spinner"></span>{:else if s.status === 'done'}✓{:else if s.status === 'failed'}✗{:else}■{/if}</span>
        <span class="main">
          <span class="goal">{#if s.taskCount > 1}<span class="idx">{s.taskIndex + 1}/{s.taskCount}</span>{/if}{s.goal || 'Subagent'}</span>
          <span class="now" data-testid="subagent-now">
            {#if s.status === 'running'}{s.current || 'working'}{:else}{label[s.status] + (s.summary ? ` · ${s.summary.split('\n')[0]}` : '')}{/if}
          </span>
        </span>
        <span class="meta">{elapsed(s) + (s.toolCount ? ` · ${s.toolCount} ${s.toolCount === 1 ? 'tool' : 'tools'}` : '')}</span>
      </button>
      {#if open[s.id]}
        <div class="detail" data-testid="subagent-detail">
          {#if s.model}<div class="row"><span class="k">Model</span><span class="mono">{s.model}</span></div>{/if}
          {#if s.summary}<div class="summary">{s.summary}</div>{/if}
          {#if s.filesWritten?.length}
            <div class="k">Changed files</div>
            <ul class="files">{#each s.filesWritten as f (f)}<li class="mono">{f}</li>{/each}</ul>
          {/if}
          <div class="acts">
            {#if s.childSessionId}
              <a class="act" href={`#/s/${encodeURIComponent(s.childSessionId)}`} data-testid="subagent-open">Open its chat</a>
            {/if}
            {#if s.status === 'running'}
              <button class="act danger" class:sure={confirm === s.id} disabled={stopping[s.id]} onclick={() => stop(s)} data-testid="subagent-stop">
                {stopping[s.id] ? 'Stopping…' : confirm === s.id ? 'Tap again to stop it' : 'Stop this subagent'}
              </button>
            {/if}
          </div>
        </div>
      {/if}
    </div>
  {/each}
</div>

<style>
  .subs { display: flex; flex-direction: column; border-top: 1px solid var(--border); }
  .sub + .sub { border-top: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
  .line { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; padding: 7px 10px; text-align: left; min-height: 44px; }
  .dot { width: 16px; flex: none; text-align: center; color: var(--text-dim); font-size: 12px; }
  .done .dot { color: var(--ok); }
  .failed .dot { color: var(--danger); }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
  .goal { font-size: 13px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .idx { font-family: var(--mono); font-size: 11px; color: var(--text-faint); margin-right: 6px; }
  .now { font-size: 12px; color: var(--text-dim); font-family: var(--mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .failed .now { color: var(--danger); }
  .meta { font-size: 11px; color: var(--text-faint); white-space: nowrap; font-variant-numeric: tabular-nums; }
  .detail { padding: 0 10px 10px 34px; display: flex; flex-direction: column; gap: 6px; font-size: 13px; }
  .row { display: flex; gap: 8px; }
  .k { color: var(--text-faint); font-size: 12px; }
  .mono { font-family: var(--mono); font-size: 12px; overflow-wrap: anywhere; }
  .summary { white-space: pre-wrap; overflow-wrap: anywhere; max-height: 30vh; overflow-y: auto; background: var(--code-bg); border-radius: 6px; padding: 6px 8px; }
  .files { margin: 0; padding-left: 16px; }
  .acts { display: flex; gap: 8px; flex-wrap: wrap; }
  .act { border: 1px solid var(--border); background: var(--bg); border-radius: 8px; padding: 5px 10px; font-size: 13px; color: var(--text); text-decoration: none; min-height: 32px; display: inline-flex; align-items: center; }
  .act.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 50%, var(--border)); }
  .act.danger.sure { background: var(--danger); color: var(--bg); border-color: transparent; font-weight: 600; }
</style>
