<script lang="ts">
  import type { MediaRef } from '../core/media'
  import { readImage, startDownload } from '../core/api'
  import { app } from './app.svelte'
  import FilePreview from './FilePreview.svelte'

  let { media }: { media: MediaRef } = $props()
  let previewing = $state(false)
  let thumb = $state<string | null>(null)
  let thumbFailed = $state(false)
  let downloading = $state(false)
  async function download() {
    downloading = true
    try {
      await startDownload(media.path, media.name, app.profile)
    } catch (e) {
      app.flash((e as Error).message || 'Download failed')
    } finally {
      downloading = false
    }
  }

  const icon = $derived(
    ({ image: '🖼️', markdown: '📝', html: '🌐', text: '📄', pdf: '📕', audio: '🎵', video: '🎬', other: '📦' } as const)[media.kind],
  )
  const canPreview = $derived(['image', 'markdown', 'html', 'text'].includes(media.kind))

  $effect(() => {
    if (media.kind !== 'image') return
    let alive = true
    readImage(media.path, app.profile)
      .then((url) => alive && (thumb = url))
      .catch(() => alive && (thumbFailed = true))
    return () => {
      alive = false
    }
  })
</script>

<div class="chip" data-testid="file-chip">
  {#if media.kind === 'image' && thumb}
    <button class="thumb" onclick={() => (previewing = true)} aria-label={`Open ${media.name}`}>
      <img src={thumb} alt={media.name} />
    </button>
  {/if}
  <div class="row">
    <span class="icon">{icon}</span>
    <span class="name" title={media.path}>{media.name}</span>
    {#if canPreview && !(media.kind === 'image' && thumbFailed)}
      <button class="btn small" onclick={() => (previewing = true)}>Open</button>
    {/if}
    <button class="btn small" onclick={download} disabled={downloading} data-testid="file-download">{downloading ? 'Starting…' : 'Download'}</button>
  </div>
</div>

{#if previewing}
  <FilePreview {media} onclose={() => (previewing = false)} />
{/if}

<style>
  .chip { border: 1px solid var(--border); border-radius: 12px; background: var(--bg-raised); overflow: hidden; }
  .thumb { display: block; width: 100%; border: 0; padding: 0; background: var(--bg-sunken); }
  .thumb img { display: block; max-width: 100%; max-height: 320px; margin: 0 auto; }
  .row { display: flex; align-items: center; gap: 8px; padding: 6px 6px 6px 10px; }
  .icon { font-size: 18px; }
  .name { flex: 1; min-width: 0; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; font-size: 14px; }
  .small { min-height: 36px; padding: 6px 10px; font-size: 13px; text-decoration: none; color: var(--text); display: inline-flex; align-items: center; }
</style>
