<script lang="ts">
  import { onMount } from 'svelte'
  import { app } from './app.svelte'
  import Login from './Login.svelte'
  import SessionList from './SessionList.svelte'
  import Chat from './Chat.svelte'

  onMount(() => {
    void app.init()
  })
</script>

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
    {#key app.chat}
      <Chat chat={app.chat} />
    {/key}
  {:else}
    <SessionList />
  {/if}
{/if}

{#if app.toast}
  <div class="toast" role="status">{app.toast}</div>
{/if}

<style>
  .center { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; padding: 24px; text-align: center; }
  .dim { color: var(--text-dim); font-size: 14px; }
</style>
