<script lang="ts">
  /** Everything Hermes runs in the background, grouped by the chat that started it. */
  import { onMount } from 'svelte'
  import { app, type BgProcess, type ChatProcesses } from './app.svelte'
  import ProcessRow from './ProcessRow.svelte'

  let chats = $state<ChatProcesses[] | null>(null)
  let other = $state<BgProcess[]>([])
  let error = $state('')
  let busy = false
  let confirmAll = $state(false)
  let stoppingAll = $state(false)
  let showFinished = $state(false)

  async function load() {
    if (busy) return
    busy = true
    try {
      const r = await app.allProcesses()
      chats = r.chats
      other = r.other
      error = ''
    } catch (e) {
      if (chats === null) error = (e as Error).message || 'Could not load them'
    } finally {
      busy = false
    }
  }

  onMount(() => {
    void load()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 4000)
    return () => clearInterval(t)
  })

  const isRunning = (p: BgProcess) => p.status === 'running'
  const runningCount = $derived(
    (chats ?? []).reduce((n, c) => n + c.processes.filter(isRunning).length, 0) + other.filter(isRunning).length,
  )
  const finishedCount = $derived(
    (chats ?? []).reduce((n, c) => n + c.processes.filter((p) => !isRunning(p)).length, 0) + other.filter((p) => !isRunning(p)).length,
  )
  const visibleChats = $derived(
    (chats ?? [])
      .map((c) => ({ ...c, processes: [...c.processes].filter((p) => showFinished || isRunning(p)).sort((a, b) => Number(isRunning(b)) - Number(isRunning(a))) }))
      .filter((c) => c.processes.length),
  )
  const visibleOther = $derived(other.filter((p) => showFinished || isRunning(p)))

  async function stopAll() {
    if (!confirmAll) {
      confirmAll = true
      setTimeout(() => (confirmAll = false), 4000)
      return
    }
    confirmAll = false
    stoppingAll = true
    try {
      const n = await app.stopAllProcesses()
      app.flash(n === 1 ? 'Stopped 1 process' : `Stopped ${n} processes`)
      await load()
    } catch (e) {
      app.flash((e as Error).message || 'Could not stop them')
    } finally {
      stoppingAll = false
    }
  }
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  <div class="title">Background processes</div>
  <button class="icon-btn" aria-label="Refresh" onclick={() => void load()}>↻</button>
</header>

<div class="page" data-testid="processes-page">
  {#if !app.processesSupported}
    <div class="dim">This Hermes version doesn't report background processes.</div>
  {:else if chats === null && !error}
    <div class="dim"><span class="spinner"></span> Loading…</div>
  {:else if error}
    <div class="dim">{error}</div>
  {:else}
    <div class="summary">
      <span data-testid="processes-running">{runningCount === 0 ? 'Nothing running' : runningCount === 1 ? '1 running' : `${runningCount} running`}</span>
      {#if finishedCount}
        <label class="toggle"><input type="checkbox" bind:checked={showFinished} /> Show {finishedCount} finished</label>
      {/if}
      {#if runningCount > 0}
        <button class="stop-all" class:confirm={confirmAll} disabled={stoppingAll} onclick={stopAll} data-testid="stop-all">
          {stoppingAll ? 'Stopping…' : confirmAll ? 'Tap again to stop all' : 'Stop all'}
        </button>
      {/if}
    </div>

    {#if visibleChats.length === 0 && visibleOther.length === 0}
      <div class="dim">When Hermes starts something long-running in a chat (a dev server, a build, a watcher), it shows up here and you can stop it.</div>
    {/if}

    {#each visibleChats as c (c.liveId)}
      <section>
        <a class="chat" href={`#/s/${encodeURIComponent(c.storedId)}`}>{c.title} →</a>
        {#each c.processes as p (p.session_id)}
          <ProcessRow proc={p} liveId={c.liveId} onchange={load} />
        {/each}
      </section>
    {/each}

    {#if visibleOther.length}
      <section>
        <div class="chat static">Not tied to an open chat</div>
        <p class="hint">Started by a chat that is closed now. Only "Stop all" can stop these from here.</p>
        {#each visibleOther as p (p.session_id)}
          <ProcessRow proc={p} />
        {/each}
      </section>
    {/if}
  {/if}
</div>

<style>
  .page { flex: 1; overflow-y: auto; padding: 12px 12px 32px; display: flex; flex-direction: column; gap: 14px; max-width: 860px; width: 100%; margin: 0 auto; }
  .dim { color: var(--text-dim); padding: 8px 4px; font-size: 14px; }
  .summary { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; font-weight: 600; padding: 0 4px; }
  .toggle { display: inline-flex; align-items: center; gap: 6px; font-weight: 400; font-size: 14px; color: var(--text-dim); }
  .stop-all { margin-left: auto; border: 1px solid color-mix(in srgb, var(--danger) 50%, var(--border)); color: var(--danger); background: transparent; border-radius: 10px; padding: 6px 14px; min-height: 36px; font-size: 14px; }
  .stop-all.confirm { background: var(--danger); color: var(--bg); border-color: transparent; font-weight: 600; }
  section { display: flex; flex-direction: column; gap: 8px; }
  .chat { font-weight: 600; font-size: 15px; color: var(--text); text-decoration: none; padding: 0 4px; }
  .chat.static { color: var(--text-dim); }
  .hint { margin: -4px 4px 0; font-size: 13px; color: var(--text-dim); }
</style>
