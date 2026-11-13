<script lang="ts">
  import type { Item } from '../core/transcript'
  import { extractMedia } from '../core/media'
  import { app } from './app.svelte'
  import Markdown from './Markdown.svelte'
  import ToolRow from './ToolRow.svelte'
  import FileChip from './FileChip.svelte'
  import { clockTime, copyText } from './format'

  let { item, isLastUser = false, running = false }: { item: Item; isLastUser?: boolean; running?: boolean } = $props()
  let retrying = $state(false)

  async function retry() {
    if (item.kind !== 'user') return
    retrying = true
    try {
      await app.rewindLast(item.text)
    } catch (e) {
      app.flash((e as Error).message)
    } finally {
      retrying = false
    }
  }

  let branching = $state(false)
  async function branch() {
    branching = true
    try {
      await app.branchFrom(item.id)
    } catch (e) {
      app.flash((e as Error).message || 'Could not branch')
    } finally {
      branching = false
    }
  }

  let copied = $state(false)
  async function copyReply() {
    if (item.kind !== 'assistant') return
    const ok = await copyText(parsed?.text ?? item.text)
    copied = ok
    if (!ok) app.flash('Could not copy')
    setTimeout(() => (copied = false), 1500)
  }

  const parsed = $derived(item.kind === 'assistant' ? extractMedia(item.text) : null)
</script>

