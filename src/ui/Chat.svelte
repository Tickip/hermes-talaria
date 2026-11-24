<script lang="ts">
  import { app, type ChatState } from './app.svelte'
  import { untrack } from 'svelte'
  import Transcript from './Transcript.svelte'
  import PromptCard from './PromptCard.svelte'
  import Composer from './Composer.svelte'
  import Sheet from './Sheet.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import ChatActions from './ChatActions.svelte'
  import Approvals from './Approvals.svelte'
  import ChatUsageView from './ChatUsageView.svelte'
  import ChatProcessesView from './ChatProcessesView.svelte'
  import ContextMeter from './ContextMeter.svelte'
  import { withReviews, type Item } from '../core/transcript'

  let { chat }: { chat: ChatState } = $props()
  let menuOpen = $state(false)
  let sheet = $state<'model' | 'actions' | 'approvals' | 'usage' | 'processes' | 'queued' | null>(null)
  let sendingNow = $state(false)
  async function sendNow() {
    sendingNow = true
    try {
      await app.sendQueuedNow()
      sheet = null
      pinRequest++
    } catch (e) {
      app.flash((e as Error).message || 'Could not send it')
    } finally {
      sendingNow = false
    }
  }

  // ── search inside this chat ──
  let searching = $state(false)
  let query = $state('')
  let hitIndex = $state(0)
  let focus = $state<{ id: string; seq: number } | null>(null)
  let searchInput = $state<HTMLInputElement | null>(null)

  function searchable(i: Item): string {
    if (i.kind === 'user') return i.text
    if (i.kind === 'assistant') return i.text
    if (i.kind === 'tool') return `${i.name} ${i.context}`
    return i.text
  }
  const hits = $derived.by(() => {
    const q = query.trim().toLowerCase()
    if (!q) return [] as string[]
    return chat.transcript.items.filter((i) => searchable(i).toLowerCase().includes(q)).map((i) => i.id)
  })
  function show(index: number) {
    if (!hits.length) return
    hitIndex = ((index % hits.length) + hits.length) % hits.length
    focus = { id: hits[hitIndex], seq: (focus?.seq ?? 0) + 1 }
  }
  $effect(() => {
    // New query: jump to the newest match. Only the query text drives this
    // (new messages arriving must not move the reader's search position).
    void query
    untrack(() => {
      if (hits.length) show(hits.length - 1)
      else focus = null
    })
  })
  function openSearch() {
    menuOpen = false
    searching = true
    queueMicrotask(() => searchInput?.focus())
  }
  // Opened from a search across chats: look for the same words in this chat.
  $effect(() => {
    const q = app.pendingChatSearch
    if (q === null || chat.loading) return
    untrack(() => {
      app.pendingChatSearch = null
      searching = true
      query = q
    })
  })
  function closeSearch() {
    searching = false
    query = ''
    focus = null
  }
  let pinRequest = $state(0)
  const shownItems = $derived(withReviews(chat.transcript.items, chat.storedId ? (app.reviews[chat.storedId] ?? []) : []))

  // "running 42 min" on the waiting-job notice, updated every half minute.
  let now = $state(Date.now())
  $effect(() => {
    const t = setInterval(() => (now = Date.now()), 30_000)
    return () => clearInterval(t)
  })
  function ago(startedAt: number): string {
    const m = Math.max(0, Math.round((now - startedAt) / 60_000))
    if (m < 1) return 'under a minute'
    if (m < 90) return `${m} min`
    return `${(m / 60).toFixed(1)} h`
  }

  // ── quote a selection ──
  let selection = $state('')
  let clearTimer: ReturnType<typeof setTimeout> | null = null
  function onSelection() {
    const sel = document.getSelection()
    const text = sel?.toString().trim() ?? ''
    const node = sel?.anchorNode
    const el = node ? (node.nodeType === 1 ? (node as Element) : node.parentElement) : null
    const inChat = !!el?.closest('[data-testid=transcript] .row')
    if (text && inChat) {
      if (clearTimer) clearTimeout(clearTimer)
      clearTimer = null
      selection = text.slice(0, 4000)
    } else if (selection && !clearTimer) {
      // Let a tap on the Quote button land before it disappears (tapping can clear the selection first).
      clearTimer = setTimeout(() => {
        selection = ''
        clearTimer = null
      }, 600)
    }
  }
  $effect(() => {
    document.addEventListener('selectionchange', onSelection)
    return () => document.removeEventListener('selectionchange', onSelection)
  })
  function quote() {
    if (!selection) return
    app.quoteDraft = selection
    selection = ''
    document.getSelection()?.removeAllRanges()
  }

  const myPrompts = $derived(app.prompts.filter((p) => chat.liveId && p.sessionId === chat.liveId))
  const otherWaiting = $derived(
    app.waitingStoredIds().filter((id) => id !== chat.storedId && app.liveFor(id)?.id !== chat.liveId),
  )
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  {#if !(app.wide && app.settings.sidebar)}
    <button class="icon-btn" aria-label="Show chat list" title="Show chat list" onclick={() => app.toggleSidebar(true)} data-testid="side-show">☰</button>
  {/if}
  <div class="title">
    {chat.title || 'Chat'}
    {#if app.profile}<span class="profile-sub">{app.profileLabel()}</span>{/if}
  </div>
  {#if chat.storedId && app.context[chat.storedId]}
    <button class="ctx-btn" onclick={() => (sheet = 'usage')} aria-label="Context in use">
      <ContextMeter ctx={app.context[chat.storedId]} />
    </button>
  {/if}
  {#if chat.runningProcs > 0}
    <button class="procs-chip" onclick={() => (sheet = 'processes')} aria-label={`${chat.runningProcs} running in the background`} data-testid="procs-chip">
      ⚙️ {chat.runningProcs}
    </button>
  {/if}
  <button class="icon-btn" aria-label="Search in chat" onclick={() => (searching ? closeSearch() : openSearch())}>🔍</button>
  <button class="icon-btn" aria-label="View options" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>⋮</button>
</header>

{#if menuOpen}
  <div class="menu" role="menu">
    <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'model' }} data-testid="model-button">
      🧠 Model: <span class="mono">{chat.info.model || 'default'}</span>{#if chat.info.reasoning} · {chat.info.reasoning}{/if}
    </button>
    <label><input type="checkbox" checked={app.settings.showThinking} onchange={(e) => app.setSetting('showThinking', e.currentTarget.checked)} /> Show thinking</label>
    <label><input type="checkbox" checked={app.settings.showTools} onchange={(e) => app.setSetting('showTools', e.currentTarget.checked)} /> Show tool calls</label>
    <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'approvals' }} data-testid="approvals-button">
      🛡 Approvals{#if chat.info.yolo} · <span class="warn">skipped in this chat</span>{:else if chat.info.approvalMode} · {chat.info.approvalMode}{/if}
    </button>
    <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'usage' }} data-testid="usage-button">📊 Usage and context</button>
    {#if app.processesSupported}
      <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'processes' }} data-testid="processes-button">
        ⚙️ Background processes{#if chat.runningProcs} · {chat.runningProcs} running{/if}
      </button>
    {/if}
    {#if chat.storedId}
      <button class="menu-item" onclick={() => { menuOpen = false; app.reloadChat() }} data-testid="reload-chat">🔄 Reload chat</button>
      <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'actions' }}>✏️ Rename, pin or delete chat</button>
    {/if}
  </div>
{/if}

