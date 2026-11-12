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
  /** Forget a draft. `key` is where the text was typed: a new chat gets its real id while sending. */
  function clearDraft(key = draftKey) {
    if (saveTimer) clearTimeout(saveTimer)
    try {
      localStorage.removeItem(DRAFT_PREFIX + key)
      if (key !== draftKey) localStorage.removeItem(DRAFT_PREFIX + draftKey)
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

  // Typing while Hermes works: either correct the running turn or queue for after it.
  const busyText = $derived(running && app.editing === null && text.trim().length > 0 && !text.trimStart().startsWith('/'))
  const steering = $derived(busyText && files.length === 0 && app.settings.busyMode === 'steer')
  const queueing = $derived(busyText && (files.length > 0 || app.settings.busyMode === 'queue'))

  // Shared from another app: into this chat's box (sent only when you press Send).
  $effect(() => {
    const d = app.shareDraft
    if (!d || d.key !== draftKey) return
    app.shareDraft = null
    text = text.trim() ? `${text.trimEnd()}\n\n${d.text}` : d.text
    saveDraft()
    void addFiles(d.files)
    queueMicrotask(() => {
      autosize()
      ta?.focus()
    })
  })

  // A quoted selection from the chat: added as "> …" lines, ready for your question.
  $effect(() => {
    const q = app.quoteDraft
    if (q === null) return
    app.quoteDraft = null
    const quoted = q.replace(/\r\n/g, '\n').split('\n').map((l) => `> ${l}`.trimEnd()).join('\n')
    text = text.trim() ? `${text.trimEnd()}\n\n${quoted}\n\n` : `${quoted}\n\n`
    saveDraft()
    queueMicrotask(() => {
      autosize()
      ta?.focus()
      ta?.setSelectionRange(text.length, text.length)
    })
  })

  // A command (e.g. /undo) can ask to put text into the box.
  $effect(() => {
    const p = app.prefill
    if (p !== null) {
      text = p
      app.prefill = null
      queueMicrotask(() => {
        autosize()
        ta?.focus()
      })
    }
  })

  // ── slash command suggestions ──
  let suggestions = $state<{ text: string; display: string; meta: string }[]>([])
  let replaceFrom = 0
  let suggestTimer: ReturnType<typeof setTimeout> | null = null
  let suggestSeq = 0
  function updateSuggestions() {
    if (suggestTimer) clearTimeout(suggestTimer)
    const value = text
    if (!value.startsWith('/') || value.includes('\n') || app.conn !== 'open') {
      suggestions = []
      return
    }
    const seq = ++suggestSeq
    suggestTimer = setTimeout(async () => {
      try {
        const r = await app.completeSlash(value)
        if (seq === suggestSeq && text === value) {
          suggestions = r.items.slice(0, 8)
          replaceFrom = r.from
        }
      } catch {
        if (seq === suggestSeq) suggestions = []
      }
    }, 120)
  }
  function applySuggestion(s: { text: string }) {
    text = text.slice(0, replaceFrom) + s.text
    if (!text.endsWith(' ')) text += ' '
    suggestions = []
    queueMicrotask(() => {
      autosize()
      ta?.focus()
      updateSuggestions()
    })
  }

  async function send() {
    if (busy || (!text.trim() && files.length === 0)) return
    // Decide the mode before clearing the box: it depends on the text.
    const isCommand = text.trimStart().startsWith('/') && files.length === 0 && app.editing === null
    const mode = app.editing !== null ? 'edit' : isCommand ? 'command' : steering ? 'steer' : queueing && files.length === 0 ? 'queue' : 'send'
    suggestions = []
    busy = true
    const body = text
    const typedIn = draftKey
    text = ''
    queueMicrotask(autosize)
    try {
      if (mode === 'edit') {
        onsent()
        await app.rewindLast(body)
      } else if (mode === 'command') {
        onsent()
        await app.runSlash(body.trim())
      } else if (mode === 'queue') {
        await app.queue(body)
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
      clearDraft(typedIn)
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
  {:else if busyText}
    <div class="mode busy" data-testid="busy-mode">
      <span>Hermes is working —</span>
      <span class="seg">
        <button class:on={steering} disabled={files.length > 0} onclick={() => app.setSetting('busyMode', 'steer')}>↪ Correct now</button>
        <button class:on={queueing} onclick={() => app.setSetting('busyMode', 'queue')}>⏭ Send after</button>
      </span>
    </div>
  {/if}
  {#if suggestions.length}
    <div class="suggest" role="listbox" aria-label="Commands" data-testid="slash-suggestions">
      {#each suggestions as s (s.text)}
        <button role="option" aria-selected="false" onclick={() => applySuggestion(s)}>
          <span class="cmd">{s.display}</span>
          {#if s.meta}<span class="meta">{s.meta}</span>{/if}
        </button>
      {/each}
    </div>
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
      oninput={() => { autosize(); saveDraft(); updateSuggestions() }}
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
        class:queue-btn={queueing}
        aria-label={steering ? 'Steer' : queueing ? 'Send after' : 'Send'}
        disabled={busy || (!text.trim() && !files.length)}
        onclick={send}>{steering ? '↪' : queueing ? '⏭' : '↑'}</button>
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
  .send.queue-btn { background: var(--text-dim); color: var(--bg); font-size: 18px; }
  .mode.busy { justify-content: flex-start; flex-wrap: wrap; }
  .seg { display: inline-flex; border: 1px solid var(--border); border-radius: 999px; overflow: hidden; }
  .seg button { border: 0; background: transparent; color: var(--text-dim); padding: 4px 10px; min-height: 30px; font-size: 13px; }
  .seg button.on { background: color-mix(in srgb, var(--accent) 22%, transparent); color: var(--text); }
  .seg button:disabled { opacity: .4; }
  .suggest { max-width: 860px; margin: 0 auto 6px; border: 1px solid var(--border); border-radius: 12px; background: var(--bg-raised); max-height: 40dvh; overflow-y: auto; }
  .suggest button { display: flex; flex-direction: column; align-items: flex-start; width: 100%; border: 0; background: transparent; padding: 8px 12px; min-height: 44px; text-align: left; }
  .suggest button:active { background: var(--bg); }
  .suggest .cmd { font-family: var(--mono); font-size: 14px; }
  .suggest .meta { font-size: 12px; color: var(--text-dim); }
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
