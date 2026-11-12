<script lang="ts">
  /** Chats hidden from the list. Open one to read it, or put it back in the list. */
  import { onMount } from 'svelte'
  import { app } from './app.svelte'
  import { listArchivedSessions, type StoredSessionRow } from '../core/api'
  import { relativeTime } from './format'

  let rows = $state<StoredSessionRow[] | null>(null)
  let error = $state('')
  let busy = $state<Record<string, boolean>>({})

  async function load() {
    try {
      rows = await listArchivedSessions(app.profile)
      error = ''
    } catch (e) {
      error = (e as Error).message || 'Could not load archived chats'
    }
  }
  onMount(() => void load())

  async function restore(id: string) {
    busy[id] = true
    try {
      await app.archiveChat(id, false)
      rows = (rows ?? []).filter((r) => r.id !== id)
    } catch (e) {
      app.flash((e as Error).message || 'Could not restore it')
    } finally {
      delete busy[id]
    }
  }
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  <div class="title">Archived chats</div>
</header>

<div class="list" data-testid="archived-page">
  {#if rows === null && !error}
    <div class="empty"><span class="spinner"></span></div>
  {:else if error}
    <div class="empty">{error}</div>
  {:else if rows && rows.length === 0}
    <div class="empty">No archived chats. Archive one from its ⋯ menu to tidy the list; it stays readable here.</div>
  {:else if rows}
    {#each rows as r (r.id)}
      <div class="row" data-testid="archived-row">
        <a class="row-link" href={`#/s/${encodeURIComponent(r.id)}`}>
          <span class="name">{r.title || r.preview || 'Untitled chat'}</span>
          <span class="time">{relativeTime(Number(r.last_active || r.started_at || 0))}</span>
        </a>
        <button class="btn" disabled={busy[r.id]} onclick={() => restore(r.id)} data-testid="unarchive">Restore</button>
      </div>
    {/each}
  {/if}
</div>

<style>
  .list { flex: 1; overflow-y: auto; padding: 4px 0 32px; }
  .empty { padding: 32px 16px; text-align: center; color: var(--text-dim); }
  .row { display: flex; align-items: center; gap: 8px; padding: 6px 12px 6px 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
  .row-link { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 2px; padding: 8px 8px 8px 16px; color: inherit; text-decoration: none; }
  .name { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .time { font-size: 12px; color: var(--text-faint); }
  .btn { min-height: 36px; padding: 6px 12px; font-size: 14px; }
</style>
