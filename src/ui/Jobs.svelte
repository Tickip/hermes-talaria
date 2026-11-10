<script lang="ts">
  /** Hermes's scheduled jobs: see when they ran and run next, run one now, pause, resume, stop a run. */
  import { onMount } from 'svelte'
  import { app } from './app.svelte'
  import { listCronJobs, cronJobRuns, cronAction, type CronJob, type CronRun } from '../core/api'
  import { relativeTime } from './format'

  let jobs = $state<CronJob[] | null>(null)
  let error = $state('')
  let busy = $state<Record<string, string>>({})
  let open = $state<Record<string, boolean>>({})
  let runs = $state<Record<string, CronRun[] | 'loading' | 'error'>>({})
  /** Jobs this screen just started: shown as running until Hermes confirms either way. */
  let started = $state<Record<string, number>>({})

  async function load() {
    try {
      jobs = await listCronJobs()
      error = ''
      for (const id of Object.keys(open)) if (open[id]) void loadRuns(id, true)
    } catch (e) {
      if (jobs === null) error = (e as Error).message || 'Could not load scheduled jobs'
    }
  }

  async function loadRuns(id: string, quiet = false) {
    const job = jobs?.find((j) => j.id === id)
    if (!job) return
    if (!quiet) runs[id] = 'loading'
    try {
      runs[id] = await cronJobRuns(job)
    } catch {
      if (!quiet) runs[id] = 'error'
    }
  }

  /** Check a just-started job every couple of seconds until its run is over (or 2 minutes pass). */
  async function followRun(id: string) {
    const until = Date.now() + 120_000
    while (Date.now() < until) {
      await new Promise((r) => setTimeout(r, 2000))
      const job = jobs?.find((j) => j.id === id)
      if (!job) return
      await loadRuns(id, true)
      if (!isRunning(job)) {
        void load()
        return
      }
    }
  }

  onMount(() => {
    void load()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void load()
    }, 5000)
    return () => clearInterval(t)
  })

  function toggle(id: string) {
    open[id] = !open[id]
    if (open[id] && !Array.isArray(runs[id])) void loadRuns(id)
  }

  async function act(job: CronJob, action: 'pause' | 'resume' | 'trigger' | 'cancel') {
    busy[job.id] = action
    try {
      if (action === 'trigger') {
        started[job.id] = Date.now()
        // Hermes may only answer once the run is underway (or done): don't hold the screen on it.
        const req = cronAction(job, action)
        const quick = await Promise.race([req.then(() => 'done'), new Promise((r) => setTimeout(() => r('slow'), 2500))])
        app.flash(quick === 'done' ? `Started "${title(job)}"` : `Starting "${title(job)}"…`)
        req.catch((e) => {
          delete started[job.id]
          app.flash((e as Error).message || 'Could not start it')
        })
      } else {
        await cronAction(job, action)
        if (action === 'cancel') delete started[job.id]
        app.flash({ pause: 'Paused', resume: 'Resumed', cancel: 'Stopped the run' }[action])
      }
      await load()
      if (open[job.id] || action === 'trigger') void loadRuns(job.id, true)
      if (action === 'trigger') void followRun(job.id)
    } catch (e) {
      if (action === 'trigger') delete started[job.id]
      app.flash((e as Error).message || 'That did not work')
    } finally {
      delete busy[job.id]
    }
  }

  const title = (j: CronJob) => j.name?.trim() || firstLine(j.prompt) || firstLine(j.script) || 'Untitled job'
  const firstLine = (s?: string | null) => (s ?? '').trim().split('\n')[0].slice(0, 80)
  const epoch = (v?: string | number | null) => (v == null || v === '' ? 0 : typeof v === 'number' ? v : Date.parse(v) / 1000 || 0)
  function until(v?: string | null): string {
    const t = epoch(v)
    if (!t) return ''
    const s = t - Date.now() / 1000
    if (s <= 60) return 'any moment'
    if (s < 3600) return `in ${Math.round(s / 60)} min`
    if (s < 86400) return `in ${Math.round(s / 3600)} h`
    return `in ${Math.round(s / 86400)} d`
  }
  function isRunning(j: CronJob): boolean {
    const r = runs[j.id]
    const active = Array.isArray(r) && r.some((x) => x.is_active)
    // Just started here: running until Hermes lists the new run (as running or already over).
    const since = started[j.id]
    const newest = Array.isArray(r) ? r[0] : undefined
    const seenRun = !!newest && epoch(newest.started_at) * 1000 >= since - 5000
    const fresh = !!since && Date.now() - since < 30_000 && !seenRun
    return j.state === 'running' || active || fresh
  }
  const failed = (j: CronJob) => !!j.last_error || /error|fail/i.test(j.last_status ?? '')
  function outcome(r: CronRun): { text: string; tone: string } {
    if (r.is_active) return { text: 'Running', tone: 'ok' }
    const why = (r.end_reason || r.status || '').toLowerCase()
    if (r.error || /error|fail/.test(why)) return { text: 'Failed', tone: 'danger' }
    if (/cancel|stop|interrupt/.test(why)) return { text: 'Stopped', tone: 'dim' }
    return { text: 'Done', tone: 'dim' }
  }
  function took(r: CronRun): string {
    const a = epoch(r.started_at)
    const b = epoch(r.ended_at)
    if (!a || !b || b < a) return ''
    const s = Math.round(b - a)
    return s < 60 ? `${s}s` : s < 3600 ? `${Math.round(s / 60)} min` : `${(s / 3600).toFixed(1)} h`
  }
  const profiles = $derived(new Set((jobs ?? []).map((j) => j.profile || j.profile_name || '')))
  const sorted = $derived(
    [...(jobs ?? [])].sort((a, b) => Number(b.enabled) - Number(a.enabled) || epoch(a.next_run_at) - epoch(b.next_run_at)),
  )
