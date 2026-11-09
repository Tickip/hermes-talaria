<script lang="ts">
  import { app, APPROVAL_MODES } from './app.svelte'

  let loading = $state(true)
  let error = $state('')
  let mode = $state('')

  $effect(() => {
    app
      .loadApprovalMode()
      .then((m) => (mode = m))
      .catch((e) => (error = (e as Error).message))
      .finally(() => (loading = false))
  })

  async function choose(value: string) {
    error = ''
    try {
      await app.setApprovalMode(value)
      mode = value
    } catch (e) {
      error = (e as Error).message
    }
  }

  async function toggleChat(e: Event) {
    const on = (e.currentTarget as HTMLInputElement).checked
    error = ''
    try {
      await app.setChatYolo(on)
    } catch (err) {
      error = (err as Error).message
      ;(e.currentTarget as HTMLInputElement).checked = !on
    }
  }
</script>

<div class="section">
  <div class="label">This chat</div>
  <label class="toggle">
    <input type="checkbox" checked={app.chat?.info.yolo ?? false} onchange={toggleChat} data-testid="chat-yolo" />
    <span>
      <span class="title">Skip approvals in this chat</span>
      <span class="detail">Only this conversation; other chats keep asking.</span>
    </span>
  </label>
</div>

<div class="section">
  <div class="label">Default for {app.profileLabel()}</div>
  {#if loading}
    <div class="msg"><span class="spinner"></span></div>
  {:else}
    {#each APPROVAL_MODES as m (m.value)}
      <button class="mode" class:on={mode === m.value} onclick={() => choose(m.value)} aria-pressed={mode === m.value}>
        <span class="title">{m.label}</span>
        <span class="detail">{m.detail}</span>
      </button>
    {/each}
  {/if}
</div>
{#if error}<p class="error">{error}</p>{/if}

<style>
  .section { padding: 6px 16px 10px; }
  .label { font-size: 13px; color: var(--text-dim); margin-bottom: 8px; }
  .toggle { display: flex; gap: 12px; align-items: flex-start; min-height: 44px; }
  .toggle input { width: 22px; height: 22px; margin-top: 2px; flex: none; }
  .mode { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; width: 100%; text-align: left; border: 1px solid var(--border); background: var(--bg); border-radius: 12px; padding: 10px 12px; margin-bottom: 8px; min-height: 52px; }
  .mode.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 14%, var(--bg)); }
  .title { font-weight: 500; display: block; }
  .detail { font-size: 13px; color: var(--text-dim); display: block; }
  .msg { padding: 12px; text-align: center; }
  .error { color: var(--danger); font-size: 14px; padding: 0 16px; }
</style>
