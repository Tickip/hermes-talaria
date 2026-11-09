<script lang="ts">
  import type { Snippet } from 'svelte'

  let { title, onclose, children }: { title: string; onclose: () => void; children: Snippet } = $props()

  function onKey(e: KeyboardEvent) {
    if (e.key === 'Escape') onclose()
  }
</script>

<svelte:window onkeydown={onKey} />

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="backdrop" onclick={onclose}></div>
<div class="sheet" role="dialog" aria-modal="true" aria-label={title} data-testid="sheet">
  <div class="head">
    <div class="title">{title}</div>
    <button class="icon-btn" aria-label="Close" onclick={onclose}>✕</button>
  </div>
  <div class="body">{@render children()}</div>
</div>

<style>
  .backdrop { position: fixed; inset: 0; background: rgba(0, 0, 0, 0.45); z-index: 30; }
  .sheet { position: fixed; left: 0; right: 0; bottom: 0; z-index: 31; background: var(--bg-raised); border-radius: 18px 18px 0 0; max-height: 80dvh; display: flex; flex-direction: column; padding-bottom: env(safe-area-inset-bottom); max-width: 640px; margin: 0 auto; box-shadow: 0 -8px 30px rgba(0,0,0,.35); }
  .head { display: flex; align-items: center; padding: 6px 6px 6px 16px; border-bottom: 1px solid var(--border); }
  .title { flex: 1; font-weight: 600; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .body { overflow-y: auto; padding: 8px 0 12px; }
</style>
