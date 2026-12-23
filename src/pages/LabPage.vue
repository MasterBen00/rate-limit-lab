<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { RouterLink, useRouter } from 'vue-router'
import { advance, type LaneId } from '../../shared/limiter'
import { LIVE_TRACE_KEY, MAX_TRACE_REQUESTS } from '../../shared/replay'
import CodePanel from '../components/CodePanel.vue'
import ExplainPanel from '../components/ExplainPanel.vue'
import HeadersPanel from '../components/HeadersPanel.vue'
import LaneConfigurator from '../components/LaneConfigurator.vue'
import LaneStats from '../components/LaneStats.vue'
import StateViz from '../components/StateViz.vue'
import TimelineChart from '../components/TimelineChart.vue'
import { ALGORITHM_INFO } from '../lib/algorithms'
import { useLab } from '../lib/useLab'
import { useNow } from '../lib/useNow'

const props = defineProps<{ compare: boolean }>()
const router = useRouter()

const lab = useLab(() => props.compare)
const { lanes, lastResponse, error } = lab
const clientNow = useNow()
const now = computed(() => clientNow.value + lab.offset.value)
const active = computed<LaneId[]>(() => (props.compare ? ['a', 'b'] : ['a']))

/** Last server state, extrapolated to now with the same pure function the Durable Object uses. */
const projected = computed(() => ({
  a: advance(lanes.a.state, lanes.a.config.params, now.value),
  b: advance(lanes.b.state, lanes.b.config.params, now.value),
}))

// ---- Traffic --------------------------------------------------------------
type Pattern = 'steady' | 'spiky'
const burstSize = ref(10)
const streamRate = ref(5)
const pattern = ref<Pattern>('steady')
const running = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
let tick = 0

async function single() {
  await lab.send()
}

async function burst(n = burstSize.value) {
  const results = await Promise.all(Array.from({ length: n }, () => lab.send()))
  if (results.includes(false)) stop()
}

function schedule() {
  if (!running.value) return
  if (pattern.value === 'steady') {
    void lab.send().then((ok) => ok || stop())
    timer = setTimeout(schedule, 1000 / streamRate.value)
  } else {
    // Spiky: a 1 req/s trickle with a burst every 4 seconds.
    if (tick % 16 === 0) void burst()
    else if (tick % 4 === 0) void lab.send().then((ok) => ok || stop())
    tick++
    timer = setTimeout(schedule, 250)
  }
}

function start() {
  if (running.value) return
  running.value = true
  tick = 0
  schedule()
}
function stop() {
  running.value = false
  clearTimeout(timer)
}
function toggleStream() {
  if (running.value) stop()
  else start()
}

function replayLive() {
  const timestamps = lanes.a.events.map((event) => event.t).sort((a, b) => a - b).slice(-MAX_TRACE_REQUESTS)
  if (!timestamps.length) return
  try {
    sessionStorage.setItem(LIVE_TRACE_KEY, JSON.stringify({ timestamps, configs: active.value.map((id) => lanes[id].config) }))
  } catch {
    lab.error.value = 'Browser storage is unavailable. The live trace could not be opened in replay.'
    return
  }
  void router.push({ name: 'replay', query: { source: 'live' } })
}

async function reset() {
  stop()
  await lab.resetAll()
}

onMounted(() => void lab.restore())
onBeforeUnmount(stop)
watch(
  () => props.compare,
  () => reset(),
)
</script>

