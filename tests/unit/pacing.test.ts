import { describe, expect, it } from 'vitest'
import { silentCheckInterval } from '../../src/core/pacing'

describe('checks on a quiet running turn', () => {
  it('space out as the silence grows', () => {
    expect(silentCheckInterval(15_000)).toBe(10_000)
    expect(silentCheckInterval(2 * 60_000)).toBe(30_000)
    expect(silentCheckInterval(10 * 60_000)).toBe(60_000)
    expect(silentCheckInterval(3 * 3600_000)).toBe(120_000)
  })

  it('a three-hour silent turn needs about 100 checks instead of about 1,080', () => {
    let checks = 0
    let last = 0
    for (let t = 10_000; t <= 3 * 3600_000; t += 2_000) {
      if (t - last > silentCheckInterval(t)) {
        checks++
        last = t
      }
    }
    expect(checks).toBeLessThan(110)
    expect(checks).toBeGreaterThan(90)
  })
})
