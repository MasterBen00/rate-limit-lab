/**
 * Pure rate-limiter algorithms, shared by the Worker (which makes the real decisions
 * inside a Durable Object) and the browser (which only uses `advance` to animate the
 * last server snapshot between responses). No I/O, no clocks: `now` is always passed in.
 */

export const ALGORITHMS = ['token-bucket', 'leaky-bucket', 'fixed-window', 'sliding-log', 'sliding-counter'] as const
export type AlgorithmId = (typeof ALGORITHMS)[number]

export const LANES = ['a', 'b'] as const
export type LaneId = (typeof LANES)[number]

/** One parameter set for every algorithm; each algorithm reads the fields it needs. */
export interface LimiterParams {
  /** Bucket capacity, queue size, or requests allowed per window. */
  limit: number
  /** Refill rate (token bucket) or leak rate (leaky bucket), per second. */
  rate: number
  /** Window length (window algorithms). */
  windowMs: number
}

export type ParamKey = keyof LimiterParams

export const PARAM_BOUNDS: Record<ParamKey, { min: number; max: number; step: number }> = {
  limit: { min: 1, max: 50, step: 1 },
  rate: { min: 0.5, max: 20, step: 0.5 },
  windowMs: { min: 1000, max: 30_000, step: 1000 },
}

export const PARAMS_USED: Record<AlgorithmId, readonly ParamKey[]> = {
  'token-bucket': ['limit', 'rate'],
  'leaky-bucket': ['limit', 'rate'],
  'fixed-window': ['limit', 'windowMs'],
  'sliding-log': ['limit', 'windowMs'],
  'sliding-counter': ['limit', 'windowMs'],
}

export const DEFAULT_PARAMS: Record<AlgorithmId, LimiterParams> = {
  'token-bucket': { limit: 5, rate: 1, windowMs: 10_000 },
  'leaky-bucket': { limit: 5, rate: 1, windowMs: 10_000 },
  'fixed-window': { limit: 5, rate: 1, windowMs: 5000 },
  'sliding-log': { limit: 5, rate: 1, windowMs: 5000 },
  'sliding-counter': { limit: 5, rate: 1, windowMs: 5000 },
}

export interface LaneConfig {
  algorithm: AlgorithmId
  params: LimiterParams
}

function clamp(n: unknown, key: ParamKey): number | null {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null
  const { min, max } = PARAM_BOUNDS[key]
  return Math.min(max, Math.max(min, n))
}

/** Validates untrusted input. Unknown algorithms or non-numeric params → null; numbers are clamped. */
export function sanitizeConfig(input: unknown): LaneConfig | null {
  if (!input || typeof input !== 'object') return null
  const { algorithm, params } = input as { algorithm?: unknown; params?: unknown }
  if (typeof algorithm !== 'string' || !(ALGORITHMS as readonly string[]).includes(algorithm)) return null
  if (!params || typeof params !== 'object') return null
  const p = params as Record<string, unknown>
  const limit = clamp(p.limit, 'limit')
  const rate = clamp(p.rate, 'rate')
  const windowMs = clamp(p.windowMs, 'windowMs')
  if (limit === null || rate === null || windowMs === null) return null
  return { algorithm: algorithm as AlgorithmId, params: { limit: Math.round(limit), rate, windowMs: Math.round(windowMs) } }
}

/** Two configs with the same key behave identically, so their state can be kept. */
export function configKey(c: LaneConfig): string {
  const used = PARAMS_USED[c.algorithm].map((k) => `${k}=${c.params[k]}`)
  return `${c.algorithm}|${used.join(',')}`
}

// ---- State ----------------------------------------------------------------

export type LimiterState =
  | { algo: 'token-bucket'; tokens: number; updatedAt: number }
  /** `departures[i]` = when the i-th queued request finishes draining (ascending). */
  | { algo: 'leaky-bucket'; departures: number[] }
  | { algo: 'fixed-window'; windowStart: number; count: number }
  /** Timestamps of accepted requests still inside the window (ascending). */
  | { algo: 'sliding-log'; log: number[] }
  | { algo: 'sliding-counter'; windowStart: number; current: number; previous: number }

