<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './app.svelte'
  import Login from './Login.svelte'
  import SessionList from './SessionList.svelte'
  import Chat from './Chat.svelte'
  import Sidebar from './Sidebar.svelte'
  import Usage from './Usage.svelte'
  import Processes from './Processes.svelte'
  import Jobs from './Jobs.svelte'
  import Archived from './Archived.svelte'
  import ShareSheet from './ShareSheet.svelte'

  onMount(() => {
    void app.init()
  })

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape' && app.drawerOpen) app.toggleSidebar(false)
    // Ctrl/Cmd+B shows or hides the chat list.
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b' && app.route.view === 'chat') {
      e.preventDefault()
      app.toggleSidebar()
    }
  }
</script>

<svelte:window onkeydown={onKey} />

{#if app.auth === 'checking'}
  <div class="center"><span class="spinner"></span></div>
{:else if app.auth === 'error'}
  <div class="center">
    <p>Can't reach Hermes.</p>
    <p class="dim">{app.authError}</p>
    <button class="btn" onclick={() => location.reload()}>Retry</button>
  </div>
{:else if app.auth === 'signed-out'}
  <Login />
{:else}
  {#if app.conn !== 'open'}
    <div class="conn-bar" role="status">
      {app.conn === 'connecting' ? 'Connecting to Hermes…' : 'Reconnecting to Hermes…'}
    </div>
  {/if}
  {#if app.route.view === 'chat' && app.chat}
    <div class="shell">
      {#if app.wide && app.settings.sidebar}<Sidebar />{/if}
      <div class="main">
        {#key app.chat}
          <Chat chat={app.chat} />
        {/key}
      </div>
    </div>
    {#if !app.wide && app.drawerOpen}
      <button class="scrim" aria-label="Close chat list" onclick={() => app.toggleSidebar(false)}></button>
      <Sidebar overlay />
    {/if}
  {:else if app.route.view === 'usage'}
    <Usage />
  {:else if app.route.view === 'processes'}
    <Processes />
  {:else if app.route.view === 'jobs'}
    <Jobs />
  {:else if app.route.view === 'archived'}
    <Archived />
  {:else}
    <SessionList />
  {/if}
{/if}

{#if app.auth === 'signed-in' && app.pendingShare}
  <ShareSheet share={app.pendingShare} />
{/if}

{#if app.toast}
  <div class="toast" role="status">{app.toast}</div>
{/if}

<style>
  .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; }
  .shell { flex: 1; min-height: 0; display: flex; }
  .main { flex: 1; min-width: 0; display: flex; flex-direction: column; position: relative; }
  .scrim { position: fixed; inset: 0; z-index: 39; border: 0; padding: 0; background: rgba(0,0,0,.45); }
  .dim { color: var(--text-dim); font-size: 14px; }
</style>
