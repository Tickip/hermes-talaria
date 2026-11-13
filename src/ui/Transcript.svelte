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
  import { groupForDisplay, lastUserIndex, type DisplayBlock, type Item } from '../core/transcript'
  import ToolGroup from './ToolGroup.svelte'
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

  // ── "no update from Hermes for 6 min" ──
  const QUIET_MIN = 6
  let clock = $state(Date.now())
  $effect(() => {
    if (!running) return
    const t = setInterval(() => (clock = Date.now()), 20_000)
    return () => clearInterval(t)
  })
  const quietMin = $derived(running && app.chat ? Math.floor((clock - app.chat.lastEventAt) / 60_000) : 0)
  /** The call Hermes is waiting on, if the turn's last row is a tool still running. */
  const runningTool = $derived.by(() => {
    const last = items[items.length - 1]
    return last && last.kind === 'tool' && last.status === 'running' ? last : null
  })
  const runningToolMin = $derived(runningTool?.startedAt ? Math.floor((clock - runningTool.startedAt) / 60_000) : quietMin)
  const fmtMin = (m: number) => (m < 90 ? `${m} min` : `${(m / 60).toFixed(1)} h`)
  let checking = $state(false)
  async function check() {
    checking = true
    try {
      await app.checkQuietChat()
    } finally {
      checking = false
    }
  }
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
  // Runs of tool calls (with the thinking between them) become one card each; tools hidden = no grouping.
  // Grouping reads every row; to keep big chats fast it only *re-runs* when the list itself changes or
  // something in the last stretch changes (where live updates land), not on every field anywhere.
  // Blocks are reused when nothing about them changed, so a long chat only redraws what's new.
  const itemBlocks = new WeakMap<Item, DisplayBlock>()
  let groupBlocks = new Map<string, DisplayBlock>()
  function stable(b: DisplayBlock): DisplayBlock {
    if (b.type === 'item') {
      const prev = itemBlocks.get(b.item)
      if (prev) return prev
      itemBlocks.set(b.item, b)
      return b
    }
    const prev = groupBlocks.get(b.id)
    if (
      prev && prev.type === 'group' && prev.pendingThinking === b.pendingThinking && prev.tools.length === b.tools.length &&
      prev.tools.every((t, i) => t.tool === b.tools[i].tool && t.thinking === b.tools[i].thinking)
    ) return prev
    return b
  }
  const blocks = $derived.by(() => {
    const v = visible
    const isRunning = running
    const grouping = app.settings.showTools
    if (grouping) {
      for (let k = Math.max(0, v.length - 40); k < v.length; k++) {
        const it = v[k]
        if (it.kind === 'assistant') void (it.text.length + it.reasoning.length)
        else if (it.kind === 'tool') void it.status
      }
    }
    return untrack(() => {
      const raw: DisplayBlock[] = grouping ? groupForDisplay(v, isRunning) : v.map((item) => ({ type: 'item' as const, item }))
      const out = raw.map(stable)
      groupBlocks = new Map(out.filter((b) => b.type === 'group').map((b) => [(b as { id: string }).id, b]))
      return out
    })
  })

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
    {#each blocks as block (block.type === 'group' ? block.id : block.item.id)}
      {#if block.type === 'group'}
        <div class="row" class:hit={!!focus && block.tools.some((t) => t.tool.id === focus.id)} data-group-id={block.id}>
          <ToolGroup tools={block.tools} pendingThinking={block.pendingThinking} />
        </div>
      {:else if !(block.item.kind === 'tool' && !app.settings.showTools)}
        <div class="row" class:hit={focus?.id === block.item.id} data-item-id={block.item.id}>
          <MessageItem item={block.item} isLastUser={block.item.id === lastUserId} {running} />
        </div>
      {/if}
    {/each}
    {#if running}
      <div class="working" aria-live="polite">
        <span class="spinner"></span> {status || 'Working…'}
        {#if quietMin >= QUIET_MIN}
          <span class="quiet" data-testid="quiet-note">
            {#if runningTool}· <b>{runningTool.name}</b> running for {fmtMin(runningToolMin)}, no output yet{:else}· no update from Hermes for {fmtMin(quietMin)}{/if}
          </span>
          <button class="check" disabled={checking} onclick={check} data-testid="check-now">{checking ? 'Checking…' : 'Check now'}</button>
        {/if}
      </div>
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
  .quiet { color: var(--text-faint); }
  .quiet b { font-family: var(--mono); font-weight: 600; color: var(--text-dim); }
  .check { border: 1px solid var(--border); background: var(--bg-raised); color: var(--text); border-radius: 999px; padding: 2px 10px; font-size: 12px; min-height: 28px; margin-left: 4px; }
  .working { color: var(--text-dim); font-size: 14px; display: flex; flex-wrap: wrap; align-items: center; gap: 8px; padding: 2px 4px; overflow-anchor: none; }
  .jump { position: absolute; left: 50%; transform: translateX(-50%); bottom: 12px; z-index: 5; border: 1px solid var(--border); background: var(--bg-raised); color: var(--text); border-radius: 999px; padding: 8px 16px; min-height: 40px; box-shadow: 0 4px 14px rgba(0,0,0,.3); font-size: 14px; }
</style>