export interface Decision {
  allowed: boolean
  limit: number
  /** Requests that would still be accepted right now. */
  remaining: number
  /** When denied: ms until a retry can succeed. 0 when allowed. */
  retryAfterMs: number
  /** ms until the limiter is back to its fully-available state. */
  resetMs: number
  /** Leaky bucket only: how long an accepted request waits in the queue. */
  delayMs: number
}

const EPS = 1e-9

export function initialState(algo: AlgorithmId, params: LimiterParams, now: number): LimiterState {
  switch (algo) {
    case 'token-bucket':
      return { algo, tokens: params.limit, updatedAt: now }
    case 'leaky-bucket':
      return { algo, departures: [] }
    case 'fixed-window':
      return { algo, windowStart: windowStartFor(now, params.windowMs), count: 0 }
    case 'sliding-log':
      return { algo, log: [] }
    case 'sliding-counter':
      return { algo, windowStart: windowStartFor(now, params.windowMs), current: 0, previous: 0 }
  }
}

/** Windows are aligned to the epoch, like most fixed-window implementations. */
export function windowStartFor(now: number, windowMs: number): number {
  return Math.floor(now / windowMs) * windowMs
}

/** Moves the state forward to `now` (refill, drain, roll windows, expire log entries). Pure. */
export function advance(state: LimiterState, params: LimiterParams, now: number): LimiterState {
  switch (state.algo) {
    case 'token-bucket': {
      const elapsed = Math.max(0, now - state.updatedAt)
      const tokens = Math.min(params.limit, state.tokens + (elapsed * params.rate) / 1000)
      return { algo: state.algo, tokens, updatedAt: Math.max(now, state.updatedAt) }
    }
    case 'leaky-bucket':
      return { algo: state.algo, departures: state.departures.filter((d) => d > now) }
    case 'fixed-window': {
      const ws = windowStartFor(now, params.windowMs)
      return ws === state.windowStart ? { ...state } : { algo: state.algo, windowStart: ws, count: 0 }
    }
    case 'sliding-log':
      return { algo: state.algo, log: state.log.filter((t) => t > now - params.windowMs) }
    case 'sliding-counter': {
      const ws = windowStartFor(now, params.windowMs)
      if (ws === state.windowStart) return { ...state }
      if (ws === state.windowStart + params.windowMs) {
        return { algo: state.algo, windowStart: ws, current: 0, previous: state.current }
      }
      return { algo: state.algo, windowStart: ws, current: 0, previous: 0 }
    }
  }
}

/** Sliding-window-counter estimate: previous window weighted by its overlap, plus the current one. */
export function slidingEstimate(s: { windowStart: number; current: number; previous: number }, windowMs: number, now: number): number {
  const elapsed = Math.min(1, Math.max(0, (now - s.windowStart) / windowMs))
  return s.previous * (1 - elapsed) + s.current
}

/** Remaining capacity and time-to-full-reset for an (already advanced) state. Pure, non-consuming. */
export function inspect(state: LimiterState, params: LimiterParams, now: number): { remaining: number; resetMs: number } {
  switch (state.algo) {
    case 'token-bucket':
      return {
        remaining: Math.floor(state.tokens + EPS),
        resetMs: Math.max(0, ((params.limit - state.tokens) / params.rate) * 1000),
      }
    case 'leaky-bucket': {
      const last = state.departures.at(-1)
      return { remaining: params.limit - state.departures.length, resetMs: last ? Math.max(0, last - now) : 0 }
    }
    case 'fixed-window':
      return { remaining: Math.max(0, params.limit - state.count), resetMs: state.windowStart + params.windowMs - now }
    case 'sliding-log': {
      const last = state.log.at(-1)
      return {
        remaining: Math.max(0, params.limit - state.log.length),
        resetMs: last !== undefined ? Math.max(0, last + params.windowMs - now) : 0,
      }
    }
    case 'sliding-counter': {
      const est = slidingEstimate(state, params.windowMs, now)
      const resetMs = state.current > 0 ? state.windowStart + 2 * params.windowMs - now : state.previous > 0 ? state.windowStart + params.windowMs - now : 0
      return { remaining: Math.max(0, Math.floor(params.limit - est + EPS)), resetMs }
    }
  }
}

