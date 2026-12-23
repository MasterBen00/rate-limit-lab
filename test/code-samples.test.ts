import { describe, expect, it } from 'vitest'
import { ALGORITHMS, DEFAULT_PARAMS, PARAMS_USED, decide, initialState, type LimiterParams } from '../shared/limiter'
import { codeSample } from '../src/lib/codeSamples'

/** Just enough Redis for the scripts. Replies are strings or integers, as in Redis; missing values are false. */
class FakeRedis {
  now = 0
  data = new Map<string, unknown>()
  expiresAt = new Map<string, number>()

  private get<T>(key: string, empty: T): T {
    if ((this.expiresAt.get(key) ?? Infinity) <= this.now) {
      this.data.delete(key)
      this.expiresAt.delete(key)
    }
    if (!this.data.has(key)) this.data.set(key, empty)
    return this.data.get(key) as T
  }

  call = (command: string, ...args: (string | number)[]): unknown => {
    const key = String(args[0])
    const rest = args.slice(1)
    const zset = () => [...this.get(key, new Map<string, number>())].sort((a, b) => a[1] - b[1])
    switch (command) {
      case 'TIME':
        return lua([String(Math.floor(this.now / 1000)), String((this.now % 1000) * 1000 + 789)])
      case 'HMGET': {
        const hash = this.get(key, new Map<string, string>())
        return lua(rest.map((field) => hash.get(String(field)) ?? false))
      }
      case 'HSET': {
        const hash = this.get(key, new Map<string, string>())
        for (let i = 0; i < rest.length; i += 2) hash.set(String(rest[i]), String(rest[i + 1]))
        return 0
      }
      case 'LINDEX':
        return this.get<string[]>(key, []).at(Number(rest[0])) ?? false
      case 'LPOP':
        return this.get<string[]>(key, []).shift() ?? false
      case 'LLEN':
        return this.get<string[]>(key, []).length
      case 'RPUSH':
        return this.get<string[]>(key, []).push(String(rest[0]))
      case 'ZREMRANGEBYSCORE': {
        const set = this.get(key, new Map<string, number>())
        for (const [member, score] of set) if (score <= Number(rest[1])) set.delete(member)
        return 0
      }
      case 'ZCARD':
        return zset().length
      case 'ZADD':
        this.get(key, new Map<string, number>()).set(String(rest[1]), Number(rest[0]))
        return 1
      case 'ZRANGE': {
        const entry = zset().at(Number(rest[0]))
        return lua(entry ? [entry[0], String(entry[1])] : [])
      }
      case 'PEXPIRE':
        expect(Number.isInteger(rest[0]) && Number(rest[0]) > 0, `PEXPIRE ${rest[0]}`).toBe(true)
        this.expiresAt.set(key, this.now + Number(rest[0]))
        return 1
    }
    throw new Error(`Unexpected command ${command}`)
  }
}

/** Lua tables start at 1. */
const lua = (items: unknown[]) => [undefined, ...items]
const tonumber = (value: unknown) => (typeof value === 'string' || typeof value === 'number' ? Number(value) : null)

/** The scripts use a small part of Lua, so a line-by-line translation is enough to run them here. */
function compile(source: string) {
  const js = source
    .split('\n')
    .map((line) =>
      line
        .replace(/--.*$/, '')
        .replace(/\blocal /, 'let ')
        .replace(/ or /g, ' ?? ')
        .replace(/ == /g, ' === ')
        .replace(/\belseif (.+) then$/, '} else if ($1) {')
        .replace(/\bif (.+) then$/, 'if ($1) {')
        .replace(/\bwhile (.+) do$/, 'while ($1) {')
        .replace(/^(\s*)else$/, '$1} else {')
        .replace(/^(\s*)end$/, '$1}')
        .replace(/ and /g, ' && ')
        .replace(/return \{(.+)\}/, 'return [$1]'),
    )
    .join('\n')
  return new Function('redis', 'KEYS', 'ARGV', 'math', 'tonumber', js) as (...args: unknown[]) => number[]
}

function random(seed: number) {
  return () => (seed = (seed * 16807) % 2147483647) / 2147483647
}

describe.each(ALGORITHMS)('%s sample', (algorithm) => {
  const script = compile(codeSample({ algorithm, params: DEFAULT_PARAMS[algorithm] }).lua)

  it.each([
    { limit: 5, rate: 1, windowMs: 5000 },
    { limit: 1, rate: 0.5, windowMs: 1000 },
    { limit: 7, rate: 3, windowMs: 3000 },
    { limit: 50, rate: 1.5, windowMs: 30_000 },
  ] satisfies LimiterParams[])('makes the same decisions as the lab with %o', (params) => {
    const redis = new FakeRedis()
    const next = random(42)
    let now = 1_700_000_000_123
    let state = initialState(algorithm, params, now)
    let denied = 0
    for (let i = 0; i < 3000; i++) {
      // Mostly bursts, some short gaps, and a few long enough for keys to expire.
      const r = next()
      now += r < 0.6 ? Math.floor(next() * 30) : r < 0.99 ? Math.floor(next() * 900) : Math.floor(next() * 40_000)
      redis.now = now
      const { state: after, decision: d } = decide(state, params, now)
      state = after
      const second = PARAMS_USED[algorithm].includes('rate') ? params.rate : params.windowMs
      const reply = script(redis, lua(['k']), lua([String(params.limit), String(second), `id-${i}`]), Math, tonumber)
      expect(reply.every(Number.isInteger), `integers at ${i}: ${reply}`).toBe(true)
      expect(reply, `request ${i}`).toEqual([d.allowed ? 1 : 0, d.remaining, d.retryAfterMs, d.resetMs, d.delayMs])
      expect(redis.expiresAt.get('k')).toBeGreaterThan(now)
      if (!d.allowed) denied++
    }
    expect(denied).toBeGreaterThan(0)
  })

  it('has a Java version that uses the current settings and this script', () => {
    const { java } = codeSample({ algorithm, params: { limit: 7, rate: 2.5, windowMs: 9000 } })
    expect(java).toContain(`ClassPathResource("${algorithm}.lua")`)
    expect(java).toContain('= "7";')
    expect(java).toContain(PARAMS_USED[algorithm].includes('rate') ? '= "2.5";' : '= "9000";')
    expect(java.includes('UUID.randomUUID()')).toBe(algorithm === 'sliding-log')
    expect(java.includes('Thread.sleep')).toBe(algorithm === 'leaky-bucket')
  })
})
