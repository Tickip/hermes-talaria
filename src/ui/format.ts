/** 1234 → "1.2k", 3_400_000 → "3.4M". */
export function compactNumber(n?: number | null): string {
  const v = Number(n || 0)
  if (v < 1000) return String(Math.round(v))
  if (v < 1_000_000) return `${(v / 1000).toFixed(v < 10_000 ? 1 : 0)}k`
  return `${(v / 1_000_000).toFixed(v < 10_000_000 ? 1 : 0)}M`
}

/** Dollars, or '' when there is nothing to show (local models have no price). */
export function money(usd?: number | null): string {
  const v = Number(usd || 0)
  if (!v) return ''
  return v < 0.01 ? '<$0.01' : `$${v.toFixed(2)}`
}

export function relativeTime(epochSeconds: number, now = Date.now()): string {
  if (!epochSeconds) return ''
  const ms = epochSeconds > 1e12 ? epochSeconds : epochSeconds * 1000
  const diff = Math.max(0, now - ms)
  const min = Math.floor(diff / 60_000)
  if (min < 1) return 'now'
  if (min < 60) return `${min}m`
  const h = Math.floor(min / 60)
  if (h < 24) return `${h}h`
  const d = Math.floor(h / 24)
  if (d < 7) return `${d}d`
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
}

export function formatDuration(s?: number): string {
  if (s == null) return ''
  if (s < 1) return `${Math.round(s * 1000)}ms`
  if (s < 60) return `${s.toFixed(1)}s`
  return `${Math.floor(s / 60)}m${Math.round(s % 60)}s`
}

/** "14:32" today, "Tue 14:32" this week, "Nov 3, 14:32" otherwise. */
export function clockTime(epochSeconds?: number, now = new Date()): string {
  if (!epochSeconds) return ''
  const d = new Date(epochSeconds > 1e12 ? epochSeconds : epochSeconds * 1000)
  const time = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })
  const sameDay = d.toDateString() === now.toDateString()
  if (sameDay) return time
  const days = (now.getTime() - d.getTime()) / 86_400_000
  if (days < 6) return `${d.toLocaleDateString(undefined, { weekday: 'short' })} ${time}`
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}, ${time}`
}

export async function copyText(text: string): Promise<boolean> {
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
