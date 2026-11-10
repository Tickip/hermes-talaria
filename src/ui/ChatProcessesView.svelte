<script lang="ts">
  /** The open chat's background processes, refreshed every few seconds while shown. */
  import { onMount } from 'svelte'
  import { app, type BgProcess } from './app.svelte'
  import ProcessRow from './ProcessRow.svelte'

  let procs = $state<BgProcess[] | null>(null)
  let error = $state('')
  const liveId = $derived(app.chat?.liveId ?? null)

  async function load() {
    if (!app.chat?.liveId) {
      procs = []
      return
    }
    try {
      procs = await app.chatProcesses()
      error = ''
    } catch (e) {
      if (procs === null) error = (e as Error).message || 'Could not load them'
    }
  }

  onMount(() => {
    void load()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 2500)
    return () => clearInterval(t)
  })

  const sorted = $derived([...(procs ?? [])].sort((a, b) => Number(b.status === 'running') - Number(a.status === 'running')))
</script>

<div class="list" data-testid="chat-processes">
  {#if !app.processesSupported}
    <div class="dim">This Hermes version doesn't report background processes.</div>
  {:else if procs === null && !error}
    <div class="dim"><span class="spinner"></span> Loading…</div>
  {:else if error}
    <div class="dim">{error}</div>
  {:else if sorted.length === 0}
    <div class="dim">Nothing running in the background for this chat. When Hermes starts something long-running (a dev server, a build, a watcher), it shows up here.</div>
  {:else}
    {#each sorted as p (p.session_id)}
      <ProcessRow proc={p} {liveId} onchange={load} />
    {/each}
  {/if}
  <a class="more" href="#/processes">All chats →</a>
</div>

<style>
  .list { padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 10px; }
  .dim { color: var(--text-dim); padding: 8px 0; font-size: 14px; }
  .more { font-size: 14px; }
</style>
