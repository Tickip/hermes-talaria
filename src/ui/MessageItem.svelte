<script lang="ts">
  import type { Item } from '../core/transcript'
  import { extractMedia } from '../core/media'
  import { app } from './app.svelte'
  import Markdown from './Markdown.svelte'
  import ToolRow from './ToolRow.svelte'
  import FileChip from './FileChip.svelte'

  let { item }: { item: Item } = $props()

  const parsed = $derived(item.kind === 'assistant' ? extractMedia(item.text) : null)
</script>

{#if item.kind === 'user'}
  <div class="user" data-testid="msg-user">
    {#if item.images?.length}
      <div class="thumbs">
        {#each item.images as src, i (i)}<img {src} alt="Attached" />{/each}
      </div>
    {/if}
    {#if item.text.trim()}<div class="user-text">{item.text}</div>{/if}
  </div>
{:else if item.kind === 'assistant'}
  <div class="assistant" data-testid="msg-assistant">
    {#if item.reasoning.trim() && app.settings.showThinking}
      <details class="thinking" open={item.streaming && !item.text}>
        <summary>Thinking</summary>
        <div class="thinking-text">{item.reasoning}</div>
      </details>
    {/if}
    {#if parsed && parsed.text}
      <Markdown text={parsed.text} />
    {/if}
    {#if parsed && parsed.media.length}
      <div class="files">
        {#each parsed.media as m (m.path)}<FileChip media={m} />{/each}
      </div>
    {/if}
  </div>
{:else if item.kind === 'tool'}
  {#if app.settings.showTools}<ToolRow tool={item} />{/if}
{:else}
  <div class="notice" class:error={item.level === 'error'}>{item.text}</div>
{/if}

<style>
  .user { align-self: flex-end; max-width: 88%; background: var(--user-bubble); border-radius: var(--radius) var(--radius) 4px var(--radius); padding: 10px 12px; }
  .user-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  .thumbs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
  .thumbs img { width: 96px; height: 96px; object-fit: cover; border-radius: 8px; }
  .assistant { padding: 0 2px; }
  .thinking { margin-bottom: 8px; border-left: 2px solid var(--border); padding-left: 10px; color: var(--text-dim); font-size: 14px; }
  .thinking summary { cursor: pointer; padding: 4px 0; color: var(--text-faint); list-style-position: inside; }
  .thinking-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; max-height: 40vh; overflow-y: auto; }
  .files { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
  .notice { align-self: center; font-size: 13px; color: var(--text-dim); text-align: center; padding: 4px 10px; }
  .notice.error { color: var(--danger); }
</style>
