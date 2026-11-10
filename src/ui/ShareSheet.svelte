<script lang="ts">
  /** Something was shared to Talaria from another app: pick the chat it goes into. */
  import { app, type SharePayload } from './app.svelte'
  import { relativeTime } from './format'
  import { formatSize } from './attachments'
  import Sheet from './Sheet.svelte'

  let { share }: { share: SharePayload } = $props()
  let query = $state('')
  const rows = $derived(app.chatRows(query).slice(0, 60))
  const current = $derived(app.route.view === 'chat' ? app.chat?.storedId ?? null : null)
  const bytes = (b64: string) => Math.floor((b64.length * 3) / 4)
</script>

<Sheet title="Send to…" onclose={() => (app.pendingShare = null)}>
  <div class="share" data-testid="share-sheet">
    <div class="what">
      {#if share.text}<div class="text">{share.text}</div>{/if}
      {#each share.files as f (f.name)}
        <div class="file">📎 {f.name} <span class="dim">{formatSize(bytes(f.base64))}</span></div>
      {/each}
      {#if share.skipped.length}<div class="dim">Too large, left out: {share.skipped.join(', ')}</div>{/if}
    </div>
    <p class="hint">It goes into the message box of the chat you pick. Nothing is sent until you press Send.</p>
    <button class="new btn primary" onclick={() => app.shareInto(null)} data-testid="share-new">＋ New chat</button>
    {#if current}
      <button class="btn" onclick={() => app.shareInto(current)} data-testid="share-current">This chat: {app.chat?.title || 'current chat'}</button>
    {/if}
    <input type="search" placeholder="Search chats" bind:value={query} aria-label="Search chats to share into" />
    <div class="list">
      {#each rows as row (row.id)}
        <button class="row" onclick={() => app.shareInto(row.id)} data-testid="share-row">
          <span class="name">{#if row.pinned}📌 {/if}{row.title || row.preview || 'Untitled chat'}</span>
          <span class="dim">{relativeTime(row.sortKey)}</span>
        </button>
      {/each}
    </div>
  </div>
</Sheet>

<style>
  .share { padding: 4px 16px 16px; display: flex; flex-direction: column; gap: 10px; min-height: 0; }
  .what { background: var(--bg-sunken); border-radius: 10px; padding: 8px 10px; display: flex; flex-direction: column; gap: 4px; max-height: 120px; overflow-y: auto; }
  .text { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; display: -webkit-box; -webkit-line-clamp: 4; line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
  .file { font-size: 14px; overflow-wrap: anywhere; }
  .dim { color: var(--text-dim); font-size: 12px; }
  .hint { margin: 0; font-size: 13px; color: var(--text-dim); }
  input { width: 100%; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 8px 10px; min-height: 40px; font-size: 16px; }
  .list { display: flex; flex-direction: column; overflow-y: auto; max-height: 40dvh; }
  .row { display: flex; justify-content: space-between; align-items: center; gap: 10px; border: 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); background: transparent; text-align: left; padding: 10px 4px; min-height: 44px; }
  .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
</style>
