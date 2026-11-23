<script setup lang="ts">
import { computed } from 'vue'
import { inspect, slidingEstimate, type LaneConfig, type LimiterState } from '../../shared/limiter'
import { formatMs } from '../lib/algorithms'

/** `state` is the last server state already advanced to `now` (server clock). */
const props = defineProps<{ config: LaneConfig; state: LimiterState; now: number }>()

const p = computed(() => props.config.params)
const info = computed(() => inspect(props.state, p.value, props.now))
const cells = computed(() => Array.from({ length: p.value.limit }, (_, i) => i))

const token = computed(() => (props.state.algo === 'token-bucket' ? props.state : null))
const leaky = computed(() => (props.state.algo === 'leaky-bucket' ? props.state : null))
const fixed = computed(() => (props.state.algo === 'fixed-window' ? props.state : null))
const log = computed(() => (props.state.algo === 'sliding-log' ? props.state : null))
const counter = computed(() => (props.state.algo === 'sliding-counter' ? props.state : null))

const leakInterval = computed(() => 1000 / p.value.rate)
/** Progress (0..1) of the request currently draining out of the leaky bucket. */
const leakProgress = computed(() => {
  const first = leaky.value?.departures[0]
  if (first === undefined) return 0
  return Math.min(1, Math.max(0, 1 - (first - props.now) / leakInterval.value))
})

const windowElapsed = computed(() => {
  const s = fixed.value ?? counter.value
  if (!s) return 0
  return Math.min(1, Math.max(0, (props.now - s.windowStart) / p.value.windowMs))
})
const estimate = computed(() => (counter.value ? slidingEstimate(counter.value, p.value.windowMs, props.now) : 0))
const pct = (n: number) => `${Math.max(0, Math.min(100, n * 100)).toFixed(2)}%`
</script>

