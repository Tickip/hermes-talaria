<script lang="ts">
  import { renderMarkdown } from './markdown'
  import { copyText } from './format'

  let { text, streaming = false }: { text: string; streaming?: boolean } = $props()

  // While a reply streams, re-render at most a few times a second (a long reply
  // re-parsed on every token makes the whole app lag). Very long streaming text
  // is shown as plain text until it finishes.
  const PLAIN_WHILE_STREAMING = 40_000
  let html = $state('')
  let plain = $state('')
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastRender = 0

  function render() {
    timer = null
    lastRender = Date.now()
    if (streaming && text.length > PLAIN_WHILE_STREAMING) {
      plain = text
      html = ''
    } else {
      plain = ''
      html = renderMarkdown(text)
    }
  }

  $effect(() => {
    void text
    void streaming
    if (!streaming) {
      if (timer) clearTimeout(timer)
      render()
      return
    }
    const wait = Math.max(0, 200 - (Date.now() - lastRender))
    if (wait === 0) render()
    else if (!timer) timer = setTimeout(render, wait)
  })

  $effect(() => () => {
    if (timer) clearTimeout(timer)
  })

  function onClick(e: MouseEvent) {
    const btn = (e.target as HTMLElement).closest('.code-copy') as HTMLButtonElement | null
    if (!btn) return
    const code = btn.closest('.code-block')?.querySelector('code')?.textContent ?? ''
    void copyText(code).then((ok) => {
      btn.textContent = ok ? 'Copied' : 'Copy failed'
      setTimeout(() => (btn.textContent = 'Copy'), 1500)
    })
  }
</script>

{#if plain}
  <div class="md plain">{plain}</div>
{:else}
  <!-- Sanitized with DOMPurify in renderMarkdown. -->
  <!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
  <div class="md" onclick={onClick}>{@html html}</div>
{/if}

<style>
  .plain { white-space: pre-wrap; }
</style>
