<script lang="ts">
  import { app } from './app.svelte'
  import { relativeTime } from './format'
  import { searchChats, type ChatSearchHit } from '../core/api'
  import ContextMeter from './ContextMeter.svelte'
  import Sheet from './Sheet.svelte'
  import ChatActions from './ChatActions.svelte'

  let query = $state('')
  let actionsFor = $state<{ id: string; title: string } | null>(null)
  let menuOpen = $state(false)
  let profileOpen = $state(false)

  const rows = $derived(app.chatRows(query))

  // ── search inside every chat's messages (Hermes's full-text index) ──
  let hits = $state<ChatSearchHit[]>([])
  let searchingText = $state(false)
  let searchError = $state('')
  let searchSeq = 0
  $effect(() => {
    const q = query.trim()
    const profile = app.profile
    const seq = ++searchSeq
    hits = []
    searchError = ''
    if (q.length < 2) {
      searchingText = false
      return
    }
    searchingText = true
    const t = setTimeout(() => {
      searchChats(q, profile)
        .then((r) => {
          if (seq === searchSeq) hits = r
        })
        .catch((e) => {
          if (seq === searchSeq) searchError = (e as Error).message || 'Search failed'
        })
        .finally(() => {
          if (seq === searchSeq) searchingText = false
        })
    }, 300)
    return () => clearTimeout(t)
  })
  /** Snippet as text parts; Hermes marks the match with >>> <<<. */
  function parts(snippet: string): { text: string; hit: boolean }[] {
    const out: { text: string; hit: boolean }[] = []
    const re = />>>([\s\S]*?)<<</g
    let last = 0
    for (const m of snippet.matchAll(re)) {
      if (m.index! > last) out.push({ text: snippet.slice(last, m.index), hit: false })
      out.push({ text: m[1], hit: true })
      last = m.index! + m[0].length
    }
    if (last < snippet.length) out.push({ text: snippet.slice(last), hit: false })
    return out
  }
  function openHit(h: ChatSearchHit) {
    app.pendingChatSearch = query.trim()
    app.navigate(`#/s/${encodeURIComponent(h.id)}`)
  }
  const titleOf = (h: ChatSearchHit) => h.title || app.sessions.find((x) => x.id === h.id)?.title || app.sessions.find((x) => x.id === h.id)?.preview || 'Untitled chat'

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
    <button class="btn" onclick={() => { menuOpen = false; app.navigate('#/archived') }} data-testid="archived-link">🗄 Archived chats</button>
    <button class="btn" onclick={() => { menuOpen = false; void app.logout() }}>Sign out</button>
    <span class="version" data-testid="app-version">Talaria v{__TALARIA_VERSION__}</span>
  </div>
{/if}

{#if waitingCount > 0}
  <div class="banner" role="status">⚠️ Hermes is waiting for you in {waitingCount} {waitingCount === 1 ? 'chat' : 'chats'}</div>
{/if}

<div class="search">
  <input type="search" placeholder="Search chats and messages" bind:value={query} aria-label="Search chats" />
</div>

<div class="list">
  {#if !app.sessionsLoaded}
    <div class="empty"><span class="spinner"></span></div>
  {:else if app.sessionsError && app.sessions.length === 0}
    <div class="empty">{app.sessionsError}</div>
  {:else if rows.length === 0 && !query.trim()}
    <div class="empty">No chats yet.</div>
  {:else if rows.length === 0 && query.trim().length < 2}
    <div class="empty">No chat names match.</div>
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
        {#if app.context[row.id]}<ContextMeter ctx={app.context[row.id]} size="mini" stale={!row.live} />{/if}
      </div>
    </a>
      <button
        class="more"
        aria-label={`Options for ${row.title || 'chat'}`}
        data-testid="row-menu"
        onclick={(e) => { e.preventDefault(); e.stopPropagation(); actionsFor = { id: row.id, title: row.title || row.preview } }}>⋯</button>
    </div>
  {/each}

  {#if query.trim().length >= 2}
    <div class="section" data-testid="message-results">
      <div class="section-head">In messages {#if searchingText}<span class="spinner"></span>{/if}</div>
      {#if searchError}
        <div class="empty small">{searchError}</div>
      {:else if !searchingText && hits.length === 0}
        <div class="empty small">No messages contain “{query.trim()}”.</div>
      {/if}
      {#each hits as h (h.id)}
        <button class="hit" onclick={() => openHit(h)} data-testid="message-hit">
          <span class="hit-top"><span class="hit-title">{titleOf(h)}</span><span class="time">{relativeTime(h.lastActive)}</span></span>
          <span class="snippet">{#each parts(h.snippet) as part, i (i)}{#if part.hit}<mark>{part.text}</mark>{:else}{part.text}{/if}{/each}</span>
        </button>
      {/each}
    </div>
  {/if}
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
  .section { padding: 12px 0 0; }
  .section-head { display: flex; align-items: center; gap: 8px; padding: 6px 16px; font-size: 12px; text-transform: uppercase; letter-spacing: .06em; color: var(--text-faint); }
  .empty.small { padding: 8px 16px 16px; font-size: 14px; text-align: left; }
  .hit { display: flex; flex-direction: column; gap: 3px; width: 100%; text-align: left; border: 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); background: transparent; padding: 10px 16px; }
  .hit:active { background: var(--bg-raised); }
  .hit-top { display: flex; justify-content: space-between; gap: 10px; }
  .hit-title { font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .snippet { font-size: 14px; color: var(--text-dim); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 3; line-clamp: 3; -webkit-box-orient: vertical; overflow: hidden; }
  mark { background: color-mix(in srgb, var(--accent) 30%, transparent); color: var(--text); border-radius: 3px; padding: 0 1px; }
  .version { align-self: center; font-size: 12px; color: var(--text-faint); padding: 0 4px; }
  .fab { position: fixed; right: 16px; bottom: calc(16px + env(safe-area-inset-bottom)); border-radius: 999px; padding: 12px 20px; box-shadow: 0 6px 20px rgba(0,0,0,.35); }
</style>