{#if item.kind === 'user' && item.system}
  <details class="wake" data-testid="job-wake">
    <summary><span class="wake-icon">⚙</span><span class="wake-title">{item.system.title}</span>{#if item.ts}<span class="time">{clockTime(item.ts)}</span>{/if}</summary>
    <div class="wake-label">What Hermes was told</div>
    <pre class="wake-text">{item.text}</pre>
  </details>
{:else if item.kind === 'user'}
  <div class="user" class:steer={item.steer} data-testid="msg-user">
    {#if item.steer}<div class="steer-label">↪ correction</div>{/if}
    {#if item.images?.length}
      <div class="thumbs">
        {#each item.images as src, i (i)}<img {src} alt="Attached" />{/each}
      </div>
    {/if}
    {#if item.files?.length}
      <div class="sent-files">
        {#each item.files as name (name)}<span class="sent-file">📄 {name}</span>{/each}
      </div>
    {/if}
    {#if item.text.trim()}<div class="user-text">{item.text}</div>{/if}
  </div>
  <div class="user-actions">
    {#if item.ts}<span class="time" data-testid="msg-time">{clockTime(item.ts)}</span>{/if}
    {#if isLastUser && !running && !app.editing}
      <button onclick={() => (app.editing = item.text)} data-testid="edit-last">Edit</button>
      <button onclick={retry} disabled={retrying} data-testid="retry-last">{retrying ? 'Retrying…' : 'Retry'}</button>
    {/if}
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
      <Markdown text={parsed.text} streaming={item.streaming} />
    {/if}
    {#if parsed && parsed.media.length}
      <div class="files">
        {#each parsed.media as m (m.path)}<FileChip media={m} />{/each}
      </div>
    {/if}
    {#if !item.streaming && (item.text.trim() || item.ts)}
      <div class="reply-actions">
        {#if item.ts}<span class="time" data-testid="msg-time">{clockTime(item.ts)}</span>{/if}
        {#if parsed?.text}
          <button onclick={copyReply} data-testid="copy-reply">{copied ? 'Copied' : 'Copy'}</button>
          {#if !running && app.chat?.liveId}
            <button onclick={branch} disabled={branching} data-testid="branch-here" title="New chat with everything up to here">{branching ? 'Branching…' : 'Branch'}</button>
          {/if}
        {/if}
      </div>
    {/if}
  </div>
{:else if item.kind === 'tool'}
  {#if app.settings.showTools}<ToolRow tool={item} />{/if}
{:else if item.command}
  <div class="cmd-out" class:error={item.level === 'error'} data-testid="command-output">
    <div class="cmd-line">{item.command}</div>
    <div class="cmd-text">{item.text}</div>
  </div>
{:else if item.review}
  <div class="review" data-testid="review-note">
    <span class="review-label">💾 Hermes learned from this</span>
    <span class="review-text">{item.text.replace(/^💾\s*/, '').replace(/^Self-improvement review:\s*/i, '')}</span>
  </div>
{:else}
  <div class="notice" class:error={item.level === 'error'} data-testid={item.compacted ? 'compacted-note' : undefined}>{item.text}</div>
{/if}

<style>
  .user { align-self: flex-end; max-width: 88%; background: var(--user-bubble); border-radius: var(--radius) var(--radius) 4px var(--radius); padding: 10px 12px; }
  .user.steer { background: color-mix(in srgb, var(--accent) 14%, var(--user-bubble)); }
  .steer-label { font-size: 12px; color: var(--text-dim); margin-bottom: 2px; }
  .user-actions { align-self: flex-end; display: flex; align-items: center; gap: 4px; margin-top: -8px; min-height: 20px; }
  .reply-actions { display: flex; align-items: center; gap: 4px; margin-top: 4px; margin-left: -6px; }
  .time { font-size: 12px; color: var(--text-faint); padding: 0 6px; }
  .sent-files { display: flex; flex-direction: column; gap: 4px; margin-bottom: 6px; }
  .sent-file { font-size: 13px; background: color-mix(in srgb, var(--bg) 40%, transparent); border-radius: 6px; padding: 4px 8px; overflow-wrap: anywhere; }
  .reply-actions button, .user-actions button { border: 0; background: transparent; color: var(--text-dim); font-size: 13px; padding: 6px 10px; min-height: 32px; border-radius: 8px; }
  .user-actions button:active { background: var(--bg-raised); }
  .user-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; }
  .thumbs { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 6px; }
  .thumbs img { width: 96px; height: 96px; object-fit: cover; border-radius: 8px; }
  .assistant { padding: 0 2px; }
  .thinking { margin-bottom: 8px; border-left: 2px solid var(--border); padding-left: 10px; color: var(--text-dim); font-size: 14px; }
  .thinking summary { cursor: pointer; padding: 4px 0; color: var(--text-faint); list-style-position: inside; }
  .thinking-text { white-space: pre-wrap; overflow-wrap: anywhere; line-height: 1.45; max-height: 40vh; overflow-y: auto; }
  .files { display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }
  .cmd-out { border: 1px solid var(--border); border-radius: 10px; background: var(--bg-sunken); overflow: hidden; }
  .cmd-line { font-family: var(--mono); font-size: 13px; color: var(--accent); padding: 6px 10px; border-bottom: 1px solid var(--border); }
  .cmd-text { font-family: var(--mono); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; padding: 8px 10px; max-height: 50vh; overflow-y: auto; }
  .cmd-out.error .cmd-text { color: var(--danger); }
  .review { align-self: center; max-width: 92%; display: flex; flex-direction: column; gap: 2px; text-align: center; padding: 6px 12px; border-radius: 10px; border: 1px dashed color-mix(in srgb, var(--accent) 45%, var(--border)); background: color-mix(in srgb, var(--accent) 7%, transparent); }
  .review-label { font-size: 12px; color: var(--text-faint); }
  .review-text { font-size: 13px; color: var(--text-dim); overflow-wrap: anywhere; }
  .wake { align-self: stretch; border: 1px solid var(--border); border-radius: 10px; background: var(--bg-sunken); font-size: 13px; }
  .wake summary { display: flex; align-items: center; gap: 8px; padding: 8px 10px; cursor: pointer; list-style: none; }
  .wake summary::-webkit-details-marker { display: none; }
  .wake-icon { color: var(--accent); }
  .wake-title { flex: 1; min-width: 0; color: var(--text-dim); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-family: var(--mono); font-size: 12px; }
  .wake-label { padding: 0 10px; font-size: 12px; color: var(--text-faint); }
  .wake-text { margin: 4px 10px 10px; padding: 8px; background: var(--code-bg); border-radius: 6px; font-family: var(--mono); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow-y: auto; }
  .notice { align-self: center; font-size: 13px; color: var(--text-dim); text-align: center; padding: 4px 10px; }
  .notice.error { color: var(--danger); }
</style>
