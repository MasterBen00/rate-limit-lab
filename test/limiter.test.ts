import { describe, expect, it } from 'vitest'
import { advance, configKey, decide, initialState, inspect, sanitizeConfig, type AlgorithmId, type LimiterParams, type LimiterState } from '../shared/limiter'

const T = 1_000_000_000_000 // aligned to every window size used below

function run(algo: AlgorithmId, params: LimiterParams, times: number[]) {
  let s: LimiterState = initialState(algo, params, times[0])
  return times.map((t) => {
    const r = decide(s, params, t)
    s = r.state
    return r.decision
  })
}
const allowedOf = (ds: { allowed: boolean }[]) => ds.map((d) => d.allowed)

describe('token bucket', () => {
  const p = { limit: 3, rate: 1, windowMs: 1000 }
  it('allows a burst up to capacity, then denies', () => {
    const ds = run('token-bucket', p, [T, T, T, T])
    expect(allowedOf(ds)).toEqual([true, true, true, false])
    expect(ds[2].remaining).toBe(0)
    expect(ds[3].retryAfterMs).toBe(1000)
  })
  it('refills at the configured rate', () => {
    expect(allowedOf(run('token-bucket', p, [T, T, T, T + 999, T + 1000]))).toEqual([true, true, true, false, true])
  })
  it('never exceeds capacity after idling', () => {
    const s = advance(initialState('token-bucket', p, T), p, T + 60_000)
    expect(s.algo === 'token-bucket' && s.tokens).toBe(3)
  })
})

describe('leaky bucket', () => {
  const p = { limit: 2, rate: 2, windowMs: 1000 } // 500 ms per request
  it('queues up to capacity with increasing delay, then drops', () => {
    const ds = run('leaky-bucket', p, [T, T, T])
    expect(allowedOf(ds)).toEqual([true, true, false])
    expect(ds.map((d) => d.delayMs).slice(0, 2)).toEqual([0, 500])
    expect(ds[2].retryAfterMs).toBe(500)
  })
  it('frees a slot as the queue drains', () => {
    expect(allowedOf(run('leaky-bucket', p, [T, T, T + 499, T + 500]))).toEqual([true, true, false, true])
  })
})

describe('fixed window', () => {
  const p = { limit: 3, rate: 1, windowMs: 1000 }
  it('denies after the limit and resets at the boundary', () => {
    const ds = run('fixed-window', p, [T, T + 100, T + 200, T + 300, T + 1000])
    expect(allowedOf(ds)).toEqual([true, true, true, false, true])
    expect(ds[3].retryAfterMs).toBe(700)
  })
  it('lets 2x limit through around a boundary (the known flaw)', () => {
    const ds = run('fixed-window', p, [T + 900, T + 950, T + 990, T + 1000, T + 1010, T + 1020])
    expect(ds.every((d) => d.allowed)).toBe(true)
  })
})

describe('sliding window log', () => {
  const p = { limit: 3, rate: 1, windowMs: 1000 }
  it('never allows more than limit in any rolling window', () => {
    const ds = run('sliding-log', p, [T + 900, T + 950, T + 990, T + 1000, T + 1899, T + 1900])
    expect(allowedOf(ds)).toEqual([true, true, true, false, false, true])
    expect(ds[3].retryAfterMs).toBe(900)
  })
})

describe('sliding window counter', () => {
  const p = { limit: 4, rate: 1, windowMs: 1000 }
  it('weights the previous window by its overlap', () => {
    // 4 in the first window, then at 25% into the next window: estimate = 4*0.75 = 3 → one more allowed.
    const ds = run('sliding-counter', p, [T, T + 1, T + 2, T + 3, T + 1250, T + 1250])
    expect(allowedOf(ds)).toEqual([true, true, true, true, true, false])
  })
  it('smooths the fixed-window boundary burst', () => {
    const ds = run('sliding-counter', p, [T + 900, T + 950, T + 990, T + 995, T + 1000, T + 1010])
    expect(allowedOf(ds)).toEqual([true, true, true, true, false, false])
  })
  it('retry-after points at the first instant that succeeds', () => {
    const ds = run('sliding-counter', p, [T, T, T, T, T + 1000])
    const retry = ds[4].retryAfterMs
    let s = initialState('sliding-counter', p, T)
    for (let i = 0; i < 4; i++) s = decide(s, p, T).state
    expect(decide(s, p, T + 1000 + retry - 2).decision.allowed).toBe(false)
    expect(decide(s, p, T + 1000 + retry).decision.allowed).toBe(true)
  })
})

describe('inspect and config', () => {
  it('reports remaining without consuming', () => {
    const p = { limit: 5, rate: 1, windowMs: 1000 }
    const s = initialState('fixed-window', p, T)
    expect(inspect(s, p, T).remaining).toBe(5)
    expect(inspect(s, p, T).remaining).toBe(5)
  })
  it('sanitizes untrusted configs', () => {
    expect(sanitizeConfig({ algorithm: 'nope', params: { limit: 1, rate: 1, windowMs: 1000 } })).toBeNull()
    expect(sanitizeConfig({ algorithm: 'token-bucket', params: { limit: 'x', rate: 1, windowMs: 1000 } })).toBeNull()
    expect(sanitizeConfig({ algorithm: 'token-bucket', params: { limit: 999, rate: 0, windowMs: 5 } })).toEqual({
      algorithm: 'token-bucket',
      params: { limit: 50, rate: 0.5, windowMs: 1000 },
    })
  })
  it('config key ignores parameters the algorithm does not use', () => {
    const a = { algorithm: 'token-bucket' as const, params: { limit: 3, rate: 1, windowMs: 1000 } }
    expect(configKey(a)).toBe(configKey({ ...a, params: { ...a.params, windowMs: 9000 } }))
    expect(configKey(a)).not.toBe(configKey({ ...a, params: { ...a.params, rate: 2 } }))
  })
})