<template>
  <div class="rounded-[22px] border border-line bg-surface-2/60 p-4" aria-live="off">
    <!-- Token bucket: a tank that drains per request and refills continuously -->
    <div v-if="token" class="flex items-stretch gap-4 sm:gap-6">
      <div class="relative h-36 w-20 shrink-0 overflow-hidden rounded-[18px] border border-line-strong bg-ink/60 sm:w-24" role="img" :aria-label="`${token.tokens.toFixed(1)} of ${p.limit} tokens`">
        <div class="bg-signal absolute inset-x-0 bottom-0 opacity-85 viz-anim" :style="{ height: pct(token.tokens / p.limit) }"></div>
        <template v-if="p.limit <= 20">
          <div v-for="i in p.limit - 1" :key="i" class="absolute inset-x-0 border-t border-dashed border-white/15" :style="{ bottom: pct(i / p.limit) }"></div>
        </template>
      </div>
      <div class="flex min-w-0 flex-col justify-between py-1">
        <div>
          <p class="eyebrow">Tokens</p>
          <p class="font-display text-4xl font-bold tabular-nums">{{ token.tokens.toFixed(1) }}<span class="text-lg text-faint"> / {{ p.limit }}</span></p>
        </div>
        <ul class="space-y-1 font-mono text-xs text-muted">
          <li>refill <span class="text-fg">+{{ p.rate }}/s</span></li>
          <li>full in <span class="text-fg">{{ formatMs(info.resetMs) }}</span></li>
          <li>next token <span class="text-fg">{{ token.tokens >= 1 ? 'ready' : formatMs(((1 - token.tokens) / p.rate) * 1000) }}</span></li>
        </ul>
      </div>
    </div>

    <!-- Leaky bucket: a FIFO queue draining at a constant rate -->
    <div v-else-if="leaky">
      <div class="flex items-center justify-between">
        <p class="eyebrow">Queue <span class="text-fg">{{ leaky.departures.length }} / {{ p.limit }}</span></p>
        <p class="font-mono text-xs text-muted">leaks <span class="text-fg">{{ p.rate }}/s</span></p>
      </div>
      <div class="mt-3 flex items-center gap-2">
        <span class="font-mono text-xs text-faint" aria-hidden="true">out ←</span>
        <div class="flex flex-1 flex-wrap gap-1.5" role="img" :aria-label="`${leaky.departures.length} of ${p.limit} queue slots used`">
          <div
            v-for="i in cells"
            :key="i"
            class="relative h-7 min-w-3 flex-1 basis-3 overflow-hidden rounded-lg border sm:h-8"
            :class="i < leaky.departures.length ? 'border-warn/40 bg-warn/20' : 'border-line bg-ink/40'"
          >
            <div v-if="i === 0 && leaky.departures.length" class="absolute inset-y-0 left-0 bg-warn/70 viz-anim" :style="{ width: pct(1 - leakProgress) }"></div>
          </div>
        </div>
        <span class="font-mono text-xs text-faint" aria-hidden="true">← in</span>
      </div>
      <ul class="mt-3 flex flex-wrap gap-x-5 gap-y-1 font-mono text-xs text-muted">
        <li>next leaves in <span class="text-fg">{{ leaky.departures.length ? formatMs(leaky.departures[0] - now) : '—' }}</span></li>
        <li>new arrival waits <span class="text-fg">{{ formatMs(info.resetMs) }}</span></li>
      </ul>
    </div>

    <!-- Fixed window: one counter per clock-aligned window -->
    <div v-else-if="fixed">
      <div class="flex items-center justify-between">
        <p class="eyebrow">Count <span class="text-fg">{{ fixed.count }} / {{ p.limit }}</span></p>
        <p class="font-mono text-xs text-muted">resets in <span class="text-fg">{{ formatMs(fixed.windowStart + p.windowMs - now) }}</span></p>
      </div>
      <div class="mt-3 flex flex-wrap gap-1.5" role="img" :aria-label="`${fixed.count} of ${p.limit} used this window`">
        <div v-for="i in cells" :key="i" class="h-7 min-w-3 flex-1 basis-3 rounded-lg border sm:h-8" :class="i < fixed.count ? 'border-signal/50 bg-signal/45' : 'border-line bg-ink/40'"></div>
      </div>
      <div class="mt-3">
        <div class="h-1.5 overflow-hidden rounded-full bg-ink/60">
          <div class="bg-signal h-full viz-anim" :style="{ width: pct(windowElapsed) }"></div>
        </div>
        <p class="mt-1.5 flex justify-between font-mono text-[0.6875rem] text-faint"><span>window start</span><span>{{ p.windowMs / 1000 }}s</span></p>
      </div>
    </div>

    <!-- Sliding log: every accepted timestamp inside the rolling window -->
    <div v-else-if="log">
      <div class="flex items-center justify-between">
        <p class="eyebrow">Log <span class="text-fg">{{ log.log.length }} / {{ p.limit }}</span></p>
        <p class="font-mono text-xs text-muted">oldest expires in <span class="text-fg">{{ log.log.length ? formatMs(log.log[0] + p.windowMs - now) : '—' }}</span></p>
      </div>
      <div class="relative mt-3 h-12 overflow-hidden rounded-xl border border-line bg-ink/40" role="img" :aria-label="`${log.log.length} timestamps in the last ${p.windowMs / 1000} seconds`">
        <div
          v-for="(t, i) in log.log"
          :key="`${t}-${i}`"
          class="bg-signal absolute top-2 bottom-2 w-1 -translate-x-1/2 rounded-full"
          :style="{ left: pct((t - (now - p.windowMs)) / p.windowMs) }"
        ></div>
      </div>
      <p class="mt-1.5 flex justify-between font-mono text-[0.6875rem] text-faint"><span>−{{ p.windowMs / 1000 }}s</span><span>now</span></p>
    </div>

    <!-- Sliding window counter: weighted previous window + current window -->
    <div v-else-if="counter">
      <div class="flex items-center justify-between gap-2">
        <p class="eyebrow">Estimate <span class="text-fg">{{ estimate.toFixed(2) }} / {{ p.limit }}</span></p>
        <p class="font-mono text-xs text-muted">window <span class="text-fg">{{ Math.round(windowElapsed * 100) }}%</span></p>
      </div>
      <div class="relative mt-3 h-8 overflow-hidden rounded-xl border border-line bg-ink/40" role="img" :aria-label="`estimate ${estimate.toFixed(2)} of ${p.limit}`">
        <div class="absolute inset-y-0 left-0 flex" :style="{ width: '100%' }">
          <div class="h-full bg-indigo/45 viz-anim" :style="{ width: pct((counter.previous * (1 - windowElapsed)) / p.limit) }"></div>
          <div class="h-full bg-cyan/55 viz-anim" :style="{ width: pct(counter.current / p.limit) }"></div>
        </div>
      </div>
      <p class="mt-2.5 font-mono text-xs leading-relaxed text-muted">
        <span class="text-indigo">prev {{ counter.previous }}</span> × {{ (1 - windowElapsed).toFixed(2) }} +
        <span class="text-cyan">curr {{ counter.current }}</span> = <span class="text-fg">{{ estimate.toFixed(2) }}</span>
      </p>
    </div>
  </div>
</template>
