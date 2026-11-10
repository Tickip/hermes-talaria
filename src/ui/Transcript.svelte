<script lang="ts">
  /**
   * The transcript scroller. Scroll rules (docs/REQUIREMENTS.md §5.4):
   *  S1 at the bottom → new content keeps the view pinned to the bottom
   *  S2 not at the bottom → nothing moves the view (browser scroll anchoring
   *     keeps the visible rows still when anything above changes size)
   *  S3 "jump to latest" with a count of new rows while scrolled up
   *  S4 older rows load above without shifting what is on screen
   *  S5 sending pins back to the bottom
   * The only code that ever writes scrollTop is `toBottom()`, and it only runs
   * while pinned (or on an explicit user action).
   */
  import { tick, untrack } from 'svelte'
  import { lastUserIndex, type Item } from '../core/transcript'
  import MessageItem from './MessageItem.svelte'
  import { app } from './app.svelte'

  let {
    items,
    loading,
    running,
    status,
    pinRequest,
    queued = [],
    focus = null,
    onqueuedtap,
  }: {
    items: Item[]
    loading: boolean
    running: boolean
    status: string
    pinRequest: number
    queued?: string[]
    /** Search: the row to reveal and highlight (seq changes on every request). */
    focus?: { id: string; seq: number } | null
    /** Tapping a queued message (to send it now). */
    onqueuedtap?: () => void
  } = $props()

  const PAGE = 60
  const PIN_SLOP = 8

  let scroller: HTMLDivElement
  let content: HTMLDivElement
  let pinned = $state(true)
  let unseen = $state(0)
  // First rendered row. It only ever moves *up* (loading older rows); new rows
  // are appended. Dropping rows from the top would shift the content and the
  // browser's scroll correction would look like a user scroll.
  let start = $state(-1)
  let lastTop = 0
  let lastUserInput = 0
  let seenCount = 0
  const anchorSupported = typeof CSS !== 'undefined' && CSS.supports?.('overflow-anchor', 'auto')

  $effect.pre(() => {
    if (start === -1 && !loading && items.length) start = Math.max(0, items.length - PAGE)
  })
  const visible = $derived(items.slice(Math.max(0, start)))
  const lastUserId = $derived(items[lastUserIndex(items)]?.id)

  function distanceFromBottom() {
    return scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight
  }

  function toBottom() {
    if (!scroller) return
    scroller.scrollTop = scroller.scrollHeight
    lastTop = scroller.scrollTop
  }

  export function pin() {
    pinned = true
    unseen = 0
    toBottom()
  }

  /** Only a gesture can unpin: programmatic and layout-driven scrolls never do. */
  function noteInput() {
    lastUserInput = Date.now()
  }

  function onScroll() {
    const top = scroller.scrollTop
    if (distanceFromBottom() <= PIN_SLOP) {
      pinned = true
      unseen = 0
    } else if (top < lastTop - 1 && Date.now() - lastUserInput < 1500) {
      // Only the user moving *up* unpins. Content growing below never does.
      pinned = false
    }
    lastTop = top
    if (top < 400 && start > 0) void loadOlder()
  }

  let loadingOlder = false
  async function loadOlder() {
    if (loadingOlder) return
    loadingOlder = true
    const prevHeight = scroller.scrollHeight
    const prevTop = scroller.scrollTop
    start = Math.max(0, start - PAGE)
    await tick()
    if (!anchorSupported) scroller.scrollTop = prevTop + (scroller.scrollHeight - prevHeight)
    lastTop = scroller.scrollTop
    loadingOlder = false
  }

  // Follow content growth (streaming, images loading, keyboard opening) only while pinned.
  $effect(() => {
    const ro = new ResizeObserver(() => {
      if (pinned) toBottom()
    })
    ro.observe(content)
    ro.observe(scroller)
    return () => ro.disconnect()
  })

  // Count rows that arrive while scrolled up, for the jump button.
  $effect(() => {
    const n = items.length
    untrack(() => {
      if (n > seenCount && !pinned) unseen += n - seenCount
      seenCount = n
      if (pinned) queueMicrotask(toBottom)
    })
  })

  // Snap to the end once the chat finishes loading, and on every send.
  $effect(() => {
    void pinRequest
    if (!loading) untrack(() => tick().then(pin))
  })

  // Search: reveal the requested row (loading older rows if needed) and stop following the bottom.
  $effect(() => {
    const f = focus
    if (!f) return
    untrack(async () => {
      const index = items.findIndex((i) => i.id === f.id)
      if (index < 0) return
      if (start > index) start = Math.max(0, index - 10)
      await tick()
      const el = scroller?.querySelector(`[data-item-id="${CSS.escape(f.id)}"]`)
      if (!el) return
      pinned = false
      el.scrollIntoView({ block: 'center' })
      lastTop = scroller.scrollTop
    })
  })
