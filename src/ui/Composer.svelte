<script lang="ts">
  import { app, type OutgoingImage } from './app.svelte'
  import { prepareImage } from './images'

  let { running, onsent }: { running: boolean; onsent: () => void } = $props()

  let text = $state('')
  let images = $state<OutgoingImage[]>([])
  let busy = $state(false)
  let fileInput: HTMLInputElement
  let ta: HTMLTextAreaElement

  function autosize() {
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'
  }

  async function pick(e: Event) {
    const files = [...((e.target as HTMLInputElement).files ?? [])]
    ;(e.target as HTMLInputElement).value = ''
    for (const f of files) {
      try {
        images = [...images, await prepareImage(f)]
      } catch {
        app.flash(`Could not read ${f.name}`)
      }
    }
  }

  // Editing the last message: the composer is prefilled and Send replaces it.
  $effect(() => {
    const draft = app.editing
    if (draft !== null) {
      text = draft
      queueMicrotask(() => {
        autosize()
        ta.focus()
      })
    }
  })

  function cancelEdit() {
    app.editing = null
    text = ''
    queueMicrotask(autosize)
  }

  const steering = $derived(running && app.editing === null && (text.trim().length > 0) && images.length === 0)

  async function send() {
    if (busy || (!text.trim() && images.length === 0)) return
    if (app.editing !== null) {
      busy = true
      const body = text
      text = ''
      queueMicrotask(autosize)
      onsent()
      try {
        await app.rewindLast(body)
      } catch (e) {
        if (!text) text = body
        app.flash((e as Error).message)
      } finally {
        busy = false
      }
      return
    }
    if (steering) {
      busy = true
      const body = text
      text = ''
      queueMicrotask(autosize)
      try {
        await app.steer(body)
      } catch (e) {
        if (!text) text = body
        app.flash((e as Error).message)
      } finally {
        busy = false
      }
      return
    }
    busy = true
    const body = text
    const imgs = images
    text = ''
    images = []
    queueMicrotask(autosize)
    onsent()
    try {
      await app.send(body, imgs)
    } catch (e) {
      // Put the draft back so nothing typed is lost.
      if (!text) text = body
      if (!images.length) images = imgs
      if ((e as Error).message !== 'offline') app.flash((e as Error).message)
    } finally {
      busy = false
    }
  }
</script>

<div class="composer">
  {#if app.editing !== null}
    <div class="mode" data-testid="editing-banner">
      ✏️ Editing your last message — sending replaces it and everything after.
      <button onclick={cancelEdit}>Cancel</button>
    </div>
  {:else if steering}
    <div class="mode">↪ Hermes is working — this will be sent as a correction to the current turn.</div>
  {/if}
  {#if images.length}
    <div class="pending">
      {#each images as img, i (img.previewUrl)}
        <div class="pimg">
          <img src={img.previewUrl} alt={img.name} />
          <button class="rm" aria-label="Remove image" onclick={() => (images = images.filter((_, j) => j !== i))}>✕</button>
        </div>
      {/each}
    </div>
  {/if}
  <div class="bar">
    <button class="icon-btn" aria-label="Attach picture" onclick={() => fileInput.click()}>📎</button>
    <input bind:this={fileInput} type="file" accept="image/*" multiple hidden onchange={pick} data-testid="image-input" />
    <textarea
      bind:this={ta}
      bind:value={text}
      oninput={autosize}
      rows="1"
      placeholder="Message Hermes"
      aria-label="Message"
      enterkeyhint="enter"
    ></textarea>
    {#if running && !text.trim() && !images.length}
      <button class="send stop" aria-label="Stop" onclick={() => void app.interrupt()}>■</button>
    {:else}
      <button
        class="send"
        class:steer-btn={steering}
        aria-label={steering ? 'Steer' : 'Send'}
        disabled={busy || (!text.trim() && !images.length)}
        onclick={send}>{steering ? '↪' : '↑'}</button>
    {/if}
  </div>
</div>

<style>
  .composer { border-top: 1px solid var(--border); background: var(--bg); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
  .bar { display: flex; align-items: flex-end; gap: 6px; max-width: 860px; margin: 0 auto; }
  textarea { flex: 1; min-width: 0; resize: none; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 20px; padding: 10px 14px; font-size: 16px; line-height: 1.35; max-height: 160px; min-height: 44px; }
  .send { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--accent); color: var(--accent-text); font-size: 20px; font-weight: 700; flex: none; }
  .send:disabled { opacity: .4; }
  .mode { max-width: 860px; margin: 0 auto 6px; font-size: 13px; color: var(--text-dim); display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 6px; }
  .mode button { border: 0; background: transparent; color: var(--accent); font-size: 13px; min-height: 32px; }
  .send.steer-btn { background: var(--ok); color: #fff; }
  .send.stop { background: var(--danger); color: #fff; font-size: 16px; }
  .pending { display: flex; gap: 8px; padding: 0 4px 8px; overflow-x: auto; max-width: 860px; margin: 0 auto; }
  .pimg { position: relative; flex: none; }
  .pimg img { width: 64px; height: 64px; object-fit: cover; border-radius: 8px; display: block; }
  .rm { position: absolute; top: -6px; right: -6px; width: 24px; height: 24px; border-radius: 50%; border: 0; background: var(--text); color: var(--bg); font-size: 12px; }
</style>
