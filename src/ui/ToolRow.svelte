<script lang="ts">
  /**
   * A tool call. Collapsed: one line (status, tool, what it did, and for file
   * edits the file and +/− counts). Expanded: the diff for file edits, the full
   * command and its output for terminal calls, the arguments for anything else.
   */
  import type { ToolItem } from '../core/transcript'
  import { diffsFor, isEditTool, parseResult } from '../core/diff'
  import { formatDuration, copyText } from './format'
  import DiffView from './DiffView.svelte'
  import { app } from './app.svelte'
  import Subagents from './Subagents.svelte'

  let {
    tool,
    compact = false,
    rowHeight = 40,
    thinking = '',
  }: {
    tool: ToolItem
    /** Inside a grouped card: no frame of its own, slimmer row. */
    compact?: boolean
    rowHeight?: number
    /** What Hermes thought just before this call (shown first when opened). */
    thinking?: string
  } = $props()
  const showThink = $derived(!!thinking.trim() && app.settings.showThinking)
  let open = $state(false)
  let showRaw = $state(false)
  let fullOutput = $state(false)

  const args = $derived(tool.args ?? {})
  const diffs = $derived(open || isEditTool(tool.name) ? diffsFor(tool.name, tool.args, tool.output, tool.inlineDiff) : [])
  const added = $derived(diffs.reduce((n, d) => n + d.added, 0))
  const removed = $derived(diffs.reduce((n, d) => n + d.removed, 0))
  const editLabel = $derived(diffs.length === 1 ? diffs[0].path.split('/').pop() : diffs.length > 1 ? `${diffs.length} files` : '')

  const command = $derived(typeof args.command === 'string' ? args.command : '')
  const res = $derived(parseResult(tool.output))
  const exitCode = $derived(typeof res?.exit_code === 'number' ? (res.exit_code as number) : null)
  const errorText = $derived(typeof res?.error === 'string' ? (res.error as string) : '')
  /** Readable output: a terminal's text, a plain string, or the result as JSON. */
  const outputText = $derived.by(() => {
    // A file edit's result is its diff (shown above); errors have their own section.
    if (diffs.length) return ''
    if (res && typeof res.output === 'string') return res.output as string
    if (typeof tool.output === 'string') return tool.output
    if (tool.result) return tool.result
    if (res && !isEditTool(tool.name)) return JSON.stringify(res, null, 2)
    return ''
  })
  const OUT_LINES = 200
  const outLines = $derived(outputText ? outputText.replace(/\s+$/, '').split('\n') : [])
  const outShown = $derived(fullOutput || outLines.length <= OUT_LINES ? outputText.replace(/\s+$/, '') : outLines.slice(-OUT_LINES).join('\n'))

  /** Arguments other than the ones shown above, as label/value pairs. */
  const otherArgs = $derived(
    Object.entries(args).filter(([k]) => !(command && k === 'command') && !(diffs.length && ['path', 'file_path', 'old_string', 'new_string', 'patch', 'content', 'replace_all'].includes(k))),
  )
  const show = (v: unknown) => (typeof v === 'string' ? v : JSON.stringify(v, null, 2))

  const subCounts = $derived.by(() => {
    const list = tool.subagents ?? []
    const running = list.filter((x) => x.status === 'running').length
    const failed = list.filter((x) => x.status === 'failed').length
    const parts = [`${list.length} ${list.length === 1 ? 'subagent' : 'subagents'}`]
    if (running) parts.push(`${running} running`)
    if (failed) parts.push(`${failed} failed`)
    return parts.join(' · ')
  })

  let copiedKey = $state('')
  async function copy(key: string, text: string) {
    if (await copyText(text)) {
      copiedKey = key
      setTimeout(() => (copiedKey = ''), 1500)
    }
  }
</script>