</script>

<!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
<div
  class="scroller"
  bind:this={scroller}
  onscroll={onScroll}
  onwheel={noteInput}
  ontouchstart={noteInput}
  ontouchmove={noteInput}
  onpointerdown={noteInput}
  onkeydown={noteInput}
  role="log"
  aria-label="Conversation"
  tabindex="-1"
  data-testid="transcript"
>
  <div class="content" bind:this={content}>
    {#if start > 0}
      <div class="older">Loading earlier messages…</div>
    {/if}
    {#each visible as item (item.id)}
      {#if !(item.kind === 'tool' && !app.settings.showTools)}
        <div class="row" class:hit={focus?.id === item.id} data-item-id={item.id}>
          <MessageItem {item} isLastUser={item.id === lastUserId} {running} />
        </div>
      {/if}
    {/each}
    {#if running}
      <div class="working" aria-live="polite"><span class="spinner"></span> {status || 'Working…'}</div>
    {/if}
    {#if loading}
      <div class="working">
        <span class="spinner"></span>
        {app.chat?.slow ? 'Big chat — still loading, this can take a moment…' : 'Loading chat…'}
      </div>
    {/if}
    {#each queued as q, i (i)}
      <button class="queued" data-testid="queued-msg" onclick={() => onqueuedtap?.()}>
        <div class="qlabel">⏭ Queued — runs after this turn · tap to send now</div>
        <div class="qtext">{q}</div>
      </button>
    {/each}
  </div>
</div>

{#if !pinned}
  <button class="jump" onclick={pin} data-testid="jump-latest">
    ↓ {unseen > 0 ? `${unseen} new` : 'Latest'}
  </button>
{/if}

<style>
  .scroller { flex: 1; min-height: 0; overflow-y: auto; overflow-anchor: auto; -webkit-overflow-scrolling: touch; overscroll-behavior: contain; }
  .content { padding: 12px 12px 48px; display: flex; flex-direction: column; gap: 12px; max-width: 860px; margin: 0 auto; }
  .row { display: flex; flex-direction: column; gap: 12px; border-radius: 12px; transition: background-color .3s; }
  .row.hit { background: color-mix(in srgb, var(--accent) 16%, transparent); box-shadow: 0 0 0 6px color-mix(in srgb, var(--accent) 16%, transparent); }
  .queued { align-self: flex-end; max-width: 88%; text-align: left; background: transparent; color: var(--text); font: inherit; border: 1px dashed var(--border); border-radius: var(--radius) var(--radius) 4px var(--radius); padding: 8px 12px; opacity: .85; overflow-anchor: none; }
  .qlabel { font-size: 12px; color: var(--text-dim); margin-bottom: 2px; }
  .qtext { white-space: pre-wrap; overflow-wrap: anywhere; }
  .older { text-align: center; color: var(--text-faint); font-size: 13px; padding: 8px; overflow-anchor: none; }
  .working { color: var(--text-dim); font-size: 14px; display: flex; align-items: center; gap: 8px; padding: 2px 4px; overflow-anchor: none; }
  .jump { position: absolute; left: 50%; transform: translateX(-50%); bottom: 12px; z-index: 5; border: 1px solid var(--border); background: var(--bg-raised); color: var(--text); border-radius: 999px; padding: 8px 16px; min-height: 40px; box-shadow: 0 4px 14px rgba(0,0,0,.3); font-size: 14px; }
</style>
