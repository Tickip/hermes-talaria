<script lang="ts">
  import { app, type ChatState } from './app.svelte'
  import Transcript from './Transcript.svelte'
  import PromptCard from './PromptCard.svelte'
  import Composer from './Composer.svelte'
  import Sheet from './Sheet.svelte'
  import ModelPicker from './ModelPicker.svelte'
  import ChatActions from './ChatActions.svelte'

  let { chat }: { chat: ChatState } = $props()
  let menuOpen = $state(false)
  let sheet = $state<'model' | 'actions' | null>(null)
  let pinRequest = $state(0)

  const myPrompts = $derived(app.prompts.filter((p) => chat.liveId && p.sessionId === chat.liveId))
  const otherWaiting = $derived(
    app.waitingStoredIds().filter((id) => id !== chat.storedId && app.liveFor(id)?.id !== chat.liveId),
  )
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  <div class="title">
    {chat.title || 'Chat'}
    {#if app.profile}<span class="profile-sub">{app.profileLabel()}</span>{/if}
  </div>
  <button class="icon-btn" aria-label="View options" aria-expanded={menuOpen} onclick={() => (menuOpen = !menuOpen)}>⋮</button>
</header>

{#if menuOpen}
  <div class="menu" role="menu">
    <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'model' }} data-testid="model-button">
      🧠 Model: <span class="mono">{chat.info.model || 'default'}</span>{#if chat.info.reasoning} · {chat.info.reasoning}{/if}
    </button>
    <label><input type="checkbox" checked={app.settings.showThinking} onchange={(e) => app.setSetting('showThinking', e.currentTarget.checked)} /> Show thinking</label>
    <label><input type="checkbox" checked={app.settings.showTools} onchange={(e) => app.setSetting('showTools', e.currentTarget.checked)} /> Show tool calls</label>
    {#if chat.storedId}
      <button class="menu-item" onclick={() => { menuOpen = false; sheet = 'actions' }}>✏️ Rename or delete chat</button>
    {/if}
  </div>
{/if}

{#if sheet === 'model'}
  <Sheet title="Model & reasoning" onclose={() => (sheet = null)}>
    <ModelPicker onclose={() => (sheet = null)} />
  </Sheet>
{:else if sheet === 'actions' && chat.storedId}
  <Sheet title={chat.title || 'Chat'} onclose={() => (sheet = null)}>
    <ChatActions storedId={chat.storedId} title={chat.title} onclose={() => (sheet = null)} />
  </Sheet>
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
    items={chat.transcript.items}
    loading={chat.loading}
    running={chat.transcript.running}
    status={chat.transcript.status}
    {pinRequest}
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
  .mono { font-family: var(--mono); font-size: 13px; }
  .wrap { flex: 1; min-height: 0; position: relative; display: flex; flex-direction: column; }
  .error { margin: 12px; padding: 12px; border-radius: 12px; background: color-mix(in srgb, var(--danger) 14%, var(--bg-raised)); display: flex; align-items: center; justify-content: space-between; gap: 12px; }
  .dock { padding: 8px 8px 0; max-height: 60dvh; overflow-y: auto; width: 100%; max-width: 860px; margin: 0 auto; }
  .more { font-size: 13px; color: var(--warn); padding: 0 4px 6px; }
</style>