/**
 * The limiter itself: advance to `now`, then try to admit one request.
 * Returns the next state and the decision. Pure.
 */
export function decide(prev: LimiterState, params: LimiterParams, now: number): { state: LimiterState; decision: Decision } {
  const s = advance(prev, params, now)
  const limit = params.limit
  let allowed = false
  let retryAfterMs = 0
  let delayMs = 0
  let next: LimiterState = s

  switch (s.algo) {
    case 'token-bucket': {
      if (s.tokens + EPS >= 1) {
        allowed = true
        next = { ...s, tokens: Math.max(0, s.tokens - 1) }
      } else {
        retryAfterMs = ((1 - s.tokens) / params.rate) * 1000
      }
      break
    }
    case 'leaky-bucket': {
      if (s.departures.length < limit) {
        allowed = true
        const interval = 1000 / params.rate
        const start = Math.max(now, s.departures.at(-1) ?? now)
        delayMs = start - now
        next = { algo: s.algo, departures: [...s.departures, start + interval] }
      } else {
        retryAfterMs = s.departures[0] - now
      }
      break
    }
    case 'fixed-window': {
      if (s.count < limit) {
        allowed = true
        next = { ...s, count: s.count + 1 }
      } else {
        retryAfterMs = s.windowStart + params.windowMs - now
      }
      break
    }
    case 'sliding-log': {
      if (s.log.length < limit) {
        allowed = true
        next = { algo: s.algo, log: [...s.log, now] }
      } else {
        // The oldest entry has to fall out of the window first.
        retryAfterMs = s.log[s.log.length - limit] + params.windowMs - now
      }
      break
    }
    case 'sliding-counter': {
      const w = params.windowMs
      if (slidingEstimate(s, w, now) + 1 <= limit + EPS) {
        allowed = true
        next = { ...s, current: s.current + 1 }
      } else if (s.current + 1 <= limit) {
        // Wait until the previous window's weight has decayed enough.
        const f = 1 - (limit - s.current - 1) / s.previous
        retryAfterMs = s.windowStart + w * f - now
      } else {
        // Current window is full on its own: wait until it is the "previous" one and has decayed.
        const f = 1 - (limit - 1) / s.current
        retryAfterMs = s.windowStart + w + w * f - now
      }
      break
    }
  }

  const { remaining, resetMs } = inspect(next, params, now)
  return {
    state: next,
    decision: {
      allowed,
      limit,
      remaining,
      retryAfterMs: allowed ? 0 : Math.max(1, Math.ceil(retryAfterMs)),
      resetMs: Math.max(0, Math.ceil(resetMs)),
      delayMs: Math.max(0, Math.round(delayMs)),
    },
  }
}

// ---- API shapes -------------------------------------------------------------

export interface LaneResult {
  config: LaneConfig
  decision: Decision
  /** Limiter state right after this decision (server clock). */
  state: LimiterState
}

export interface HitResponse {
  /** Monotonic per session: lets the client ignore out-of-order responses. */
  seq: number
  serverNow: number
  lanes: Partial<Record<LaneId, LaneResult>>
}

export interface StateResponse {
  seq: number
  serverNow: number
  lanes: Partial<Record<LaneId, { config: LaneConfig; state: LimiterState }>>
}

export type HitRequest = Partial<Record<LaneId, LaneConfig>>
