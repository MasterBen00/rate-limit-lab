import { reactive, ref, watch } from 'vue'
import {
  DEFAULT_PARAMS,
  configKey,
  initialState,
  type AlgorithmId,
  type Decision,
  type HitRequest,
  type LaneConfig,
  type LaneId,
  type LimiterState,
} from '../../shared/limiter'
import { ApiError, getState, hit, resetLab } from './api'
import { sessionId } from './session'

/** How much history the timeline keeps. */
export const TIMELINE_MS = 30_000

export interface LabEvent {
  /** Server time of the decision. */
  t: number
  allowed: boolean
  delayMs: number
  /** Stable 0..1 jitter so dots don't stack on top of each other. */
  y: number
}

export interface LaneView {
  config: LaneConfig
  /** Last authoritative limiter state from the Durable Object (server clock). */
  state: LimiterState
  seq: number
  events: LabEvent[]
  sent: number
  allowed: number
  dropped: number
  last: Decision | null
}

function makeLane(algorithm: AlgorithmId): LaneView {
  const config: LaneConfig = { algorithm, params: { ...DEFAULT_PARAMS[algorithm] } }
  return { config, state: initialState(algorithm, config.params, Date.now()), seq: 0, events: [], sent: 0, allowed: 0, dropped: 0, last: null }
}

export function useLab(isCompare: () => boolean) {
  const id = sessionId()
  const lanes = reactive<Record<LaneId, LaneView>>({ a: makeLane('token-bucket'), b: makeLane('fixed-window') })
  /** serverNow − clientNow, estimated from the latest response. */
  const offset = ref(0)
  const lastResponse = ref<{ status: number; headers: Record<string, string>; decision: Decision; delayMs: number } | null>(null)
  const error = ref('')
  const inFlight = ref(0)

  const serverNow = () => Date.now() + offset.value

  function clearLane(lane: LaneId) {
    const l = lanes[lane]
    l.state = initialState(l.config.algorithm, l.config.params, serverNow())
    l.seq = 0
    l.events = []
    l.sent = l.allowed = l.dropped = 0
    l.last = null
  }

  // Changing an algorithm or parameter gives that lane a fresh limiter (the server does the same).
  for (const lane of ['a', 'b'] as const) {
    watch(
      () => configKey(lanes[lane].config),
      () => {
        clearLane(lane)
        if (lane === 'a') lastResponse.value = null
      },
    )
  }

  function setAlgorithm(lane: LaneId, algorithm: AlgorithmId) {
    lanes[lane].config = { algorithm, params: { ...DEFAULT_PARAMS[algorithm] } }
  }

  /** Sends one request through the active lane(s). Resolves false when the API refused (abuse guard / error). */
  async function send(): Promise<boolean> {
    const body: HitRequest = { a: { ...lanes.a.config, params: { ...lanes.a.config.params } } }
    if (isCompare()) body.b = { ...lanes.b.config, params: { ...lanes.b.config.params } }
    const active = Object.keys(body) as LaneId[]
    for (const l of active) lanes[l].sent++
    inFlight.value++
    const t0 = Date.now()
    try {
      const res = await hit(id, body)
      const t1 = Date.now()
      offset.value = res.body.serverNow - (t0 + t1) / 2
      error.value = ''
      for (const l of active) {
        const r = res.body.lanes[l]
        const lane = lanes[l]
        // The user changed this lane's config while the request was in flight: stale result.
        if (!r || configKey(r.config) !== configKey(lane.config)) continue
        if (r.decision.allowed) lane.allowed++
        else lane.dropped++
        lane.events.push({ t: res.body.serverNow, allowed: r.decision.allowed, delayMs: r.decision.delayMs, y: Math.random() })
        if (res.body.seq > lane.seq) {
          lane.seq = res.body.seq
          lane.state = r.state
          lane.last = r.decision
        }
        const cutoff = res.body.serverNow - TIMELINE_MS - 2000
        if (lane.events.length > 50 && lane.events[0].t < cutoff) lane.events = lane.events.filter((e) => e.t >= cutoff)
      }
      const a = res.body.lanes.a
      if (a && configKey(a.config) === configKey(lanes.a.config) && res.body.seq >= lanes.a.seq) {
        lastResponse.value = { status: res.status, headers: res.headers, decision: a.decision, delayMs: a.decision.delayMs }
      }
      return true
    } catch (e) {
      for (const l of active) lanes[l].sent--
      error.value =
        e instanceof ApiError && e.code === 'abuse_limited'
          ? 'Slow down: the site-wide abuse guard (separate from the lab limiters) paused your traffic for a few seconds.'
          : 'Could not reach the lab API. Is the Worker running?'
      return false
    } finally {
      inFlight.value--
    }
  }

  async function resetAll() {
    try {
      await resetLab(id)
    } catch {
      /* local reset still happens */
    }
    clearLane('a')
    clearLane('b')
    lastResponse.value = null
    error.value = ''
  }

  /** Pick up where a previous visit left off when the config matches. */
  async function restore() {
    try {
      const s = await getState(id)
      offset.value = s.serverNow - Date.now()
      for (const l of ['a', 'b'] as const) {
        const r = s.lanes[l]
        if (r && configKey(r.config) === configKey(lanes[l].config)) {
          lanes[l].state = r.state
          lanes[l].seq = s.seq
        }
      }
    } catch {
      /* offline or abuse-limited: start fresh */
    }
  }

  return { id, lanes, offset, serverNow, lastResponse, error, inFlight, send, resetAll, restore, setAlgorithm }
}
