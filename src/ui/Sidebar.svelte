<script lang="ts">
  /** The chat list beside the open chat (wide screens) or slid over it (phones). */
  import { app } from './app.svelte'
  import { relativeTime } from './format'
  import ContextMeter from './ContextMeter.svelte'

  let { overlay = false }: { overlay?: boolean } = $props()
  let query = $state('')
  const rows = $derived(app.chatRows(query))
  const activeId = $derived(app.route.view === 'chat' ? app.route.storedId : undefined)
</script>

<aside class="side" class:overlay data-testid="sidebar" aria-label="Chats">
  <div class="side-head">
    <span class="side-title">Chats</span>
    {#if app.profile}<span class="side-profile">{app.profileLabel()}</span>{/if}
    <button class="icon-btn" aria-label="New chat" title="New chat" onclick={() => app.navigate('#/new')} data-testid="side-new">＋</button>
    <button class="icon-btn" aria-label="Hide chat list" title="Hide chat list" onclick={() => app.toggleSidebar(false)} data-testid="side-hide">«</button>
  </div>
  <div class="side-search">
    <input type="search" placeholder="Search chats" bind:value={query} aria-label="Search chat list" />
  </div>
  <nav class="side-list">
    {#if !app.sessionsLoaded}
      <div class="side-empty"><span class="spinner"></span></div>
    {:else if rows.length === 0}
      <div class="side-empty">{query ? 'No chats match.' : 'No chats yet.'}</div>
    {/if}
    {#each rows as row (row.id)}
      <a
        class="side-row"
        class:active={row.id === activeId}
        aria-current={row.id === activeId ? 'page' : undefined}
        href={`#/s/${encodeURIComponent(row.id)}`}
        data-testid="side-row"
        onclick={(e) => {
          // Tapping the chat that is already open reloads it.
          if (row.id === activeId) { e.preventDefault(); app.reloadChat(); app.toggleSidebar(app.wide ? true : false) }
        }}
      >
        <span class="side-name" class:unread={row.unread && row.id !== activeId}>{#if row.unread && row.id !== activeId}<span class="udot" aria-label="Unread" data-testid="unread-dot"></span>{/if}{#if row.pinned}<span class="pin">📌</span>{/if}{row.title || row.preview || 'Untitled chat'}</span>
        <span class="side-meta">
          {#if row.live?.status === 'waiting'}
            <span class="badge waiting">Needs you</span>
          {:else if row.live?.status === 'working' || row.live?.status === 'starting'}
            <span class="dot" title="Working" aria-label="Working"></span>
          {/if}
          <span class="time">{relativeTime(row.sortKey)}</span>
          {#if app.context[row.id]}<ContextMeter ctx={app.context[row.id]} size="mini" stale={!row.live} />{/if}
        </span>
      </a>
    {/each}
  </nav>
</aside>

<style>
  .side { width: 300px; flex: none; display: flex; flex-direction: column; min-height: 0; border-right: 1px solid var(--border); background: var(--bg-sunken); }
  .side.overlay { position: fixed; top: 0; bottom: 0; left: 0; z-index: 40; width: min(320px, 86vw); box-shadow: 8px 0 28px rgba(0,0,0,.4); padding-top: env(safe-area-inset-top); animation: slide-in .16s ease-out; }
  @keyframes slide-in { from { transform: translateX(-100%); } to { transform: none; } }
  .side-head { display: flex; align-items: center; gap: 2px; padding: 6px 4px 6px 14px; min-height: 56px; border-bottom: 1px solid var(--border); }
  .side-title { font-weight: 600; }
  .side-profile { flex: 1; min-width: 0; font-size: 12px; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; padding-left: 6px; }
  .side-title + .icon-btn { margin-left: auto; }
  .side-search { padding: 8px 10px; }
  .side-search input { width: 100%; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; min-height: 38px; font-size: 16px; }
  .side-list { flex: 1; overflow-y: auto; padding: 2px 6px 16px; overscroll-behavior: contain; }
  .side-empty { padding: 24px 8px; text-align: center; color: var(--text-dim); font-size: 14px; }
  .side-row { display: flex; flex-direction: column; gap: 2px; padding: 8px 10px; border-radius: 10px; color: inherit; text-decoration: none; }
  .side-row:hover { background: var(--bg-raised); }
  .side-row.active { background: color-mix(in srgb, var(--accent) 18%, var(--bg-raised)); }
  .side-name { font-size: 14px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .side-meta { display: flex; align-items: center; gap: 6px; }
  .pin { font-size: 11px; margin-right: 4px; }
  .side-name.unread { font-weight: 700; }
  .udot { display: inline-block; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); margin-right: 6px; vertical-align: 1px; }
  .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--ok); }
  .time { font-size: 12px; color: var(--text-faint); white-space: nowrap; }
</style>
