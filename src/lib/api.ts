import type { HitRequest, HitResponse, LaneId, StateResponse } from '../../shared/limiter'

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code)
  }
}

export const SHOWN_HEADERS = ['RateLimit-Limit', 'RateLimit-Remaining', 'RateLimit-Reset', 'RateLimit-Policy', 'Retry-After'] as const

export interface HitOutcome {
  status: number
  /** Standard rate-limit headers exactly as the Worker sent them (lane A). */
  headers: Record<string, string>
  body: HitResponse
}

async function fail(res: Response): Promise<never> {
  const data = (await res.json().catch(() => ({}))) as { error?: string }
  throw new ApiError(res.status, data.error ?? 'error')
}

const base = (id: string) => `/api/lab/${encodeURIComponent(id)}`

/** A 429 from the lab limiter is a normal outcome; a 429 from the abuse guard is an error. */
export async function hit(sessionId: string, body: HitRequest): Promise<HitOutcome> {
  const res = await fetch(`${base(sessionId)}/hit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  if (res.status === 429 && res.headers.get('X-Abuse-Guard')) await fail(res)
  if (!res.ok && res.status !== 429) await fail(res)
  const headers: Record<string, string> = {}
  for (const h of SHOWN_HEADERS) {
    const v = res.headers.get(h)
    if (v !== null) headers[h] = v
  }
  return { status: res.status, headers, body: (await res.json()) as HitResponse }
}

export async function getState(sessionId: string): Promise<StateResponse> {
  const res = await fetch(`${base(sessionId)}/state`)
  if (!res.ok) await fail(res)
  return res.json()
}

export async function resetLab(sessionId: string, lane?: LaneId): Promise<void> {
  const q = lane ? `?lane=${lane}` : ''
  const res = await fetch(`${base(sessionId)}/reset${q}`, { method: 'POST' })
  if (!res.ok) await fail(res)
}