</script>

<header class="topbar">
  <button class="icon-btn" aria-label="Back to chats" onclick={() => app.navigate('#/')}>←</button>
  <div class="title">Scheduled jobs</div>
  <button class="icon-btn" aria-label="Refresh" onclick={() => void load()}>↻</button>
</header>

<div class="page" data-testid="jobs-page">
  {#if jobs === null && !error}
    <div class="dim"><span class="spinner"></span> Loading…</div>
  {:else if error}
    <div class="dim">{error}</div>
  {:else if sorted.length === 0}
    <div class="dim">Hermes has no scheduled jobs. Ask it in a chat, for example "every morning at 7, summarise my unread email". Jobs in your system's crontab don't show here.</div>
  {:else}
    {#each sorted as j (j.id)}
      {@const running = isRunning(j)}
      <article class="job" class:paused={!j.enabled} data-testid="job-card">
        <button class="job-head" onclick={() => toggle(j.id)} aria-expanded={!!open[j.id]}>
          <div class="job-title">{title(j)}</div>
          <div class="job-sched">
            {j.schedule_display || j.schedule?.display || j.schedule?.expr || ''}
            {#if profiles.size > 1 && (j.profile || j.profile_name)}<span class="prof">· {j.profile || j.profile_name}</span>{/if}
          </div>
          <div class="job-status">
            {#if running}
              <span class="badge working" data-testid="job-state">Running</span>
            {:else if !j.enabled}
              <span class="badge muted" data-testid="job-state">Paused</span>
            {:else if failed(j)}
              <span class="badge bad" data-testid="job-state">Last run failed</span>
            {:else}
              <span class="badge okay" data-testid="job-state">Active</span>
            {/if}
            {#if j.last_run_at}<span class="when">ran {relativeTime(epoch(j.last_run_at))}</span>{/if}
            {#if j.enabled && j.next_run_at && !running}<span class="when">· next {until(j.next_run_at)}</span>{/if}
          </div>
          {#if failed(j) && j.last_error}<div class="err">{j.last_error}</div>{/if}
        </button>

        <div class="actions">
          {#if running}
            <button class="act danger" disabled={!!busy[j.id]} onclick={() => act(j, 'cancel')} data-testid="job-stop">
              {busy[j.id] === 'cancel' ? 'Stopping…' : '■ Stop run'}
            </button>
          {:else}
            <button class="act primary" disabled={!!busy[j.id]} onclick={() => act(j, 'trigger')} data-testid="job-run">
              {busy[j.id] === 'trigger' ? 'Starting…' : '▶ Run now'}
            </button>
          {/if}
          {#if j.enabled}
            <button class="act" disabled={!!busy[j.id]} onclick={() => act(j, 'pause')} data-testid="job-pause">Pause</button>
          {:else}
            <button class="act" disabled={!!busy[j.id]} onclick={() => act(j, 'resume')} data-testid="job-resume">Resume</button>
          {/if}
          <button class="act ghost" onclick={() => toggle(j.id)}>{open[j.id] ? 'Less' : 'Details'}</button>
        </div>

        {#if open[j.id]}
          <div class="details" data-testid="job-details">
            {#if j.prompt}
              <div class="lbl">Asks Hermes</div>
              <div class="body">{j.prompt}</div>
            {/if}
            {#if j.script}
              <div class="lbl">Command</div>
              <code class="body mono">{j.script}</code>
            {/if}
            <div class="facts">
              {#if j.model}<span>Model <b>{j.model}</b></span>{/if}
              {#if j.deliver}<span>Sends to <b>{j.deliver === 'local' ? 'saved only' : j.deliver}</b></span>{/if}
              {#if j.workdir}<span>In <b class="mono">{j.workdir}</b></span>{/if}
            </div>
            <div class="lbl">Recent runs</div>
            {#if runs[j.id] === 'loading' || runs[j.id] === undefined}
              <div class="dim small"><span class="spinner"></span></div>
            {:else if runs[j.id] === 'error'}
              <div class="dim small">Could not load the runs.</div>
            {:else if Array.isArray(runs[j.id]) && (runs[j.id] as CronRun[]).length === 0}
              <div class="dim small">No runs yet.</div>
            {:else if Array.isArray(runs[j.id])}
              <ul class="runs">
                {#each runs[j.id] as CronRun[] as r, i (r.id ?? i)}
                  {@const o = outcome(r)}
                  <li data-testid="job-run-row">
                    <span class="rstate {o.tone}">{o.text}</span>
                    <span class="rwhen">{relativeTime(epoch(r.started_at))}{took(r) ? ` · ${took(r)}` : ''}</span>
                    {#if r.id && r.message_count != null}
                      <a href={`#/s/${encodeURIComponent(r.id)}`}>Open</a>
                    {/if}
                  </li>
                {/each}
              </ul>
            {/if}
          </div>
        {/if}
      </article>
    {/each}
    <p class="note">These are the jobs Hermes runs with its own scheduler. Jobs in your system's crontab don't show here.</p>
  {/if}
</div>

<style>
  .page { flex: 1; overflow-y: auto; padding: 12px 12px 32px; display: flex; flex-direction: column; gap: 10px; max-width: 860px; width: 100%; margin: 0 auto; }
  .dim { color: var(--text-dim); padding: 8px 4px; font-size: 14px; }
  .dim.small { padding: 4px 0; }
  .job { border: 1px solid var(--border); border-radius: 14px; background: var(--bg-raised); overflow: hidden; }
  .job.paused { opacity: .85; }
  .job-head { display: flex; flex-direction: column; gap: 4px; width: 100%; text-align: left; border: 0; background: transparent; padding: 12px 14px 8px; }
  .job-title { font-weight: 600; overflow-wrap: anywhere; }
  .job-sched { font-size: 14px; color: var(--text-dim); }
  .prof { margin-left: 2px; }
  .job-status { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; margin-top: 2px; }
  .badge.okay { background: color-mix(in srgb, var(--ok) 16%, transparent); color: var(--ok); }
  .badge.bad { background: color-mix(in srgb, var(--danger) 16%, transparent); color: var(--danger); font-weight: 600; }
  .badge.muted { background: var(--bg-sunken); color: var(--text-dim); }
  .when { font-size: 13px; color: var(--text-faint); }
  .err { font-size: 13px; color: var(--danger); overflow-wrap: anywhere; display: -webkit-box; -webkit-line-clamp: 2; line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
  .actions { display: flex; gap: 8px; padding: 0 14px 12px; flex-wrap: wrap; }
  .act { border: 1px solid var(--border); background: var(--bg); border-radius: 10px; padding: 6px 14px; min-height: 38px; font-size: 14px; }
  .act.primary { background: var(--accent); color: var(--accent-text); border-color: transparent; font-weight: 600; }
  .act.danger { color: var(--danger); border-color: color-mix(in srgb, var(--danger) 50%, var(--border)); }
  .act.ghost { border-color: transparent; background: transparent; color: var(--text-dim); margin-left: auto; }
  .act:disabled { opacity: .6; }
  .details { border-top: 1px solid var(--border); padding: 10px 14px 14px; display: flex; flex-direction: column; gap: 6px; }
  .lbl { font-size: 12px; text-transform: uppercase; letter-spacing: .04em; color: var(--text-faint); margin-top: 4px; }
  .body { white-space: pre-wrap; overflow-wrap: anywhere; font-size: 14px; line-height: 1.45; }
  .mono { font-family: var(--mono); font-size: 13px; }
  .facts { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 13px; color: var(--text-dim); }
  .facts b { color: var(--text); font-weight: 500; }
  .runs { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; }
  .runs li { display: flex; align-items: center; gap: 10px; padding: 6px 0; border-bottom: 1px solid color-mix(in srgb, var(--border) 60%, transparent); font-size: 14px; }
  .rstate { font-weight: 600; min-width: 64px; }
  .rstate.ok { color: var(--ok); }
  .rstate.danger { color: var(--danger); }
  .rstate.dim { color: var(--text-dim); }
  .rwhen { color: var(--text-dim); flex: 1; }
  .note { font-size: 13px; color: var(--text-dim); margin: 4px 4px 0; }
</style>