{#if sheet === 'model'}
  <Sheet title="Model & reasoning" onclose={() => (sheet = null)}>
    <ModelPicker onclose={() => (sheet = null)} />
  </Sheet>
{:else if sheet === 'queued'}
  <Sheet title="Send it now?" onclose={() => (sheet = null)}>
    <div class="qsheet" data-testid="queued-sheet">
      <p>
        Hermes can't take a single message back out of its queue, so sending now <b>stops what it is doing</b> and then
        sends {chat.queued.length > 1 ? `your ${chat.queued.length} queued messages together` : 'your message'} straight away.
        Work already done stays in the chat.
      </p>
      <button class="btn primary" disabled={sendingNow} onclick={sendNow} data-testid="send-queued-now">
        {sendingNow ? 'Stopping and sending…' : 'Stop and send now'}
      </button>
      <button class="btn" disabled={sendingNow} onclick={() => (sheet = null)}>Keep it queued</button>
    </div>
  </Sheet>
{:else if sheet === 'processes'}
  <Sheet title="Background processes" onclose={() => (sheet = null)}>
    <ChatProcessesView />
  </Sheet>
{:else if sheet === 'usage'}
  <Sheet title="Usage" onclose={() => (sheet = null)}>
    <ChatUsageView />
  </Sheet>
{:else if sheet === 'approvals'}
  <Sheet title="Approvals" onclose={() => (sheet = null)}>
    <Approvals />
  </Sheet>
{:else if sheet === 'actions' && chat.storedId}
  <Sheet title={chat.title || 'Chat'} onclose={() => (sheet = null)}>
    <ChatActions storedId={chat.storedId} title={chat.title} onclose={() => (sheet = null)} />
  </Sheet>
{/if}

{#if searching}
  <div class="searchbar" data-testid="search-bar">
    <input
      bind:this={searchInput}
      bind:value={query}
      type="search"
      placeholder="Search this chat"
      aria-label="Search this chat"
      onkeydown={(e) => { if (e.key === 'Enter') show(hitIndex - 1); if (e.key === 'Escape') closeSearch() }}
    />
    <span class="count" data-testid="search-count">{query.trim() ? (hits.length ? `${hitIndex + 1}/${hits.length}` : '0') : ''}</span>
    <button class="icon-btn" aria-label="Previous match" disabled={!hits.length} onclick={() => show(hitIndex - 1)}>↑</button>
    <button class="icon-btn" aria-label="Next match" disabled={!hits.length} onclick={() => show(hitIndex + 1)}>↓</button>
    <button class="icon-btn" aria-label="Close search" onclick={closeSearch}>✕</button>
  </div>
{/if}

{#each app.notices as n (n.key)}
  <div class="hnotice" class:warn={n.level === 'warn' || n.level === 'warning'} class:err={n.level === 'error'} role="status" data-testid="hermes-notice">
    <span>{n.text}</span>
    <button class="icon-btn small" aria-label="Dismiss" onclick={() => (app.notices = app.notices.filter((x) => x.key !== n.key))}>✕</button>
  </div>
{/each}

{#if chat.waitingJobs.length && !chat.transcript.running}
  <button class="banner job" onclick={() => (sheet = 'processes')} data-testid="waiting-job">
    <span class="job-text">
      ⏳ Hermes will pick this chat back up when {chat.waitingJobs.length === 1 ? 'this job finishes' : `these ${chat.waitingJobs.length} jobs finish`}:
      <code>{chat.waitingJobs[0].command}</code>
      <span class="job-dim">· running {ago(chat.waitingJobs[0].startedAt)}</span>
    </span>
  </button>
{/if}

{#if otherWaiting.length}
  <button class="banner" onclick={() => app.navigate(`#/s/${encodeURIComponent(otherWaiting[0])}`)} data-testid="other-waiting">
    ⚠️ Hermes is waiting for you in {otherWaiting.length === 1 ? 'another chat' : `${otherWaiting.length} other chats`} →
  </button>
{/if}

<div class="wrap">
  {#if chat.error}
    <div class="error">
      {chat.error}
      <button class="btn" onclick={() => void app.join(false)}>Retry</button>
    </div>
  {/if}
  <Transcript
    items={shownItems}
    loading={chat.loading}
    running={chat.transcript.running}
    status={chat.transcript.status}
    {pinRequest}
    queued={chat.queued}
    {focus}
    onqueuedtap={() => (sheet = 'queued')}
  />
</div>

{#if myPrompts.length}
  <div class="dock" data-testid="prompt-dock">
    {#if myPrompts.length > 1}<div class="more">{myPrompts.length} things need your answer</div>{/if}
    {#key myPrompts[0].id}
      <PromptCard prompt={myPrompts[0]} />
    {/key}
  </div>
{/if}

{#if selection}
  <div class="quote-bar">
    <button class="quote-btn" onpointerdown={(e) => e.preventDefault()} onclick={quote} data-testid="quote-selection">❝ Quote selection</button>
  </div>
{/if}

<Composer
  running={chat.transcript.running}
  draftKey={chat.storedId ?? `new:${app.profile ?? ''}`}
  onsent={() => pinRequest++}
/>

<style>
  .profile-sub { display: block; font-size: 12px; font-weight: 400; color: var(--text-dim); }
  .menu { display: flex; flex-direction: column; gap: 4px; padding: 6px 16px 10px; border-bottom: 1px solid var(--border); }
  .menu label { display: flex; align-items: center; gap: 10px; min-height: 40px; }
  .menu input { width: 20px; height: 20px; }
  .menu-item { text-align: left; border: 0; background: transparent; min-height: 40px; padding: 0; font-size: 15px; color: var(--text); overflow-wrap: anywhere; }
  .warn { color: var(--warn); }
  .ctx-btn { border: 0; background: transparent; padding: 6px 4px; min-height: 40px; border-radius: 8px; flex: none; }
  .hnotice { display: flex; align-items: center; gap: 8px; margin: 8px 12px 0; padding: 6px 6px 6px 12px; border-radius: 10px; background: var(--bg-raised); border: 1px solid var(--border); font-size: 14px; color: var(--text-dim); }
  .hnotice span { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .hnotice.warn { color: var(--warn); border-color: color-mix(in srgb, var(--warn) 40%, transparent); }
  .hnotice.err { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 40%, transparent); }
  .icon-btn.small { min-width: 32px; min-height: 32px; font-size: 14px; }
  .banner.job { background: color-mix(in srgb, var(--accent) 12%, var(--bg-raised)); border-color: color-mix(in srgb, var(--accent) 40%, transparent); font-size: 14px; }
  .job-text { min-width: 0; overflow-wrap: anywhere; }
  .job-text code { font-family: var(--mono); font-size: 13px; }
  .job-dim { color: var(--text-dim); white-space: nowrap; }
  .quote-bar { display: flex; justify-content: center; padding: 6px 8px 0; }
  .quote-btn { border: 1px solid var(--border); background: var(--bg-raised); color: var(--text); border-radius: 999px; padding: 8px 16px; min-height: 40px; font-size: 14px; box-shadow: 0 4px 14px rgba(0,0,0,.25); }
  .qsheet { padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 10px; }
  .qsheet p { margin: 0; color: var(--text-dim); font-size: 14px; line-height: 1.45; }
  .qsheet b { color: var(--text); }
  .procs-chip { border: 1px solid color-mix(in srgb, var(--ok) 45%, var(--border)); background: color-mix(in srgb, var(--ok) 12%, transparent); color: var(--text); border-radius: 999px; padding: 4px 10px; min-height: 32px; font-size: 13px; white-space: nowrap; }
  .searchbar { display: flex; align-items: center; gap: 2px; padding: 6px 4px 6px 12px; border-bottom: 1px solid var(--border); }
  .searchbar input { flex: 1; min-width: 0; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; font-size: 16px; }
  .count { font-size: 13px; color: var(--text-dim); min-width: 40px; text-align: center; }
  .mono { font-family: var(--mono); font-size: 13px; }
  .wrap { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
  .error { margin: 12px; padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--danger) 14%, var(--bg-raised)); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .dock { padding: 8px 8px 0; max-height: 60dvh; overflow-y: auto; width: 100%; max-width: 860px; margin: 0 auto; }
  .more { font-size: 13px; color: var(--warn); padding: 0 4px 6px; }
</style>
