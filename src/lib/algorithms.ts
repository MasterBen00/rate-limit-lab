import type { AlgorithmId, ParamKey } from '../../shared/limiter'

export interface AlgorithmInfo {
  name: string
  short: string
  tagline: string
  how: string[]
  pros: string[]
  cons: string[]
  usedBy: string
}

export const ALGORITHM_INFO: Record<AlgorithmId, AlgorithmInfo> = {
  'token-bucket': {
    name: 'Token bucket',
    short: 'Token',
    tagline: 'Spend a token per request; tokens drip back in at a steady rate.',
    how: [
      'The bucket starts full with `capacity` tokens.',
      'Each request takes one token. No token, no entry.',
      'Tokens refill continuously at `rate` per second, up to capacity.',
    ],
    pros: ['Allows short bursts up to capacity, then enforces the average rate', 'O(1) memory: two numbers per client', 'Easy to explain as "N requests, refilling R/s"'],
    cons: ['Two knobs to tune', 'A full bucket lets a burst of `capacity` through at once'],
    usedBy: 'API gateways (AWS API Gateway documents its throttling as a token bucket), Stripe-style API limiters, network traffic shaping.',
  },
  'leaky-bucket': {
    name: 'Leaky bucket',
    short: 'Leaky',
    tagline: 'Requests join a queue that drains at a fixed rate. A full queue overflows.',
    how: [
      'Accepted requests wait in a FIFO queue holding at most `capacity` requests.',
      'The queue leaks one request every 1 / `rate` seconds, so output is perfectly smooth.',
      'When the queue is full, new requests are dropped.',
    ],
    pros: ['Smooth, constant output rate protects fragile backends', 'Bursts are absorbed as queueing delay instead of rejected'],
    cons: ['Queued requests get extra latency (shown as delay here)', 'A burst can fill the queue and starve newer requests'],
    usedBy: 'NGINX `limit_req` (described as a leaky bucket), Shopify’s REST Admin API, traffic policing in networking gear.',
  },
  'fixed-window': {
    name: 'Fixed window',
    short: 'Fixed',
    tagline: 'Count requests per clock-aligned window. The counter resets at each boundary.',
    how: [
      'Time is cut into windows of `window` length (aligned to the clock).',
      'Each request increments the current window’s counter.',
      'Once the counter reaches `limit`, everything is denied until the next window.',
    ],
    pros: ['Dead simple: one counter and one timestamp', 'Cheap in Redis (`INCR` + `EXPIRE`)', 'Clear "resets at" time for clients'],
    cons: ['Boundary burst: up to 2× limit can pass around a window edge', 'Everyone’s quota resets at the same instant (thundering herd)'],
    usedBy: 'Simple per-hour or per-day API quotas, many hand-rolled Redis limiters.',
  },
  'sliding-log': {
    name: 'Sliding window log',
    short: 'Log',
    tagline: 'Remember the timestamp of every accepted request in the last window.',
    how: [
      'Keep a log of timestamps for accepted requests.',
      'Drop entries older than `window`.',
      'Allow the request only if fewer than `limit` entries remain.',
    ],
    pros: ['Exact: never more than `limit` in any rolling window', 'No boundary bursts'],
    cons: ['Memory grows with the limit (one entry per request)', 'More work per request than a counter'],
    usedBy: 'Precise limiters on Redis sorted sets (`ZADD` + `ZREMRANGEBYSCORE`), login-attempt throttles where accuracy matters.',
  },
  'sliding-counter': {
    name: 'Sliding window counter',
    short: 'Counter',
    tagline: 'Blend the previous window’s count (weighted by overlap) with the current one.',
    how: [
      'Keep counters for the current and the previous fixed window.',
      'Estimate = previous × (portion of it still inside the rolling window) + current.',
      'Allow while the estimate stays within `limit`.',
    ],
    pros: ['Smooths the fixed-window boundary burst', 'Still O(1): two counters', 'Good accuracy when traffic is roughly uniform'],
    cons: ['An approximation: assumes the previous window’s requests were evenly spread', 'Slightly harder to explain to API consumers'],
    usedBy: 'Cloudflare described this approach for its rate limiting at scale; common in CDN and edge limiters.',
  },
}

export const PARAM_LABEL: Record<AlgorithmId, Partial<Record<ParamKey, string>>> = {
  'token-bucket': { limit: 'Capacity', rate: 'Refill rate' },
  'leaky-bucket': { limit: 'Queue size', rate: 'Leak rate' },
  'fixed-window': { limit: 'Limit', windowMs: 'Window' },
  'sliding-log': { limit: 'Limit', windowMs: 'Window' },
  'sliding-counter': { limit: 'Limit', windowMs: 'Window' },
}

export function formatParam(key: ParamKey, v: number): string {
  if (key === 'windowMs') return `${v / 1000}s`
  if (key === 'rate') return `${v}/s`
  return String(v)
}

export function formatMs(ms: number): string {
  if (ms <= 0) return '0s'
  if (ms < 1000) return `${Math.round(ms)}ms`
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`
}
