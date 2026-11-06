<script lang="ts">
  import { app } from './app.svelte'
  import { relativeTime } from './format'

  let query = $state('')
  let menuOpen = $state(false)

  const rows = $derived.by(() => {
    const q = query.trim().toLowerCase()
    const list = app.sessions.map((s) => {
      const live = app.liveFor(s.id)
      return { ...s, live, sortKey: Math.max(s.startedAt, live?.lastActive ?? 0) }
    })
    // Live sessions that are not in the stored list yet (just created elsewhere).
    for (const l of Object.values(app.live)) {
      if (!list.some((r) => r.id === l.sessionKey)) {
        list.push({ id: l.sessionKey, title: l.title, preview: '', startedAt: l.lastActive, messageCount: 0, source: '', live: l, sortKey: l.lastActive })
      }
    }
    const filtered = q ? list.filter((r) => (r.title + ' ' + r.preview).toLowerCase().includes(q)) : list
    return filtered.sort((a, b) => {
      const wa = a.live?.status === 'waiting' ? 1 : 0
      const wb = b.live?.status === 'waiting' ? 1 : 0
      return wb - wa || b.sortKey - a.sortKey
    })
  })

  const waitingCount = $derived(Object.values(app.live).filter((l) => l.status === 'waiting').length)
</script>

<header class="topbar">
  <img src="./icon.svg" alt="" width="28" height="28" class="logo" />
  <div class="title">Chats</div>
  <button class="icon-btn" aria-label="Refresh" onclick={() => { void app.refreshSessions(); void app.refreshActive() }}>↻</button>
  <button class="icon-btn" aria-label="Menu" onclick={() => (menuOpen = !menuOpen)}>⋮</button>
</header>
{#if menuOpen}
  <div class="menu">
    <button class="btn" onclick={() => { menuOpen = false; void app.logout() }}>Sign out</button>
  </div>
{/if}

{#if waitingCount > 0}
  <div class="banner" role="status">⚠️ Hermes is waiting for you in {waitingCount} {waitingCount === 1 ? 'chat' : 'chats'}</div>
{/if}

<div class="search">
  <input type="search" placeholder="Search chats" bind:value={query} aria-label="Search chats" />
</div>

<div class="list">
  {#if !app.sessionsLoaded}
    <div class="empty"><span class="spinner"></span></div>
  {:else if app.sessionsError && app.sessions.length === 0}
    <div class="empty">{app.sessionsError}</div>
  {:else if rows.length === 0}
    <div class="empty">{query ? 'No chats match.' : 'No chats yet.'}</div>
  {/if}
  {#each rows as row (row.id)}
    <a class="row" href={`#/s/${encodeURIComponent(row.id)}`} data-testid="session-row">
      <div class="row-main">
        <div class="row-title">{row.title || row.preview || 'Untitled chat'}</div>
        {#if row.title && row.preview}<div class="row-preview">{row.preview}</div>{/if}
      </div>
      <div class="row-side">
        {#if row.live?.status === 'waiting'}
          <span class="badge waiting">Needs you</span>
        {:else if row.live?.status === 'working' || row.live?.status === 'starting'}
          <span class="badge working">Working</span>
        {/if}
        <span class="time">{relativeTime(row.sortKey)}</span>
      </div>
    </a>
  {/each}
</div>

<button class="fab btn primary" onclick={() => app.navigate('#/new')}>＋ New chat</button>

<style>
  .logo { margin-left: 8px; }
  .menu { display: flex; justify-content: flex-end; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .search { padding: 10px 12px 6px; }
  .search input { width: 100%; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; min-height: 44px; font-size: 16px; }
  .list { flex: 1; overflow-y: auto; padding: 4px 0 96px; }
  .empty { padding: 32px 16px; text-align: center; color: var(--text-dim); }
  .row { display: flex; gap: 10px; align-items: center; padding: 12px 16px; color: inherit; text-decoration: none; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
  .row:active { background: var(--bg-raised); }
  .row-main { flex: 1; min-width: 0; }
  .row-title { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row-preview { font-size: 14px; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
  .row-side { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  .time { font-size: 12px; color: var(--text-faint); white-space: nowrap; }
  .fab { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); border-radius: 999px; padding: 12px 20px; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
</style>
