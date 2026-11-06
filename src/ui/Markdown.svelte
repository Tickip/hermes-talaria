<script lang="ts">
  import { renderMarkdown } from './markdown'

  let { text }: { text: string } = $props()
  const html = $derived(renderMarkdown(text))

  function onClick(e: MouseEvent) {
    const btn = (e.target as HTMLElement).closest('.code-copy') as HTMLButtonElement | null
    if (!btn) return
    const code = btn.closest('.code-block')?.querySelector('code')?.textContent ?? ''
    void copy(code).then((ok) => {
      btn.textContent = ok ? 'Copied' : 'Copy failed'
      setTimeout(() => (btn.textContent = 'Copy'), 1500)
    })
  }

  async function copy(text: string): Promise<boolean> {
    try {
      await navigator.clipboard.writeText(text)
      return true
    } catch {
      // Plain-HTTP pages have no async clipboard; fall back to execCommand.
      const ta = document.createElement('textarea')
      ta.value = text
      ta.style.position = 'fixed'
      ta.style.opacity = '0'
      document.body.appendChild(ta)
      ta.select()
      const ok = document.execCommand('copy')
      ta.remove()
      return ok
    }
  }
</script>

<!-- eslint-disable-next-line svelte/no-at-html-tags — sanitized with DOMPurify -->
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions -->
<div class="md" onclick={onClick}>{@html html}</div>
