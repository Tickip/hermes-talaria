<script lang="ts">
  import { choiceLabel, type Prompt } from '../core/prompts'
  import { app } from './app.svelte'

  let { prompt }: { prompt: Prompt } = $props()

  // clarify state
  let selections = $state<Record<string, string[]>>({})
  let other = $state<Record<string, string>>({})
  // secret state
  let value = $state('')
  let reveal = $state(false)

  $effect(() => {
    if (prompt.kind !== 'clarify') return
    for (const q of prompt.questions) {
      if (!(q.qid in selections)) {
        const prior = prompt.answers[q.qid]
        selections[q.qid] = prior && q.choices.includes(prior) ? [prior] : []
        other[q.qid] = prior && !q.choices.includes(prior) ? prior : ''
      }
    }
  })

  function toggle(qid: string, choice: string, multi: boolean) {
    const cur = selections[qid] ?? []
    if (multi) selections[qid] = cur.includes(choice) ? cur.filter((c) => c !== choice) : [...cur, choice]
    else {
      selections[qid] = cur[0] === choice ? [] : [choice]
      other[qid] = ''
    }
  }

  function clarifyAnswer(qid: string): string {
    const typed = (other[qid] ?? '').trim()
    const picked = selections[qid] ?? []
    return [...picked, ...(typed ? [typed] : [])].join(', ')
  }

  const clarifyReady = $derived(
    prompt.kind === 'clarify' && prompt.questions.every((q) => clarifyAnswer(q.qid).length > 0),
  )

  function submitClarify() {
    if (prompt.kind !== 'clarify') return
    const answers: Record<string, string> = {}
    for (const q of prompt.questions) answers[q.qid] = clarifyAnswer(q.qid)
    app.answer(prompt, { answers, outcome: 'submitted' })
  }

  function submitSecret(e?: SubmitEvent) {
    e?.preventDefault()
    if (!value) return
    const v = value
    value = ''
    app.answer(prompt, { value: v })
  }
</script>

<div class="card" data-testid={`prompt-${prompt.kind}`} role="group" aria-label="Hermes needs your input">
  {#if prompt.kind === 'approval'}
    <div class="head">⚠️ Approve this action?</div>
    {#if prompt.description}<div class="desc">{prompt.description}</div>{/if}
    {#if prompt.command}<pre class="cmd">{prompt.command}</pre>{/if}
    <div class="choices">
      {#each prompt.choices as c (c)}
        <button
          class="btn"
          class:primary={c === 'once'}
          class:danger={c === 'deny'}
          onclick={() => app.answer(prompt, { choice: c })}>{choiceLabel(c)}</button>
      {/each}
    </div>
  {:else if prompt.kind === 'clarify'}
    <div class="head">❓ Hermes has {prompt.questions.length === 1 ? 'a question' : `${prompt.questions.length} questions`}</div>
    {#each prompt.questions as q (q.qid)}
      <div class="question">
        <div class="q">{q.question}</div>
        {#if q.choices.length}
          <div class="choices">
            {#each q.choices as c (c)}
              <button
                class="btn opt"
                class:selected={(selections[q.qid] ?? []).includes(c)}
                aria-pressed={(selections[q.qid] ?? []).includes(c)}
                onclick={() => toggle(q.qid, c, q.multiSelect)}>{c}</button>
            {/each}
          </div>
        {/if}
        <textarea
          rows="2"
          placeholder={q.choices.length ? 'Or type your own answer' : 'Your answer'}
          bind:value={other[q.qid]}
          oninput={() => { if (!q.multiSelect && other[q.qid]) selections[q.qid] = [] }}
        ></textarea>
      </div>
    {/each}
    <div class="choices">
      <button class="btn primary" disabled={!clarifyReady} onclick={submitClarify}>Send answer</button>
    </div>
  {:else}
    <div class="head">🔑 {prompt.title}</div>
    {#if prompt.detail}<pre class="cmd">{prompt.detail}</pre>{/if}
    <form class="secret" onsubmit={submitSecret}>
      <input
        type={prompt.visible || reveal ? 'text' : 'password'}
        bind:value
        autocomplete="off"
        autocapitalize="none"
        spellcheck="false"
        aria-label={prompt.title}
        data-testid="secret-input"
      />
      {#if !prompt.visible}
        <button type="button" class="btn" onclick={() => (reveal = !reveal)} aria-label={reveal ? 'Hide' : 'Show'}>{reveal ? '🙈' : '👁'}</button>
      {/if}
      <button type="submit" class="btn primary" disabled={!value}>Send</button>
    </form>
    <div class="note">Sent straight to Hermes. Talaria never stores it.</div>
  {/if}
</div>

<style>
  .card { border: 1px solid color-mix(in srgb, var(--warn) 55%, var(--border)); background: var(--bg-raised); border-radius: var(--radius); padding: 12px; display: flex; flex-direction: column; gap: 10px; box-shadow: 0 -4px 20px rgba(0,0,0,.25); }
  .head { font-weight: 600; }
  .desc { color: var(--text-dim); font-size: 14px; }
  .cmd { margin: 0; padding: 8px 10px; background: var(--code-bg); border-radius: 8px; font-family: var(--mono); font-size: 13px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 30vh; overflow-y: auto; }
  .choices { display: flex; flex-wrap: wrap; gap: 8px; }
  .choices .btn { flex: 1 1 auto; }
  .question { display: flex; flex-direction: column; gap: 8px; }
  .q { font-size: 15px; }
  .opt.selected { border-color: var(--accent); background: color-mix(in srgb, var(--accent) 18%, var(--bg-raised)); }
  textarea, input { width: 100%; background: var(--bg); border: 1px solid var(--border); border-radius: 10px; padding: 10px; font-size: 16px; resize: vertical; }
  .secret { display: flex; gap: 8px; }
  .secret input { flex: 1; min-width: 0; }
  .note { font-size: 12px; color: var(--text-faint); }
</style>
