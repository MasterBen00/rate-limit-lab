import { DurableObject } from 'cloudflare:workers'
import {
  LANES,
  advance,
  configKey,
  decide,
  initialState,
  type HitRequest,
  type HitResponse,
  type LaneConfig,
  type LaneId,
  type LimiterState,
  type StateResponse,
} from '../shared/limiter'

/** Idle sessions wipe themselves after this long. */
const IDLE_MS = 60 * 60 * 1000

interface Lane {
  key: string
  config: LaneConfig
  state: LimiterState
}

/**
 * One instance per lab session. A Durable Object is single-threaded, and the
 * synchronous SQLite-backed KV API means each decision is read → decide → write
 * with no await in between: concurrent requests (a burst) are strictly serialized,
 * exactly as a production limiter would need.
 */
export class LabSession extends DurableObject<Env> {
  private kv = this.ctx.storage.kv

  hit(req: HitRequest): HitResponse {
    const now = Date.now()
    const seq = (this.kv.get<number>('seq') ?? 0) + 1
    const out: HitResponse = { seq, serverNow: now, lanes: {} }

    for (const id of LANES) {
      const config = req[id]
      if (!config) continue
      const key = configKey(config)
      const prev = this.kv.get<Lane>(`lane:${id}`)
      // Changing the algorithm or its parameters starts that lane from a fresh limiter.
      const state = prev && prev.key === key ? prev.state : initialState(config.algorithm, config.params, now)
      const { state: next, decision } = decide(state, config.params, now)
      this.kv.put(`lane:${id}`, { key, config, state: next } satisfies Lane)
      out.lanes[id] = { config, decision, state: next }
    }

    this.kv.put('seq', seq)
    void this.ctx.storage.setAlarm(now + IDLE_MS)
    return out
  }

  snapshot(): StateResponse {
    const now = Date.now()
    const out: StateResponse = { seq: this.kv.get<number>('seq') ?? 0, serverNow: now, lanes: {} }
    for (const id of LANES) {
      const lane = this.kv.get<Lane>(`lane:${id}`)
      if (lane) out.lanes[id] = { config: lane.config, state: advance(lane.state, lane.config.params, now) }
    }
    return out
  }

  reset(lane?: LaneId): void {
    if (lane) this.kv.delete(`lane:${lane}`)
    else for (const id of LANES) this.kv.delete(`lane:${id}`)
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll()
  }
}
