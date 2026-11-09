<script lang="ts">
  import { app, type OutgoingFile } from './app.svelte'
  import { filesFrom, formatSize, prepareAttachment } from './attachments'

  let { running, draftKey, onsent }: { running: boolean; draftKey: string; onsent: () => void } = $props()

  let text = $state('')
  let files = $state<OutgoingFile[]>([])
  let busy = $state(false)
  let dragging = $state(false)
  let fileInput: HTMLInputElement
  let ta: HTMLTextAreaElement

  // ── drafts: half-typed text survives switching chats and closing the app ──
  const DRAFT_PREFIX = 'talaria.draft.'
  let loadedKey = ''
  $effect(() => {
    const key = draftKey
    if (key === loadedKey) return
    loadedKey = key
    if (app.editing !== null) return
    try {
      text = localStorage.getItem(DRAFT_PREFIX + key) ?? ''
    } catch {
      text = ''
    }
    queueMicrotask(autosize)
  })
  let saveTimer: ReturnType<typeof setTimeout> | null = null
  function saveDraft() {
    if (app.editing !== null) return
    if (saveTimer) clearTimeout(saveTimer)
    const key = draftKey
    const value = text
    saveTimer = setTimeout(() => {
      try {
        if (value.trim()) localStorage.setItem(DRAFT_PREFIX + key, value)
        else localStorage.removeItem(DRAFT_PREFIX + key)
      } catch {
        /* storage unavailable */
      }
    }, 300)
  }
  function clearDraft() {
    if (saveTimer) clearTimeout(saveTimer)
    try {
      localStorage.removeItem(DRAFT_PREFIX + draftKey)
    } catch {
      /* storage unavailable */
    }
  }

  function autosize() {
    if (!ta) return
    ta.style.height = 'auto'
    ta.style.height = Math.min(ta.scrollHeight, 160) + 'px'
  }

  // ── attachments: picker, paste and drag-and-drop ──
  async function addFiles(list: File[]) {
    for (const f of list) {
      try {
        files = [...files, await prepareAttachment(f)]
      } catch (e) {
        app.flash((e as Error).message || `Could not read ${f.name}`)
      }
    }
  }

  function pick(e: Event) {
    const input = e.target as HTMLInputElement
    const list = [...(input.files ?? [])]
    input.value = ''
    void addFiles(list)
  }

  function onPaste(e: ClipboardEvent) {
    const list = filesFrom(e.clipboardData)
    if (list.length === 0) return // plain text paste
    e.preventDefault()
    void addFiles(list)
  }

  function onDrop(e: DragEvent) {
    dragging = false
    const list = filesFrom(e.dataTransfer)
    if (list.length === 0) return
    e.preventDefault()
    void addFiles(list)
  }

  function removeFile(key: string) {
    const f = files.find((x) => x.key === key)
    if (f?.previewUrl) URL.revokeObjectURL(f.previewUrl)
    files = files.filter((x) => x.key !== key)
  }

  // ── editing the last message ──
  $effect(() => {
    const draft = app.editing
    if (draft !== null) {
      text = draft
      queueMicrotask(() => {
        autosize()
        ta?.focus()
      })
    }
  })

  function cancelEdit() {
    app.editing = null
    text = ''
    queueMicrotask(autosize)
  }

  const steering = $derived(running && app.editing === null && text.trim().length > 0 && files.length === 0)

  async function send() {
    if (busy || (!text.trim() && files.length === 0)) return
    // Decide the mode before clearing the box: `steering` depends on the text.
    const mode = app.editing !== null ? 'edit' : steering ? 'steer' : 'send'
    busy = true
    const body = text
    text = ''
    queueMicrotask(autosize)
    try {
      if (mode === 'edit') {
        onsent()
        await app.rewindLast(body)
      } else if (mode === 'steer') {
        await app.steer(body)
      } else {
        const outgoing = files
        files = []
        onsent()
        try {
          await app.send(body, outgoing)
        } catch (e) {
          if (!files.length) files = outgoing
          throw e
        }
      }
      clearDraft()
    } catch (e) {
      // Put the text back so nothing typed is lost.
      if (!text) text = body
      queueMicrotask(autosize)
      if ((e as Error).message !== 'offline') app.flash((e as Error).message)
    } finally {
      busy = false
    }
  }

  const icon = (f: OutgoingFile) => (f.kind === 'pdf' ? '📕' : '📄')
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="composer"
  class:dragging
  ondragover={(e) => { if (e.dataTransfer?.types.includes('Files')) { e.preventDefault(); dragging = true } }}
  ondragleave={() => (dragging = false)}
  ondrop={onDrop}
