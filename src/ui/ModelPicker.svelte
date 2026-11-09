<script lang="ts">
  import { app, REASONING_LEVELS } from './app.svelte'

  let { onclose }: { onclose: () => void } = $props()

  let loading = $state(true)
  let error = $state('')
  let groups = $state<{ provider: string; name: string; models: string[] }[]>([])
  let query = $state('')
  let busy = $state(false)

  $effect(() => {
    app
      .modelOptions()
      .then((r) => (groups = r.groups))
      .catch((e) => (error = (e as Error).message))
      .finally(() => (loading = false))
  })

  const filtered = $derived.by(() => {
    const q = query.trim().toLowerCase()
    if (!q) return groups
    return groups
      .map((g) => ({ ...g, models: g.models.filter((m) => m.toLowerCase().includes(q) || g.name.toLowerCase().includes(q)) }))
      .filter((g) => g.models.length)
  })

  async function pick(provider: string, name: string, model: string) {
    busy = true
    try {
      await app.setModel({ provider, providerName: name, model })
      onclose()
    } catch (e) {
      error = (e as Error).message
    } finally {
      busy = false
    }
  }

  async function effort(level: string) {
    try {
      await app.setReasoning(level)
    } catch (e) {
      error = (e as Error).message
    }
  }
</script>

<div class="section">
  <div class="label">Reasoning effort</div>
  <div class="chips">
    {#each REASONING_LEVELS as level (level)}
      <button class="chip" class:on={app.chat?.info.reasoning === level} onclick={() => effort(level)}>{level}</button>
    {/each}
  </div>
</div>

<div class="section">
  <div class="label">Model {#if app.chat?.info.model}<span class="cur">· now {app.chat.info.model}</span>{/if}</div>
  <input type="search" placeholder="Search models" bind:value={query} aria-label="Search models" />
</div>

{#if loading}
  <div class="msg"><span class="spinner"></span></div>
{:else if error}
  <div class="msg err">{error}</div>
{:else if filtered.length === 0}
  <div class="msg">No models found.</div>
{/if}

{#each filtered as g (g.provider)}
  <div class="group">{g.name}</div>
  {#each g.models as m (m)}
    <button
      class="model"
      class:current={app.chat?.info.model === m && (!app.chat?.info.provider || app.chat.info.provider === g.provider)}
      disabled={busy}
      onclick={() => pick(g.provider, g.name, m)}>{m}</button>
  {/each}
{/each}

<style>
  .section { padding: 6px 16px 10px; }
  .label { font-size: 13px; color: var(--text-dim); margin-bottom: 8px; }
  .cur { color: var(--text-faint); }
  .chips { display: flex; flex-wrap: wrap; gap: 6px; }
  .chip { border: 1px solid var(--border); background: var(--bg); border-radius: 999px; padding: 6px 12px; min-height: 36px; font-size: 14px; }
  .chip.on { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 20%, var(--bg)); }
  input { width: 100%; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px 12px; font-size: 16px; }
  .group { padding: 10px 16px 4px; font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--text-faint); }
  .model { display: block; width: 100%; text-align: left; border: 0; background: transparent; padding: 12px 16px; min-height: 44px; font-family: var(--mono); font-size: 14px; overflow-wrap: anywhere; }
  .model.current { color: var(--accent); font-weight: 600; }
  .model:active { background: var(--bg); }
  .msg { padding: 20px; text-align: center; color: var(--text-dim); }
  .err { color: var(--danger); }
</style>