<template>
  <div>
    <!-- Hero -->
    <section class="rise mx-auto max-w-3xl pt-4 pb-8 text-center sm:pt-10 sm:pb-10">
      <p class="eyebrow mb-5 inline-flex items-center gap-2">
        <span class="pulse-dot inline-block size-1.5 rounded-full bg-cyan text-cyan/50"></span>
        Real limiters · running on the edge
      </p>
      <h1 class="font-display text-[2.4rem] leading-[1.02] font-bold tracking-[-0.03em] text-balance sm:text-6xl">
        Throw traffic at it.<br />
        <span class="text-gradient">Watch it say no.</span>
      </h1>
      <p class="mx-auto mt-5 max-w-xl text-[1.0625rem] leading-relaxed text-pretty text-muted">
        Five rate-limiting algorithms run inside a Durable Object. Every request you send gets a real allow or deny, with real
        <code class="font-mono text-[0.92em] text-fg">RateLimit</code> headers.
      </p>
      <nav class="mt-7 inline-grid grid-cols-2 gap-1 rounded-full border border-line bg-surface-2 p-1" aria-label="Mode">
        <RouterLink
          to="/"
          class="rounded-full px-5 py-2 text-sm font-medium transition-colors"
          :class="!compare ? 'bg-signal text-white shadow-[0_6px_18px_-8px_rgb(91_140_255/0.9)]' : 'text-muted hover:text-fg'"
          >Single</RouterLink
        >
        <RouterLink
          to="/compare"
          class="rounded-full px-5 py-2 text-sm font-medium transition-colors"
          :class="compare ? 'bg-signal text-white shadow-[0_6px_18px_-8px_rgb(91_140_255/0.9)]' : 'text-muted hover:text-fg'"
          >Compare</RouterLink
        >
      </nav>
    </section>

    <!-- Traffic controls -->
    <section class="rise card card-glow p-4 sm:p-6" style="animation-delay: 40ms" aria-label="Traffic">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <h2 class="font-display text-lg font-semibold tracking-tight">Send traffic</h2>
        <button type="button" class="btn btn-ghost btn-sm mt-2" :disabled="!lanes.a.events.length" @click="replayLive">Replay recent requests</button>
        <p class="font-mono text-xs text-faint">
          <template v-if="compare">same request → both limiters, same instant</template>
          <template v-else>POST /api/lab/:session/hit</template>
        </p>
      </div>

      <div class="mt-4 grid gap-4 lg:grid-cols-[auto_1fr_1.3fr] lg:items-end">
        <div class="flex gap-2">
          <button type="button" class="btn btn-primary flex-1 lg:flex-none" @click="single">Send 1</button>
          <button type="button" class="btn btn-danger flex-1 lg:flex-none" title="Clear limiter state and counters" @click="reset">Reset</button>
        </div>

        <div class="flex items-end gap-2">
          <label class="min-w-0 flex-1">
            <span class="eyebrow mb-1.5 flex justify-between px-1"
              ><span>Burst size</span><span class="font-mono text-[0.8125rem] tracking-normal text-fg">{{ burstSize }}</span></span
            >
            <input v-model.number="burstSize" type="range" min="2" max="30" step="1" class="range w-full" aria-label="Burst size" />
          </label>
          <button type="button" class="btn btn-ghost shrink-0" @click="burst()">Burst ×{{ burstSize }}</button>
        </div>

        <div class="flex flex-wrap items-end gap-2">
          <div class="grid shrink-0 grid-cols-2 gap-1 rounded-full border border-line bg-surface-2 p-1" role="radiogroup" aria-label="Stream pattern">
            <button
              v-for="pt in ['steady', 'spiky'] as const"
              :key="pt"
              type="button"
              role="radio"
              :aria-checked="pattern === pt"
              class="rounded-full px-3 py-2 text-[0.8125rem] font-medium capitalize transition-colors"
              :class="pattern === pt ? 'bg-raised text-fg' : 'text-muted hover:text-fg'"
              @click="pattern = pt"
            >
              {{ pt }}
            </button>
          </div>
          <label v-if="pattern === 'steady'" class="min-w-28 flex-1">
            <span class="eyebrow mb-1.5 flex justify-between px-1"
              ><span>Rate</span><span class="font-mono text-[0.8125rem] tracking-normal text-fg">{{ streamRate }}/s</span></span
            >
            <input v-model.number="streamRate" type="range" min="1" max="20" step="1" class="range w-full" aria-label="Stream rate per second" />
          </label>
          <p v-else class="min-w-28 flex-1 pb-2 text-xs leading-snug text-muted">1 req/s, plus a burst of {{ burstSize }} every 4 s</p>
          <button type="button" class="btn shrink-0" :class="running ? 'btn-danger' : 'btn-ghost'" :aria-pressed="running" @click="toggleStream">
            <span v-if="running" class="pulse-dot inline-block size-2 rounded-full bg-danger text-danger/50"></span>
            {{ running ? 'Stop' : 'Stream' }}
          </button>
        </div>
      </div>

      <p v-if="error" class="mt-4 rounded-2xl border border-danger/30 bg-danger/8 px-4 py-3 text-sm text-danger" role="alert">{{ error }}</p>
    </section>

    <!-- Lanes -->
    <div class="mt-6 grid gap-6" :class="compare ? 'lg:grid-cols-2' : ''">
      <section v-for="id in active" :key="id" class="rise card min-w-0 p-4 sm:p-6" style="animation-delay: 80ms" :aria-label="`Lane ${id.toUpperCase()}`">
        <div class="mb-4 flex items-center justify-between gap-3">
          <h2 class="font-display min-w-0 truncate text-xl font-semibold tracking-tight">
            <span v-if="compare" class="text-gradient mr-1.5">{{ id.toUpperCase() }}</span>{{ ALGORITHM_INFO[lanes[id].config.algorithm].name }}
          </h2>
          <span
            v-if="lanes[id].last"
            class="chip shrink-0"
            :class="lanes[id].last!.allowed ? '!border-ok/30 !text-ok' : '!border-danger/30 !text-danger'"
            aria-live="polite"
          >
            {{ lanes[id].last!.allowed ? 'allowed' : `denied · retry ${Math.ceil(lanes[id].last!.retryAfterMs / 100) / 10}s` }}
          </span>
        </div>

        <LaneConfigurator :config="lanes[id].config" :lane="id" @algorithm="lab.setAlgorithm(id, $event)" />

        <div class="mt-5" :class="compare ? 'space-y-4' : 'grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]'">
          <StateViz :config="lanes[id].config" :state="projected[id]" :now="now" />
          <LaneStats :lane="lanes[id]" class="self-start" />
        </div>

        <div class="mt-5">
          <p class="eyebrow mb-2 flex flex-wrap justify-between gap-x-3 px-1">
            <span>Last 30 seconds</span>
            <span class="normal-case tracking-normal text-faint">
              <template v-if="lanes[id].config.algorithm === 'fixed-window' || lanes[id].config.algorithm === 'sliding-counter'">dashed = window edge</template>
              <template v-else-if="lanes[id].config.algorithm === 'leaky-bucket'">amber = time spent queued</template>
              <template v-else-if="lanes[id].config.algorithm === 'sliding-log'">shaded = rolling window</template>
            </span>
          </p>
          <div class="rounded-[20px] border border-line bg-ink/40 p-2">
            <TimelineChart :events="lanes[id].events" :now="now" :config="lanes[id].config" />
          </div>
        </div>
      </section>
    </div>

    <!-- Explanations + headers -->
    <div class="mt-6 grid gap-6" :class="compare ? 'lg:grid-cols-2' : 'lg:grid-cols-[1.4fr_1fr]'">
      <ExplainPanel v-for="id in active" :key="id" :algorithm="lanes[id].config.algorithm" :lane="compare ? id.toUpperCase() : undefined" />
      <HeadersPanel :response="lastResponse" :compare="compare" :class="compare ? 'lg:col-span-2' : 'self-start'" />
    </div>

    <!-- Code -->
    <div class="mt-6 grid gap-6" :class="compare ? 'lg:grid-cols-2' : ''">
      <CodePanel v-for="id in active" :key="id" :config="lanes[id].config" :lane="compare ? id.toUpperCase() : undefined" />
    </div>
  </div>
</template>
