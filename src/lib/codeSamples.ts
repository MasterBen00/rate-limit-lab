import type { AlgorithmId, LaneConfig } from '../../shared/limiter'

/**
 * Copyable versions of the lab's limiters. Each Lua script mirrors one case of `decide()` in
 * shared/limiter.ts and returns { allowed, remaining, retryAfterMs, resetMs, delayMs }.
 * test/code-samples.test.ts runs every script against `decide()`.
 */

const CLOCK = `-- Redis is the only clock, so app servers cannot disagree about the time.
local time = redis.call('TIME')
local now = time[1] * 1000 + math.floor(time[2] / 1000)`

const LUA: Record<AlgorithmId, string> = {
  'token-bucket': `-- token-bucket.lua
-- KEYS[1] = one key per client
-- ARGV[1] = capacity, ARGV[2] = tokens added per second
local capacity = tonumber(ARGV[1])
local rate = tonumber(ARGV[2])

${CLOCK}

-- A missing key is a full bucket.
local saved = redis.call('HMGET', KEYS[1], 'tokens', 'updated')
local tokens = tonumber(saved[1]) or capacity
local updated = tonumber(saved[2]) or now

-- Refill for the time that has passed.
tokens = math.min(capacity, tokens + math.max(0, now - updated) * rate / 1000)
updated = math.max(now, updated)

local allowed = 0
local retry = 0
if tokens + 1e-9 >= 1 then
  allowed = 1
  tokens = math.max(0, tokens - 1)
else
  retry = math.max(1, math.ceil((1 - tokens) / rate * 1000))
end

-- Expire once the bucket would be full again, plus a one-second margin.
local reset = math.ceil((capacity - tokens) / rate * 1000)
redis.call('HSET', KEYS[1], 'tokens', tokens, 'updated', updated)
redis.call('PEXPIRE', KEYS[1], reset + 1000)

return { allowed, math.floor(tokens + 1e-9), retry, reset, 0 }`,

  'leaky-bucket': `-- leaky-bucket.lua
-- KEYS[1] = one key per client
-- ARGV[1] = queue size, ARGV[2] = requests leaked per second
local capacity = tonumber(ARGV[1])
local interval = 1000 / tonumber(ARGV[2])

${CLOCK}

-- The list holds the time each queued request finishes draining, oldest first.
local first = tonumber(redis.call('LINDEX', KEYS[1], 0))
while first and first <= now do
  redis.call('LPOP', KEYS[1])
  first = tonumber(redis.call('LINDEX', KEYS[1], 0))
end
local queued = redis.call('LLEN', KEYS[1])
local last = tonumber(redis.call('LINDEX', KEYS[1], -1)) or now

local allowed = 0
local retry = 0
local delay = 0
if queued < capacity then
  allowed = 1
  local start = math.max(now, last)
  delay = math.floor(start - now + 0.5)
  last = start + interval
  redis.call('RPUSH', KEYS[1], last)
  queued = queued + 1
else
  retry = math.max(1, math.ceil(first - now))
end

-- Expire once the queue would be empty, plus a one-second margin.
local reset = math.ceil(last - now)
redis.call('PEXPIRE', KEYS[1], reset + 1000)

return { allowed, capacity - queued, retry, reset, delay }`,

  'fixed-window': `-- fixed-window.lua
-- KEYS[1] = one key per client
-- ARGV[1] = limit, ARGV[2] = window in ms
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])

${CLOCK}

-- Windows are aligned to the clock. A new window starts from zero.
local start = math.floor(now / window) * window
local saved = redis.call('HMGET', KEYS[1], 'start', 'count')
local count = 0
if tonumber(saved[1]) == start then
  count = tonumber(saved[2])
end

local reset = start + window - now
local allowed = 0
local retry = 0
if count < limit then
  allowed = 1
  count = count + 1
  redis.call('HSET', KEYS[1], 'start', start, 'count', count)
  -- Expire after this window, plus a one-second margin.
  redis.call('PEXPIRE', KEYS[1], reset + 1000)
else
  retry = reset
end

return { allowed, math.max(0, limit - count), retry, reset, 0 }`,

  'sliding-log': `-- sliding-log.lua
-- KEYS[1] = one key per client
-- ARGV[1] = limit, ARGV[2] = window in ms, ARGV[3] = unique request id
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])

${CLOCK}

-- Drop entries that have left the rolling window.
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now - window)
local count = redis.call('ZCARD', KEYS[1])

local allowed = 0
local retry = 0
if count < limit then
  allowed = 1
  -- The id keeps two requests in the same millisecond as two entries.
  redis.call('ZADD', KEYS[1], now, ARGV[3])
  count = count + 1
else
  -- The oldest entry has to leave the window first.
  local oldest = redis.call('ZRANGE', KEYS[1], count - limit, count - limit, 'WITHSCORES')
  retry = math.max(1, tonumber(oldest[2]) + window - now)
end

-- Expire once the newest entry has left the window, plus a one-second margin.
local newest = redis.call('ZRANGE', KEYS[1], -1, -1, 'WITHSCORES')
local reset = math.max(0, tonumber(newest[2]) + window - now)
redis.call('PEXPIRE', KEYS[1], reset + 1000)

return { allowed, math.max(0, limit - count), retry, reset, 0 }`,

  'sliding-counter': `-- sliding-counter.lua
-- KEYS[1] = one key per client
-- ARGV[1] = limit, ARGV[2] = window in ms
local limit = tonumber(ARGV[1])
local window = tonumber(ARGV[2])

${CLOCK}

-- Load the counters and roll them forward if the window has changed.
local start = math.floor(now / window) * window
local saved = redis.call('HMGET', KEYS[1], 'start', 'current', 'previous')
local current = 0
local previous = 0
if tonumber(saved[1]) == start then
  current = tonumber(saved[2])
  previous = tonumber(saved[3])
elseif tonumber(saved[1]) == start - window then
  previous = tonumber(saved[2])
end

-- Weight the previous window by how much of it is still inside the rolling window.
local weight = 1 - (now - start) / window
local allowed = 0
local retry = 0
if previous * weight + current + 1 <= limit + 1e-9 then
  allowed = 1
  current = current + 1
  redis.call('HSET', KEYS[1], 'start', start, 'current', current, 'previous', previous)
  -- This window still counts during the next one. Keep it until then, plus a margin.
  redis.call('PEXPIRE', KEYS[1], start + 2 * window - now + 1000)
elseif current + 1 <= limit then
  -- Wait until the previous window weighs little enough.
  retry = start + window * (1 - (limit - current - 1) / previous) - now
else
  -- This window is full: wait until it is the previous one and has decayed.
  retry = start + window + window * (1 - (limit - 1) / current) - now
end
if allowed == 0 then
  retry = math.max(1, math.ceil(retry))
end

local reset = 0
if current > 0 then
  reset = start + 2 * window - now
elseif previous > 0 then
  reset = start + window - now
end
local remaining = math.max(0, math.floor(limit - previous * weight - current + 1e-9))

return { allowed, remaining, retry, reset, 0 }`,
}

