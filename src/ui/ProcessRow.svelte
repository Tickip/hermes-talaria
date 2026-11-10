<script lang="ts">
  /** One background process: what runs, for how long, its latest output, and a Stop button. */
  import { tick } from 'svelte'
  import type { BgProcess } from './app.svelte'
  import { app } from './app.svelte'
  import { formatDuration } from './format'

  let { proc, liveId = null, onchange }: { proc: BgProcess; liveId?: string | null; onchange?: () => void } = $props()

  let confirming = $state(false)
  let stopping = $state(false)
  let open = $state(false)
  let pre = $state<HTMLPreElement | null>(null)

  const running = $derived(proc.status === 'running')
  const label = $derived(
    running
      ? 'Running'
      : proc.completion_reason === 'killed' || (proc.exit_code ?? 0) < 0
        ? 'Stopped'
        : proc.exit_code === 0
          ? 'Finished'
          : proc.exit_code != null
            ? `Failed (exit ${proc.exit_code})`
            : 'Ended',
  )
  const tone = $derived(running ? 'ok' : label.startsWith('Failed') ? 'danger' : 'dim')
  const output = $derived((proc.output_tail ?? proc.output_preview ?? '').trimEnd())

  // Keep the newest output in view while it is open.
  $effect(() => {
    void output
    if (open && pre) void tick().then(() => pre && (pre.scrollTop = pre.scrollHeight))
  })

  async function stop() {
    if (!liveId) return
    if (!confirming) {
      confirming = true
      setTimeout(() => (confirming = false), 4000)
      return
    }
    confirming = false
    stopping = true
    try {
      await app.killProcess(liveId, proc.session_id)
      app.flash('Stopped')
      onchange?.()
    } catch (e) {
      app.flash((e as Error).message || 'Could not stop it')
    } finally {
      stopping = false
    }
  }
</script>

<div class="proc" data-testid="process-row">
  <div class="head">
    <span class="state {tone}"><span class="dot"></span>{label}</span>
    {#if proc.uptime_seconds}<span class="meta">{running ? 'for ' : 'ran '}{formatDuration(proc.uptime_seconds)}</span>{/if}
    {#if running && liveId}
      <button class="stop" class:confirm={confirming} disabled={stopping} onclick={stop} data-testid="process-stop">
        {stopping ? 'Stopping…' : confirming ? 'Tap again to stop' : 'Stop'}
      </button>
    {/if}
  </div>
  <code class="cmd">{proc.command}</code>
  {#if proc.cwd || proc.pid}
    <div class="meta">{proc.cwd ?? ''}{proc.cwd && proc.pid ? ' · ' : ''}{proc.pid ? `pid ${proc.pid}` : ''}</div>
  {/if}
  {#if output}
    <details bind:open>
      <summary>Output</summary>
      <pre bind:this={pre} data-testid="process-output">{output}</pre>
    </details>
  {/if}
</div>

<style>
  .proc { border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; background: var(--bg-raised); display: flex; flex-direction: column; gap: 6px; }
  .head { display: flex; align-items: center; gap: 8px; min-height: 32px; }
  .state { display: inline-flex; align-items: center; gap: 6px; font-size: 13px; font-weight: 600; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: currentColor; }
  .state.ok { color: var(--ok); }
  .state.danger { color: var(--danger); }
  .state.dim { color: var(--text-dim); }
  .meta { font-size: 12px; color: var(--text-dim); overflow-wrap: anywhere; }
  .stop { margin-left: auto; border: 1px solid color-mix(in srgb, var(--danger) 50%, var(--border)); color: var(--danger); background: transparent; border-radius: 8px; padding: 4px 12px; min-height: 32px; font-size: 13px; }
  .stop.confirm { background: var(--danger); color: var(--bg); border-color: transparent; font-weight: 600; }
  .cmd { font-family: var(--mono); font-size: 13px; overflow-wrap: anywhere; white-space: pre-wrap; }
  summary { font-size: 13px; color: var(--text-dim); cursor: pointer; padding: 2px 0; }
  pre { margin: 6px 0 0; max-height: 40vh; overflow: auto; background: var(--bg-sunken); border-radius: 8px; padding: 8px 10px; font-family: var(--mono); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
</style>
