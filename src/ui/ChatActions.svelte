<script lang="ts">
  /** Rename / delete for one chat, shown in a sheet. Used from the list and the chat menu. */
  import { app } from './app.svelte'

  let { storedId, title, onclose }: { storedId: string; title: string; onclose: () => void } = $props()

  let mode = $state<'menu' | 'rename' | 'delete'>('menu')
  let name = $state('')
  let busy = $state(false)
  let error = $state('')

  function startRename() {
    name = title
    mode = 'rename'
  }

  async function run(fn: () => Promise<void>) {
    busy = true
    error = ''
    try {
      await fn()
      onclose()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }
</script>

{#if mode === 'menu'}
  <button class="item" onclick={() => run(() => app.togglePin(storedId))} data-testid="pin-toggle">
    {app.sessions.find((s) => s.id === storedId)?.pinned ? '📌 Unpin' : '📌 Pin to top'}
  </button>
  <button class="item" onclick={startRename}>✏️ Rename</button>
  <button class="item" onclick={() => run(() => app.archiveChat(storedId))} data-testid="archive-chat">🗄 Archive</button>
  <button class="item danger" onclick={() => (mode = 'delete')}>🗑 Delete</button>
{:else if mode === 'rename'}
  <form class="pad" onsubmit={(e) => { e.preventDefault(); void run(() => app.renameChat(storedId, name)) }}>
    <input bind:value={name} aria-label="Chat name" maxlength="120" placeholder="No name (shows the first message)" />
    <button class="btn primary" type="submit" disabled={busy}>Save</button>
  </form>
{:else}
  <div class="pad col">
    <p>Delete <strong>{title || 'this chat'}</strong>? This can't be undone.</p>
    <button class="btn danger" disabled={busy} onclick={() => run(() => app.deleteChat(storedId))}>Delete chat</button>
  </div>
{/if}
{#if error}<p class="error pad">{error}</p>{/if}

<style>
  .item { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 14px 18px; min-height: 48px; font-size: 16px; }
  .item:active { background: var(--bg); }
  .danger { color: var(--danger); }
  .pad { padding: 8px 16px; }
  form.pad { display: flex; gap: 8px; }
  input { flex: 1; min-width: 0; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 16px; }
  .col { display: flex; flex-direction: column; gap: 10px; }
  .col p { margin: 0; }
  .error { color: var(--danger); font-size: 14px; margin: 0; }
</style>