>
  {#if app.editing !== null}
    <div class="mode" data-testid="editing-banner">
      ✏️ Editing your last message — sending replaces it and everything after.
      <button onclick={cancelEdit}>Cancel</button>
    </div>
  {:else if steering}
    <div class="mode">↪ Hermes is working — this will be sent as a correction to the current turn.</div>
  {/if}
  {#if files.length}
    <div class="pending" data-testid="pending-files">
      {#each files as f (f.key)}
        <div class="pfile" class:img={f.kind === 'image'}>
          {#if f.kind === 'image'}
            <img src={f.previewUrl} alt={f.name} />
          {:else}
            <span class="ficon">{icon(f)}</span>
            <span class="fname">{f.name}<span class="fsize">{formatSize(f.size)}</span></span>
          {/if}
          <button class="rm" aria-label={`Remove ${f.name}`} onclick={() => removeFile(f.key)}>✕</button>
        </div>
      {/each}
    </div>
  {/if}
  <div class="bar">
    <button class="icon-btn" aria-label="Attach file or picture" onclick={() => fileInput.click()}>📎</button>
    <input bind:this={fileInput} type="file" multiple hidden onchange={pick} data-testid="file-input" />
    <textarea
      bind:this={ta}
      bind:value={text}
      oninput={() => { autosize(); saveDraft() }}
      onpaste={onPaste}
      rows="1"
      placeholder="Message Hermes"
      aria-label="Message"
      enterkeyhint="enter"
    ></textarea>
    {#if running && !text.trim() && !files.length}
      <button class="send stop" aria-label="Stop" onclick={() => void app.interrupt()}>■</button>
    {:else}
      <button
        class="send"
        class:steer-btn={steering}
        aria-label={steering ? 'Steer' : 'Send'}
        disabled={busy || (!text.trim() && !files.length)}
        onclick={send}>{steering ? '↪' : '↑'}</button>
    {/if}
  </div>
</div>

<style>
  .composer { border-top: 1px solid var(--border); background: var(--bg); padding: 8px 8px calc(8px + env(safe-area-inset-bottom)); }
  .composer.dragging { outline: 2px dashed var(--accent); outline-offset: -4px; }
  .bar { display: flex; align-items: flex-end; gap: 6px; max-width: 860px; margin: 0 auto; }
  textarea { flex: 1; min-width: 0; resize: none; background: var(--bg-raised); border: 1px solid var(--border); border-radius: 20px; padding: 10px 14px; font-size: 16px; line-height: 1.35; max-height: 160px; min-height: 44px; }
  .send { width: 44px; height: 44px; border-radius: 50%; border: 0; background: var(--accent); color: var(--accent-text); font-size: 20px; font-weight: 700; flex: none; }
  .send:disabled { opacity: .4; }
  .mode { max-width: 860px; margin: 0 auto 6px; font-size: 13px; color: var(--text-dim); display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 0 6px; }
  .mode button { border: 0; background: transparent; color: var(--accent); font-size: 13px; min-height: 32px; }
  .send.steer-btn { background: var(--ok); color: #fff; }
  .send.stop { background: var(--danger); color: #fff; font-size: 16px; }
  .pending { display: flex; gap: 8px; padding: 6px 4px 8px; overflow-x: auto; max-width: 860px; margin: 0 auto; }
  .pfile { position: relative; flex: none; display: flex; align-items: center; gap: 6px; height: 64px; padding: 0 28px 0 10px; border: 1px solid var(--border); border-radius: 8px; background: var(--bg-raised); max-width: 220px; }
  .pfile.img { padding: 0; border: 0; background: none; }
  .pfile img { width: 64px; height: 64px; object-fit: cover; border-radius: 8px; display: block; }
  .ficon { font-size: 22px; }
  .fname { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; display: flex; flex-direction: column; min-width: 0; }
  .fsize { font-size: 11px; color: var(--text-faint); }
  .rm { position: absolute; top: -6px; right: -6px; width: 24px; height: 24px; border-radius: 50%; border: 0; background: var(--text); color: var(--bg); font-size: 12px; }
</style>