<div class="tool" class:compact class:open class:error={tool.status === 'error'} data-testid="tool-row" data-item-id={compact ? tool.id : undefined}>
  <button class="head" style:min-height={`${rowHeight}px`} onclick={() => (open = !open)} aria-expanded={open}>
    <span class="state">
      {#if tool.status === 'running'}<span class="spinner"></span>{:else if tool.status === 'error'}✗{:else}✓{/if}
    </span>
    {#if compact}<span class="think" title={showThink ? 'Hermes thought before this call' : undefined} data-testid={showThink ? 'tool-thought' : undefined}>{showThink ? '💭' : ''}</span>{/if}
    <span class="name">{tool.name}</span>
    {#if editLabel}
      <span class="ctx mono">{editLabel}</span>
      <span class="plus" data-testid="diff-counts">+{added}</span><span class="minus">−{removed}</span>
    {:else if tool.subagents?.length}
      <span class="ctx" data-testid="subagent-counts">{subCounts}</span>
    {:else}
      <span class="ctx">{tool.context || tool.summary}{#if tool.context && tool.summary && tool.summary !== tool.context}<span class="sum">{' · ' + tool.summary}</span>{/if}</span>
    {/if}
    {#if exitCode !== null && exitCode !== 0}<span class="code bad">exit {exitCode}</span>{/if}
    {#if tool.durationS != null}<span class="dur">{formatDuration(tool.durationS)}</span>{/if}
    <span class="chev">{open ? '▾' : '▸'}</span>
  </button>

  <!-- Subagents stay visible while the card is collapsed: they are the progress of this call. -->
  {#if tool.subagents?.length}
    <Subagents subagents={tool.subagents} />
  {/if}

  {#if open}
    <div class="body" data-testid="tool-body">
      {#if showThink}
        <div class="sec">
          <div class="label">Thinking</div>
          <div class="thought" data-testid="tool-thinking">{thinking}</div>
        </div>
      {/if}
      {#each diffs as d, i (i)}
        <DiffView diff={d} />
      {/each}

      {#if command}
        <div class="sec">
          <div class="label">Command <button class="mini" onclick={() => copy('cmd', command)}>{copiedKey === 'cmd' ? 'Copied' : 'Copy'}</button></div>
          <pre class="cmd" data-testid="tool-command">{command}</pre>
        </div>
      {/if}

      {#if otherArgs.length}
        <div class="sec">
          <div class="label">{command || diffs.length ? 'Other arguments' : 'Arguments'}</div>
          <dl class="args">
            {#each otherArgs as [k, v] (k)}
              <dt>{k}</dt>
              <dd><pre>{show(v)}</pre></dd>
            {/each}
          </dl>
        </div>
      {/if}

      {#if tool.status === 'running'}
        <div class="note">Running…</div>
      {:else if errorText}
        <div class="sec">
          <div class="label err">Error</div>
          <pre class="errtext">{errorText}</pre>
        </div>
      {/if}

      {#if outShown}
        <div class="sec">
          <div class="label">
            Output
            {#if exitCode !== null}<span class="code" class:bad={exitCode !== 0}>exit {exitCode}</span>{/if}
            <button class="mini" onclick={() => copy('out', outputText)}>{copiedKey === 'out' ? 'Copied' : 'Copy'}</button>
          </div>
          {#if outLines.length > OUT_LINES && !fullOutput}
            <button class="more" onclick={() => (fullOutput = true)}>Showing the last {OUT_LINES} of {outLines.length} lines · show all</button>
          {/if}
          <pre class="out" data-testid="tool-output">{outShown}</pre>
        </div>
      {:else if tool.status !== 'running' && !diffs.length && !isEditTool(tool.name)}
        <div class="note">Hermes doesn't keep this tool's output once the turn is over, so it's only shown while you watch.</div>
      {/if}

      {#if diffs.length || command}
        <button class="raw" onclick={() => (showRaw = !showRaw)}>{showRaw ? 'Hide' : 'Show'} raw call</button>
        {#if showRaw}<pre>{JSON.stringify(args, null, 2)}</pre>{/if}
      {/if}
    </div>
  {/if}
</div>

<style>
  .tool { border: 1px solid var(--border); border-radius: 10px; background: var(--bg-sunken); font-size: 13px; min-width: 0; }
  .tool.error { border-color: color-mix(in srgb, var(--danger) 50%, var(--border)); }
  .head { display: flex; align-items: center; gap: 8px; width: 100%; border: 0; background: transparent; padding: 0 10px; min-height: 40px; text-align: left; }
  .tool.compact { border: 0; border-radius: 0; background: transparent; }
  .tool.compact.open { background: color-mix(in srgb, var(--accent) 6%, transparent); }
  .think { width: 16px; flex: none; text-align: center; font-size: 12px; opacity: .85; }
  .thought { white-space: pre-wrap; overflow-wrap: anywhere; color: var(--text-dim); font-size: 13px; line-height: 1.45; border-left: 2px solid var(--border); padding-left: 10px; max-height: 40vh; overflow-y: auto; }
  .state { width: 16px; text-align: center; color: var(--ok); flex: none; }
  .error .state { color: var(--danger); }
  .name { font-family: var(--mono); font-weight: 600; white-space: nowrap; }
  .ctx { flex: 1; min-width: 0; color: var(--text-dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .mono { font-family: var(--mono); font-size: 12px; }
  .plus { color: var(--ok); font-family: var(--mono); font-size: 12px; }
  .minus { color: var(--danger); font-family: var(--mono); font-size: 12px; }
  .dur { color: var(--text-faint); font-size: 12px; }
  .sum { color: var(--text-faint); }
  .chev { color: var(--text-faint); }
  .code { font-family: var(--mono); font-size: 11px; padding: 1px 6px; border-radius: 999px; background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--ok); }
  .code.bad { background: color-mix(in srgb, var(--danger) 16%, transparent); color: var(--danger); }
  .body { padding: 0 10px 10px; display: flex; flex-direction: column; gap: 10px; min-width: 0; }
  .sec { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
  .label { color: var(--text-faint); font-size: 12px; display: flex; align-items: center; gap: 8px; }
  .label.err { color: var(--danger); }
  .mini { margin-left: auto; border: 0; background: transparent; color: var(--text-dim); font-size: 12px; padding: 2px 6px; border-radius: 6px; }
  pre { margin: 0; padding: 8px; background: var(--code-bg); border-radius: 6px; font-family: var(--mono); font-size: 12px; white-space: pre-wrap; overflow-wrap: anywhere; max-height: 40vh; overflow-y: auto; }
  pre.out { max-height: 50vh; }
  pre.errtext { color: var(--danger); }
  .args { margin: 0; display: grid; grid-template-columns: auto 1fr; gap: 4px 10px; align-items: start; }
  .args dt { font-family: var(--mono); font-size: 12px; color: var(--text-dim); padding-top: 8px; }
  .args dd { margin: 0; min-width: 0; }
  .note { color: var(--text-faint); font-size: 12px; }
  .more { align-self: flex-start; border: 0; background: transparent; color: var(--accent); font-size: 12px; padding: 0; }
  .raw { align-self: flex-start; border: 0; background: transparent; color: var(--text-faint); font-size: 12px; padding: 0; }
</style>