const NOTES: Record<AlgorithmId, string[]> = {
  'token-bucket': [],
  'leaky-bucket': [
    'This is a queue, like the lab: Redis reserves a slot and the filter waits for it. The lab only reports the delay.',
    'Waiting holds a request thread. Turn on `spring.threads.virtual.enabled` or keep the queue short. A client that disconnects still uses its slot.',
  ],
  'fixed-window': [],
  'sliding-log': ['Redis stores one entry per accepted request, so memory grows with the limit.'],
  'sliding-counter': [],
}

const SHARED_NOTES = [
  'The script runs atomically and uses one key, so it also works in Redis Cluster. It needs Redis 5 or later.',
  'Limits are part of the key, so changing them starts a fresh limiter, as in the lab.',
  'Simplified: clients are identified by IP address. Behind a proxy, configure trusted forwarded headers or use a user id or API key.',
  'If Redis is down, this filter fails the request. Catch the exception if you would rather let traffic through.',
]

function java({ algorithm, params }: LaneConfig): string {
  const usesRate = algorithm === 'token-bucket' || algorithm === 'leaky-bucket'
  const isLog = algorithm === 'sliding-log'
  const isQueue = algorithm === 'leaky-bucket'
  const limitName = algorithm === 'token-bucket' ? 'CAPACITY' : isQueue ? 'QUEUE_SIZE' : 'LIMIT'
  const secondName = algorithm === 'token-bucket' ? 'REFILL_PER_SECOND' : isQueue ? 'LEAK_PER_SECOND' : 'WINDOW_MS'
  const second = usesRate ? params.rate : params.windowMs

  return `// RateLimitFilter.java: Spring Boot 3 or later, with spring-boot-starter-web
// and spring-boot-starter-data-redis.
// Save the Lua script as src/main/resources/${algorithm}.lua
package com.example.ratelimit;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.util.List;
${isLog ? 'import java.util.UUID;\n' : ''}import org.springframework.core.io.ClassPathResource;
import org.springframework.data.redis.core.StringRedisTemplate;
import org.springframework.data.redis.core.script.RedisScript;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

@Component
public class RateLimitFilter extends OncePerRequestFilter {

    private static final String ${limitName} = "${params.limit}";
    private static final String ${secondName} = "${second}";

    @SuppressWarnings("rawtypes")
    private static final RedisScript<List> SCRIPT =
            RedisScript.of(new ClassPathResource("${algorithm}.lua"), List.class);

    private final StringRedisTemplate redis;

    public RateLimitFilter(StringRedisTemplate redis) {
        this.redis = redis;
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response,
            FilterChain chain) throws ServletException, IOException {
        String key = String.join(":", "rate-limit", "${algorithm}",
                ${limitName}, ${secondName}, request.getRemoteAddr());

        // allowed, remaining, retryAfterMs, resetMs, delayMs
        List<?> result = redis.execute(SCRIPT, List.of(key),
                ${limitName}, ${secondName}${isLog ? ', UUID.randomUUID().toString()' : ''});

        response.setHeader("RateLimit-Limit", ${limitName});
        response.setHeader("RateLimit-Remaining", String.valueOf(number(result, 1)));
        response.setHeader("RateLimit-Reset", seconds(number(result, 3)));

        if (number(result, 0) == 0) {
            response.setHeader("Retry-After", seconds(number(result, 2)));
            response.setStatus(429);
            return;
        }
${
  isQueue
    ? `
        // Wait for this request's turn in the queue.
        try {
            Thread.sleep(number(result, 4));
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new ServletException("Interrupted while queued", e);
        }
`
    : ''
}        chain.doFilter(request, response);
    }

    private static long number(List<?> result, int index) {
        return ((Number) result.get(index)).longValue();
    }

    /** Headers use whole seconds, rounded up. */
    private static String seconds(long ms) {
        return String.valueOf((ms + 999) / 1000);
    }
}`
}

export interface CodeSample {
  lua: string
  java: string
  notes: string[]
}

export function codeSample(config: LaneConfig): CodeSample {
  return { lua: LUA[config.algorithm], java: java(config), notes: [...NOTES[config.algorithm], ...SHARED_NOTES] }
}
