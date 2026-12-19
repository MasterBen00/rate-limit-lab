import { describe, expect, it } from 'vitest'
import { DEFAULT_PARAMS } from '../shared/limiter'
import { MAX_TRACE_REQUESTS, boundaryTrace, formatReplayDecision, parseTrace, readReplayHash, replayHash, replayTrace } from '../shared/replay'

describe('deterministic replay', () => {
  it('round-trips a full trace and both non-default limiter settings', () => {
    const a = { algorithm: 'leaky-bucket' as const, params: { ...DEFAULT_PARAMS['leaky-bucket'], rate: 2.5 } }
    const b = { algorithm: 'fixed-window' as const, params: { ...DEFAULT_PARAMS['fixed-window'], limit: 12 } }
    const times = Array<number>(MAX_TRACE_REQUESTS).fill(Number.MAX_SAFE_INTEGER - 60_000)
    expect(readReplayHash(replayHash(times, a, b))).toEqual({ times, a, b })
  })

  it('rejects malformed snapshots and invalid timestamps', () => {
    const a = { algorithm: 'fixed-window' as const, params: DEFAULT_PARAMS['fixed-window'] }
    for (const hash of ['#replay=%', '#replay=%5B%5D', replayHash([2, 1], a, a)]) {
      expect(readReplayHash(hash)).toBeNull()
    }
  })

  it('distinguishes queued requests from immediate admissions in the replay', () => {
    const params = { ...DEFAULT_PARAMS['leaky-bucket'], limit: 2, rate: 2 }
    const events = replayTrace({ algorithm: 'leaky-bucket', params }, [0, 0, 0])
    expect(events.map((event) => formatReplayDecision(event.decision))).toEqual([
      'Allowed', 'Allowed · queued for 500 ms', 'Denied · retry in 500 ms',
    ])
  })
  it('shows the fixed-window burst across a boundary and the sliding-log denials', () => {
    const timestamps = boundaryTrace(5000, 5)
    const fixed = replayTrace({ algorithm: 'fixed-window', params: DEFAULT_PARAMS['fixed-window'] }, timestamps)
    const sliding = replayTrace({ algorithm: 'sliding-log', params: DEFAULT_PARAMS['sliding-log'] }, timestamps)
    expect(fixed.map((event) => event.decision.allowed)).toEqual(Array(10).fill(true))
    expect(sliding.map((event) => event.decision.allowed)).toEqual([...Array(5).fill(true), ...Array(5).fill(false)])
    expect(replayTrace({ algorithm: 'fixed-window', params: DEFAULT_PARAMS['fixed-window'] }, timestamps)).toEqual(fixed)
  })

  it('accepts equal times and rejects negative, fractional, or backwards timestamps', () => {
    expect(parseTrace('0, 2\n2 5')).toEqual([0, 2, 2, 5])
    for (const input of ['0 -1', '0 1.5', '4 3', '0 1e3', '']) expect(() => parseTrace(input)).toThrow()
  })
})
