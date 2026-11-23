import { Hono } from 'hono'
import { LANES, sanitizeConfig, type HitRequest, type LaneId } from '../shared/limiter'

import type { LabSession } from './lab-session'
export { LabSession } from './lab-session'

type AppEnv = { Bindings: Env }

// Session ids are generated in the browser with crypto.randomUUID().
const SESSION_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function lab(env: Env, id: string) {
  const ns = env.LABS as DurableObjectNamespace<LabSession>
  return ns.get(ns.idFromName(id))
}

const app = new Hono<AppEnv>().basePath('/api')

app.use('*', async (c, next) => {
  await next()
  c.header('Cache-Control', 'no-store')
  c.header('X-Content-Type-Options', 'nosniff')
  c.header('Referrer-Policy', 'no-referrer')
  c.header('X-Robots-Tag', 'noindex, nofollow')
})

// Abuse guard for the whole lab API (the limiters under test are separate and per session).
app.use('/lab/:sessionId/*', async (c, next) => {
  if (!SESSION_RE.test(c.req.param('sessionId') ?? '')) return c.json({ error: 'bad_session' }, 400)
  const ip = c.req.header('cf-connecting-ip') ?? 'local'
  const { success } = await c.env.API_LIMITER.limit({ key: ip })
  if (!success) {
    c.header('Retry-After', '10')
    c.header('X-Abuse-Guard', '1')
    return c.json({ error: 'abuse_limited' }, 429)
  }
  await next()
})

/**
 * Send one request through the session's limiter(s).
 * Body: { a: {algorithm, params}, b?: {algorithm, params} }. Lane `a` drives the HTTP
 * status and the standard RateLimit headers; lane `b` is evaluated at the same instant.
 */
app.post('/lab/:sessionId/hit', async (c) => {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null)
  if (!body || typeof body !== 'object') return c.json({ error: 'bad_request' }, 400)
  const req: HitRequest = {}
  for (const id of LANES) {
    if (body[id] === undefined) continue
    const cfg = sanitizeConfig(body[id])
    if (!cfg) return c.json({ error: 'bad_config', lane: id }, 400)
    req[id] = cfg
  }
  if (!req.a) return c.json({ error: 'bad_config', lane: 'a' }, 400)

  const res = await lab(c.env, c.req.param('sessionId')).hit(req)
  const a = res.lanes.a!
  const d = a.decision
  const windowS = a.config.algorithm.startsWith('token') || a.config.algorithm.startsWith('leaky')
    ? Math.ceil(a.config.params.limit / a.config.params.rate)
    : Math.ceil(a.config.params.windowMs / 1000)
  c.header('RateLimit-Limit', String(d.limit))
  c.header('RateLimit-Remaining', String(d.remaining))
  c.header('RateLimit-Reset', String(Math.ceil(d.resetMs / 1000)))
  c.header('RateLimit-Policy', `${d.limit};w=${windowS};policy="${a.config.algorithm}"`)
  if (!d.allowed) c.header('Retry-After', String(Math.ceil(d.retryAfterMs / 1000)))
  return c.json(res, d.allowed ? 200 : 429)
})

/** Current limiter state for both lanes, advanced to now. Does not consume anything. */
app.get('/lab/:sessionId/state', async (c) => {
  return c.json(await lab(c.env, c.req.param('sessionId')).snapshot())
})

/** Forget limiter state. Optional ?lane=a|b. */
app.post('/lab/:sessionId/reset', async (c) => {
  const lane = c.req.query('lane')
  if (lane !== undefined && !(LANES as readonly string[]).includes(lane)) return c.json({ error: 'bad_lane' }, 400)
  await lab(c.env, c.req.param('sessionId')).reset(lane as LaneId | undefined)
  return c.json({ ok: true })
})

app.notFound((c) => c.json({ error: 'not_found' }, 404))
app.onError((err, c) => {
  console.error(err)
  return c.json({ error: 'internal' }, 500)
})

export default app satisfies ExportedHandler<Env>
