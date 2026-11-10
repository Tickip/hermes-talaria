<script lang="ts">
  import { app } from './app.svelte'
  import { relativeTime } from './format'
  import Sheet from './Sheet.svelte'
  import ChatActions from './ChatActions.svelte'

  let query = $state('')
  let actionsFor = $state<{ id: string; title: string } | null>(null)
  let menuOpen = $state(false)
  let profileOpen = $state(false)

  const rows = $derived(app.chatRows(query))

  const waitingCount = $derived(Object.values(app.live).filter((l) => l.status === 'waiting').length)
</script>

<header class="topbar">
  <img src="./icon.svg" alt="" width="28" height="28" class="logo" />
  <div class="title">Chats</div>
  <button class="profile-chip" onclick={() => (profileOpen = !profileOpen)} aria-expanded={profileOpen} data-testid="profile-button">
    {app.profileLabel()} ▾
  </button>
  <button class="icon-btn" aria-label="Refresh" onclick={() => { void app.refreshSessions(); void app.refreshActive() }}>↻</button>
  <button class="icon-btn" aria-label="Menu" onclick={() => (menuOpen = !menuOpen)}>⋮</button>
</header>
{#if profileOpen}
  <div class="profiles" role="listbox" aria-label="Profile" data-testid="profile-list">
    <button class="profile-row" class:active={!app.profile} role="option" aria-selected={!app.profile}
      onclick={() => { profileOpen = false; app.setProfile(null) }}>
      <span class="pname">Dashboard profile</span>
      <span class="pmeta">whatever the dashboard was started with</span>
    </button>
    {#each app.profiles as p (p.name)}
      <button class="profile-row" class:active={app.profile === p.name} role="option" aria-selected={app.profile === p.name}
        onclick={() => { profileOpen = false; app.setProfile(p.name) }}>
        <span class="pname">{p.displayName}{p.isDefault ? ' (default)' : ''}</span>
        {#if p.model}<span class="pmeta">{p.model}</span>{/if}
      </button>
    {/each}
    {#if app.profiles.length === 0}<div class="pmeta pad">No other profiles found.</div>{/if}
  </div>
{/if}
{#if menuOpen}
  <div class="menu">
    <button class="btn" onclick={() => { menuOpen = false; app.navigate('#/usage') }} data-testid="usage-link">📊 Usage</button>
    <button class="btn" onclick={() => { menuOpen = false; app.navigate('#/processes') }} data-testid="processes-link">⚙️ Processes</button>
    <button class="btn" onclick={() => { menuOpen = false; app.navigate('#/jobs') }} data-testid="jobs-link">⏰ Scheduled jobs</button>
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
    <div class="row" data-testid="session-row">
    <a class="row-link" href={`#/s/${encodeURIComponent(row.id)}`}>
      <div class="row-main">
        <div class="row-title" class:unread={row.unread}>{#if row.unread}<span class="dot" aria-label="Unread" data-testid="unread-dot"></span>{/if}{#if row.pinned}<span class="pin" aria-label="Pinned">📌</span>{/if}{row.title || row.preview || 'Untitled chat'}</div>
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
      <button
        class="more"
        aria-label={`Options for ${row.title || 'chat'}`}
        data-testid="row-menu"
        onclick={(e) => { e.preventDefault(); e.stopPropagation(); actionsFor = { id: row.id, title: row.title || row.preview } }}>⋯</button>
    </div>
  {/each}
</div>

{#if actionsFor}
  <Sheet title={actionsFor.title || 'Chat'} onclose={() => (actionsFor = null)}>
    <ChatActions storedId={actionsFor.id} title={actionsFor.title} onclose={() => (actionsFor = null)} />
  </Sheet>
{/if}

<button class="fab btn primary" onclick={() => app.navigate('#/new')}>＋ New chat</button>

<style>
  .logo { margin-left: 8px; }
  .profile-chip { border: 1px solid var(--border); background: var(--bg-raised); border-radius: 999px; padding: 6px 12px; min-height: 36px; font-size: 13px; max-width: 45vw; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; color: var(--text); }
  .profiles { border-bottom: 1px solid var(--border); padding: 4px 0; background: var(--bg-raised); }
  .profile-row { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; border: 0; background: transparent; padding: 10px 16px; text-align: left; min-height: 48px; }
  .profile-row.active { background: color-mix(in srgb, var(--accent) 15%, transparent); }
  .pname { font-weight: 500; }
  .pmeta { font-size: 12px; color: var(--text-dim); }
  .pad { padding: 10px 16px; }
  .menu { display: flex; justify-content: flex-end; flex-wrap: wrap; gap: 8px; padding: 8px 12px; border-bottom: 1px solid var(--border); }
  .search { padding: 10px 12px 6px; }
  .search input { width: 100%; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; min-height: 44px; font-size: 16px; }
  .list { flex: 1; overflow-y: auto; padding: 4px 0 96px; }
  .empty { padding: 32px 16px; text-align: center; color: var(--text-dim); }
  .row { display: flex; align-items: center; padding-right: 8px; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
  .row-link { flex: 1; min-width: 0; display: flex; gap: 10px; align-items: center; padding: 12px 8px 12px 16px; color: inherit; text-decoration: none; }
  .row-link:active { background: var(--bg-raised); }
  .row-main { flex: 1; min-width: 0; }
  .row-title { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .row-preview { font-size: 14px; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; margin-top: 2px; }
  .row-side { display: flex; flex-direction: column; align-items: flex-end; gap: 4px; }
  .more { border: 0; background: transparent; color: var(--text-faint); font-size: 20px; min-width: 40px; min-height: 44px; }
  .pin { font-size: 12px; margin-right: 4px; }
  .row-title.unread { font-weight: 700; }
  .dot { display: inline-block; width: 9px; height: 9px; border-radius: 50%; background: var(--accent); margin-right: 7px; vertical-align: 1px; }
  .time { font-size: 12px; color: var(--text-faint); white-space: nowrap; }
  .fab { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); border-radius: 999px; padding: 12px 20px; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
</style>
