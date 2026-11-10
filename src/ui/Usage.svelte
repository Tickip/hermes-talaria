<script lang="ts">
  import { app } from './app.svelte'
  import { usageReport, type UsageReport, type UsageDay } from '../core/api'
  import { compactNumber, money } from './format'

  const RANGES = [7, 30, 90] as const
  let days = $state<number>(loadRange())
  let report = $state<UsageReport | null>(null)
  let error = $state('')
  let loading = $state(false)
  let picked = $state<number | null>(null)

  function loadRange(): number {
    try {
      const v = Number(localStorage.getItem('talaria.usageDays'))
      return RANGES.includes(v as (typeof RANGES)[number]) ? v : 7
    } catch {
      return 7
    }
  }

  $effect(() => {
    const d = days
    const profile = app.profile
    try {
      localStorage.setItem('talaria.usageDays', String(d))
    } catch {
      /* storage unavailable */
    }
    loading = true
    error = ''
    picked = null
    usageReport(d, profile)
      .then((r) => (report = r))
      .catch((e) => (error = (e as Error).message || 'Could not load usage'))
      .finally(() => (loading = false))
  })

  /** Every day in the range, days without chats as zero, oldest first. */
  const series = $derived.by(() => {
    if (!report) return [] as (UsageDay & { label: string; total: number })[]
    const byDay = new Map(report.daily.map((d) => [d.day, d]))
    const out: (UsageDay & { label: string; total: number })[] = []
    const today = new Date()
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() - i)
      const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
      const row = byDay.get(key) ?? { day: key, input_tokens: 0, output_tokens: 0, sessions: 0, api_calls: 0 }
      const label = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
      out.push({ ...row, label, total: (row.input_tokens || 0) + (row.output_tokens || 0) })
    }
    return out
  })
  const peak = $derived(Math.max(1, ...series.map((d) => d.total)))
  const totals = $derived(report?.totals)
  const totalTokens = $derived((totals?.total_input || 0) + (totals?.total_output || 0))
  const cost = $derived(money((totals?.total_actual_cost || 0) || (totals?.total_estimated_cost || 0)))
  const activeDays = $derived(series.filter((d) => d.total > 0))
  const models = $derived(
    (report?.by_model ?? [])
      .map((m) => ({ ...m, total: (m.input_tokens || 0) + (m.output_tokens || 0) }))
      .filter((m) => m.total > 0),
  )
  const modelPeak = $derived(Math.max(1, ...models.map((m) => m.total)))
  const shown = $derived(picked !== null ? series[picked] : null)
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  <div class="title">Usage{#if app.profile}<span class="profile-sub">{app.profileLabel()}</span>{/if}</div>
</header>

<div class="page" data-testid="usage-page">
  <div class="ranges" role="group" aria-label="Time range">
    {#each RANGES as r (r)}
      <button class="chip" class:on={days === r} aria-pressed={days === r} onclick={() => (days = r)}>{r} days</button>
    {/each}
  </div>

  {#if error}
    <div class="dim">{error}</div>
  {:else if !report && loading}
    <div class="dim"><span class="spinner"></span> Loading…</div>
  {:else if report}
    <div class="tiles">
      <div class="tile hero"><div class="big" data-testid="usage-total">{compactNumber(totalTokens)}</div><div class="lbl">tokens in {days} days</div></div>
      <div class="tile"><div class="big">{compactNumber(totals?.total_input)}</div><div class="lbl">read</div></div>
      <div class="tile"><div class="big">{compactNumber(totals?.total_output)}</div><div class="lbl">written</div></div>
      <div class="tile"><div class="big">{totals?.total_sessions ?? 0}</div><div class="lbl">chats</div></div>
      <div class="tile"><div class="big">{compactNumber(totals?.total_api_calls)}</div><div class="lbl">model calls</div></div>
      {#if cost}<div class="tile"><div class="big">{cost}</div><div class="lbl">cost</div></div>{/if}
    </div>

    <section class="card">
      <div class="card-head">
        <h2>Tokens per day</h2>
        <span class="readout" aria-live="polite">
          {#if shown}
            <strong>{shown.label}</strong> · {compactNumber(shown.total)} ({compactNumber(shown.input_tokens)} read, {compactNumber(shown.output_tokens)} written) · {shown.sessions} {shown.sessions === 1 ? 'chat' : 'chats'}
          {:else}
            Busiest: {compactNumber(peak === 1 ? 0 : peak)} · tap a day
          {/if}
        </span>
      </div>
      <div class="chart" class:dense={days > 30} data-testid="usage-chart" role="group" aria-label="Tokens per day">
        <div class="gridline" aria-hidden="true"><span>{compactNumber(peak === 1 ? 0 : peak)}</span></div>
        {#each series as d, i (d.day)}
          <button
            class="bar-slot"
            class:picked={picked === i}
            aria-label={`${d.label}: ${compactNumber(d.total)} tokens`}
            onmouseenter={() => (picked = i)}
            onfocus={() => (picked = i)}
            onclick={() => (picked = i)}
          >
            <span class="bar" class:empty={!d.total} style:height={`${d.total ? Math.max(2, (d.total / peak) * 100) : 0}%`}></span>
          </button>
        {/each}
      </div>
      <div class="axis" aria-hidden="true">
        <span>{series[0]?.label}</span>
        <span>{series[series.length - 1]?.label}</span>
      </div>
    </section>

    {#if models.length}
      <section class="card">
        <h2>By model</h2>
        {#each models as m (m.model)}
          <div class="model">
            <div class="model-row"><span class="mono">{m.model}</span><span class="num">{compactNumber(m.total)}</span></div>
            <div class="hbar"><span style:width={`${(m.total / modelPeak) * 100}%`}></span></div>
            <div class="sub">{m.sessions} {m.sessions === 1 ? 'chat' : 'chats'} · {compactNumber(m.api_calls)} calls{money(m.estimated_cost) ? ` · ${money(m.estimated_cost)}` : ''}</div>
          </div>
        {/each}
      </section>
    {/if}

    {#if activeDays.length}
      <details class="card">
        <summary>Day by day</summary>
        <table>
          <thead><tr><th>Day</th><th>Read</th><th>Written</th><th>Chats</th></tr></thead>
          <tbody>
            {#each [...activeDays].reverse() as d (d.day)}
              <tr><td>{d.label}</td><td>{compactNumber(d.input_tokens)}</td><td>{compactNumber(d.output_tokens)}</td><td>{d.sessions}</td></tr>
            {/each}
          </tbody>
        </table>
      </details>
    {/if}

    <p class="note">
      Counted from what your model server reports with each reply and Hermes saves per chat, by the day each chat
      started. "Read" includes the conversation sent again on every call, so it grows fast in long chats.
      {#if !cost}Local models have no price, so no cost is shown.{/if}
    </p>
  {/if}
</div>

<style>
  .profile-sub { display: block; font-size: 12px; font-weight: 400; color: var(--text-dim); }
  .page { flex: 1; overflow-y: auto; padding: 12px 12px 32px; display: flex; flex-direction: column; gap: 12px; max-width: 860px; width: 100%; margin: 0 auto; }
  .ranges { display: flex; gap: 6px; }
  .chip { border: 1px solid var(--border); background: var(--bg-raised); border-radius: 999px; padding: 6px 14px; min-height: 36px; font-size: 14px; }
  .chip.on { background: color-mix(in srgb, var(--accent) 22%, var(--bg-raised)); border-color: color-mix(in srgb, var(--accent) 50%, transparent); font-weight: 600; }
  .dim { color: var(--text-dim); padding: 16px 4px; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(110px, 1fr)); gap: 8px; }
  .tile { background: var(--bg-raised); border: 1px solid var(--border); border-radius: 12px; padding: 10px 12px; }
  .tile.hero { grid-column: span 2; }
  .big { font-size: 22px; font-weight: 600; font-variant-numeric: tabular-nums; }
  .hero .big { font-size: 30px; }
  .lbl { font-size: 13px; color: var(--text-dim); }
  .card { background: var(--bg-raised); border: 1px solid var(--border); border-radius: 14px; padding: 12px 14px; }
  .card h2, .card summary { font-size: 15px; font-weight: 600; margin: 0 0 8px; }
  .card summary { cursor: pointer; margin: 0; }
  .card-head { display: flex; flex-direction: column; gap: 2px; margin-bottom: 10px; }
  .card-head h2 { margin: 0; }
  .readout { font-size: 13px; color: var(--text-dim); min-height: 18px; font-variant-numeric: tabular-nums; }
  .readout strong { color: var(--text); font-weight: 600; }
  .chart { position: relative; height: 160px; display: flex; align-items: flex-end; gap: 2px; border-bottom: 1px solid var(--border); }
  .chart.dense { gap: 1px; }
  .gridline { position: absolute; left: 0; right: 0; top: 0; border-top: 1px dashed color-mix(in srgb, var(--border) 80%, transparent); pointer-events: none; }
  .gridline span { position: absolute; right: 0; top: -16px; font-size: 11px; color: var(--text-faint); }
  .bar-slot { flex: 1; min-width: 0; height: 100%; display: flex; align-items: flex-end; border: 0; padding: 0; background: transparent; border-radius: 4px 4px 0 0; }
  .bar-slot:hover, .bar-slot.picked { background: color-mix(in srgb, var(--text) 6%, transparent); }
  .bar { width: 100%; background: var(--accent); border-radius: 4px 4px 0 0; }
  .dense .bar { border-radius: 2px 2px 0 0; }
  .bar-slot.picked .bar { background: color-mix(in srgb, var(--accent) 80%, var(--text)); }
  .axis { display: flex; justify-content: space-between; font-size: 12px; color: var(--text-faint); margin-top: 4px; }
  .model { margin-top: 10px; }
  .model-row { display: flex; justify-content: space-between; gap: 8px; font-size: 14px; }
  .mono { font-family: var(--mono); font-size: 13px; overflow-wrap: anywhere; }
  .num { font-variant-numeric: tabular-nums; }
  .hbar { height: 8px; background: var(--bg-sunken); border-radius: 999px; margin: 4px 0; overflow: hidden; }
  .hbar span { display: block; height: 100%; background: var(--accent); border-radius: 999px; }
  .sub { font-size: 12px; color: var(--text-dim); }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 14px; font-variant-numeric: tabular-nums; }
  th, td { text-align: right; padding: 6px 4px; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); }
  th:first-child, td:first-child { text-align: left; }
  th { font-weight: 500; color: var(--text-dim); font-size: 13px; }
  .note { font-size: 13px; color: var(--text-dim); margin: 0 4px; }
</style>
