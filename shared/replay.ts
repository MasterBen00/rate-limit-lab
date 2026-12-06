import { decide, initialState, type Decision, type LaneConfig } from './limiter'

export const MAX_TRACE_REQUESTS = 250
export const LIVE_TRACE_KEY = 'rate-limit-lab:replay'

export function parseTrace(input: string): number[] {
  const values = input.trim().split(/[\s,]+/)
  if (values.length > MAX_TRACE_REQUESTS) throw new Error(`Use at most ${MAX_TRACE_REQUESTS} requests.`)
  const timestamps = values.map((value) => /^\d+$/.test(value) ? Number(value) : NaN)
  if (timestamps.some((time, index) =>
    !Number.isSafeInteger(time) || time < 0 || time > Number.MAX_SAFE_INTEGER - 60_000 ||
    (index > 0 && time < timestamps[index - 1]),
  )) throw new Error('Enter ascending, non-negative whole millisecond timestamps. Equal times are allowed.')
  return timestamps
}

export function boundaryTrace(windowMs: number, limit: number): number[] {
  return [...Array<number>(limit).fill(windowMs - 1), ...Array<number>(limit).fill(windowMs)]
}

export function replayTrace(config: LaneConfig, timestamps: readonly number[]) {
  const { algorithm, params } = config
  let state = initialState(algorithm, params, 0)
  return timestamps.map((time) => {
    const result = decide(state, params, time)
    state = result.state
    return { time, ...result }
  })
}

export function formatReplayDecision({ allowed, delayMs, retryAfterMs }: Decision): string {
  if (!allowed) return `Denied · retry in ${retryAfterMs} ms`
  return delayMs > 0 ? `Allowed · queued for ${delayMs} ms` : 'Allowed'
}
