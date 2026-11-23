<script lang="ts">
  import type { MediaRef } from '../core/media'
  import { readImage, readText, startDownload } from '../core/api'
  import { app } from './app.svelte'
  import Markdown from './Markdown.svelte'

  let { media, onclose }: { media: MediaRef; onclose: () => void } = $props()

  let loading = $state(true)
  let error = $state('')
  let text = $state('')
  let imageUrl = $state('')
  let allowScripts = $state(false)

  $effect(() => {
    let alive = true
    const load = media.kind === 'image'
      ? readImage(media.path, app.profile).then((u) => (imageUrl = u))
      : readText(media.path, app.profile).then((t) => (text = t))
    load
      .catch((e) => alive && (error = (e as Error).message))
      .finally(() => alive && (loading = false))
    return () => {
      alive = false
    }
  })

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
  }
</script>

<svelte:window onkeydown={onKey} />

<div class="overlay" role="dialog" aria-modal="true" aria-label={media.name} data-testid="file-preview">
  <header class="topbar">
    <button class="icon-btn" onclick={onclose} aria-label="Close">✕</button>
    <div class="title">{media.name}</div>
    {#if media.kind === 'html'}
      <label class="scripts"><input type="checkbox" bind:checked={allowScripts} /> Scripts</label>
    {/if}
    <button class="btn dl" onclick={() => startDownload(media.path, media.name, app.profile).catch((e) => app.flash((e as Error).message || 'Download failed'))} data-testid="file-download">Download</button>
  </header>
  <div class="body" class:frame={media.kind === 'html' && !loading && !error}>
    {#if loading}
      <div class="msg"><span class="spinner"></span></div>
    {:else if error}
      <div class="msg">{error}</div>
    {:else if media.kind === 'image'}
      <img src={imageUrl} alt={media.name} />
    {:else if media.kind === 'markdown'}
      <div class="doc"><Markdown {text} /></div>
    {:else if media.kind === 'html'}
      {#key allowScripts}
        <iframe title={media.name} srcdoc={text} sandbox={allowScripts ? 'allow-scripts' : ''}></iframe>
      {/key}
    {:else}
      <pre class="doc">{text}</pre>
    {/if}
  </div>
</div>

<style>
  .overlay { position: fixed; inset: 0; z-index: 40; background: var(--bg); display: flex; flex-direction: column; }
  .scripts { font-size: 13px; color: var(--text-dim); display: flex; align-items: center; gap: 4px; padding: 0 6px; }
  .dl { display: inline-flex; align-items: center; text-decoration: none; color: var(--text); min-height: 38px; padding: 8px 12px; font-size: 14px; }
  .body { flex: 1; overflow: auto; }
  .body.frame { overflow: hidden; display: flex; }
  .msg { padding: 32px; text-align: center; color: var(--text-dim); }
  .doc { padding: 16px; max-width: 860px; margin: 0 auto; }
  pre.doc { white-space: pre-wrap; overflow-wrap: anywhere; font-family: var(--mono); font-size: 13px; }
  img { display: block; max-width: 100%; margin: 0 auto; }
  iframe { flex: 1; border: 0; width: 100%; background: #fff; }
</style>
