/**
 * Helpers for Hermes's newer session gateway (`dashboard.sessions: gateway`), which names some
 * things differently from the older dashboard socket.
 */

/** The token figures Talaria shows (the older `session.usage` names). */
export interface StatsUsage {
  model?: string
  input?: number
  output?: number
  reasoning?: number
  total?: number
  calls?: number
  context_used?: number
  context_max?: number
  context_percent?: number
  avg_latency_s?: number
  avg_tps?: number
  cache_hit_pct?: number
  compressions?: number
}

/** `session.stats` (session gateway) in the shape of the older `session.usage`. */
export function usageFromStats(st: Record<string, unknown>): StatsUsage {
  const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined)
  const used = num(st.context_tokens) ?? num(st.last_prompt_tokens)
  const max = num(st.context_length) ?? num(st.config_context_length)
  const input = num(st.input_tokens) ?? num(st.prompt_tokens)
  const cacheRead = num(st.cache_read_tokens) ?? 0
  return {
    model: typeof st.model === 'string' ? st.model : undefined,
    input,
    output: num(st.output_tokens) ?? num(st.completion_tokens),
    reasoning: num(st.reasoning_tokens),
    total: num(st.total_tokens),
    calls: num(st.api_calls),
    context_used: used,
    context_max: max,
    context_percent: used !== undefined && max ? Math.round((used / max) * 100) : undefined,
    avg_latency_s: num(st.avg_latency_s),
    avg_tps: num(st.tokens_per_s),
    cache_hit_pct: input ? Math.round((cacheRead / (input + cacheRead)) * 100) : undefined,
    compressions: num(st.compression_count),
  }
}
