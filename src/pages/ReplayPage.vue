<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import { DEFAULT_PARAMS, sanitizeConfig, type AlgorithmId, type LaneConfig } from '../../shared/limiter'
import {
  LIVE_TRACE_KEY, MAX_TRACE_REQUESTS, SHARE_REPLAY_PREFIX, boundaryTrace, formatReplayDecision,
  parseTrace, readReplayHash, replayHash, replayTrace,
} from '../../shared/replay'
import LaneConfigurator from '../components/LaneConfigurator.vue'

const route = useRoute()
const laneIds = ['a', 'b'] as const
const newConfig = (algorithm: AlgorithmId): LaneConfig => ({ algorithm, params: { ...DEFAULT_PARAMS[algorithm] } })
const configs = ref({ a: newConfig('fixed-window'), b: newConfig('sliding-log') })
const text = ref(boundaryTrace(configs.value.a.params.windowMs, configs.value.a.params.limit).join('\n'))
const cursor = ref(0)
const playing = ref(false)
let timer: ReturnType<typeof setInterval> | undefined
const sourceNote = ref('')
const shareNote = ref('')
const manualLink = ref('')

function loadLiveTrace() {
  sourceNote.value = 'No live trace is available. The boundary preset is ready to replay.'
  try {
    const saved = JSON.parse(sessionStorage.getItem(LIVE_TRACE_KEY) ?? 'null') as { timestamps?: number[]; configs?: unknown[] } | null
    if (saved?.timestamps?.length) {
      text.value = parseTrace(saved.timestamps.join(' ')).join('\n')
      configs.value.a = sanitizeConfig(saved.configs?.[0]) ?? configs.value.a
      configs.value.b = sanitizeConfig(saved.configs?.[1]) ?? configs.value.b
      sourceNote.value = 'Loaded server timestamps from your recent live requests. Playback starts with fresh limiter state.'
    }
  } catch {
    sourceNote.value = 'The saved trace could not be loaded. The boundary preset is ready to replay.'
  }
}

const trace = computed(() => {
  try { return { times: parseTrace(text.value), error: '' } }
  catch (error) { return { times: [], error: error instanceof Error ? error.message : 'Enter valid timestamps.' } }
})
const rows = computed(() => {
  const times = trace.value.times
  const a = replayTrace(configs.value.a, times)
  const b = replayTrace(configs.value.b, times)
  return times.map((time, index) => ({ time, a: a[index].decision, b: b[index].decision }))
})
const shown = computed(() => rows.value.slice(0, cursor.value))
const complete = computed(() => cursor.value >= rows.value.length)

async function copyReplayLink() {
  const url = new URL(window.location.href)
  url.search = ''
  url.hash = replayHash(trace.value.times, configs.value.a, configs.value.b)
  manualLink.value = ''
  shareNote.value = ''
  try {
    await navigator.clipboard.writeText(url.href)
    shareNote.value = 'Replay link copied.'
  } catch {
    manualLink.value = url.href
    shareNote.value = 'Copy the replay link from the field below.'
  }
}

function pause() {
  clearInterval(timer)
  playing.value = false
}
function step() {
  if (!complete.value) cursor.value++
  if (complete.value) pause()
}
function play() {
  if (!rows.value.length || playing.value) return
  if (complete.value) cursor.value = 0
  playing.value = true
  timer = setInterval(step, 220)
}
function reset() {
  pause()
  cursor.value = 0
}
function loadBoundary() {
  configs.value.a = newConfig('fixed-window')
  configs.value.b = newConfig('sliding-log')
  text.value = boundaryTrace(configs.value.a.params.windowMs, configs.value.a.params.limit).join('\n')
  sourceNote.value = ''
  reset()
}

watch([() => route.hash, () => route.query.source], ([hash, source]) => {
  loadBoundary()
  if (hash.startsWith(SHARE_REPLAY_PREFIX)) {
    const shared = readReplayHash(hash)
    if (shared) {
      configs.value = { a: shared.a, b: shared.b }
      text.value = shared.times.join('\n')
      sourceNote.value = 'Loaded timestamps and both limiter settings from a shared link.'
    } else {
      sourceNote.value = 'This replay link could not be loaded. The boundary preset is ready to replay.'
    }
  } else if (source === 'live') {
    loadLiveTrace()
  }
}, { immediate: true })
watch([text, configs], () => {
  reset()
  shareNote.value = ''
  manualLink.value = ''
}, { deep: true })
onBeforeUnmount(pause)
</script>

<template>
  <div class="space-y-6 pt-4 sm:pt-8">
    <header class="max-w-2xl">
      <h1 class="font-display text-4xl font-bold tracking-tight">Replay request traffic</h1>
      <p class="mt-3 text-muted">Give both limiters the same timestamps and step through their decisions. Playback uses the lab’s limiter logic locally and sends no HTTP requests.</p>
      <div class="mt-3 flex flex-wrap items-center gap-2">
        <RouterLink class="btn btn-ghost btn-sm" to="/">Open live lab</RouterLink>
        <button type="button" class="btn btn-sm" :disabled="Boolean(trace.error)" @click="copyReplayLink">Copy replay link</button>
      </div>
      <p role="status" class="mt-2 text-sm text-muted">{{ shareNote }}</p>
      <input v-if="manualLink" class="field mt-2" aria-label="Replay link" :value="manualLink" readonly @focus="($event.target as HTMLInputElement).select()" />
    </header>
    <section class="card space-y-3 p-4 sm:p-5">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <label for="timestamps" class="font-display text-lg font-semibold">Request timestamps</label>
        <button type="button" class="btn btn-ghost btn-sm" @click="loadBoundary">Load fixed-window boundary preset</button>
      </div>
      <p id="timestamps-help" class="text-sm text-muted">Enter up to {{ MAX_TRACE_REQUESTS }} millisecond timestamps in ascending order, separated by spaces, commas or line breaks. Repeated timestamps represent a burst.</p>
      <p v-if="sourceNote" class="text-sm text-muted">{{ sourceNote }}</p>
      <textarea id="timestamps" v-model="text" rows="5" class="field resize-y font-mono text-sm" spellcheck="false" :aria-invalid="Boolean(trace.error)"
                :aria-describedby="trace.error ? 'timestamps-help timestamps-error' : 'timestamps-help'" />
      <p v-if="trace.error" id="timestamps-error" class="text-sm text-danger" role="alert">{{ trace.error }}</p>
    </section>
    <div class="grid gap-4 lg:grid-cols-2">
      <section v-for="id in laneIds" :key="id" class="card min-w-0 p-4 sm:p-5">
        <h2 class="mb-3 font-display text-lg font-semibold">Lane {{ id.toUpperCase() }}</h2>
        <LaneConfigurator :config="configs[id]" :lane="`replay-${id}`" @algorithm="(algorithm) => configs[id] = newConfig(algorithm)" />
      </section>
    </div>
    <section class="card space-y-3 p-4 sm:p-5" aria-labelledby="replay-results-title">
      <h2 id="replay-results-title" class="font-display text-xl font-semibold">Replay decisions</h2>
      <div class="flex flex-wrap items-center gap-2">
        <button type="button" class="btn btn-primary btn-sm" :disabled="!rows.length" @click="playing ? pause() : play()">{{ playing ? 'Pause' : complete && cursor ? 'Play again' : 'Play' }}</button>
        <button type="button" class="btn btn-sm" :disabled="playing || complete" @click="step">Step</button>
        <button type="button" class="btn btn-ghost btn-sm" :disabled="!cursor && !playing" @click="reset">Reset playback</button>
        <span class="text-sm text-muted">{{ cursor }} / {{ rows.length }} requests</span>
      </div>
      <p role="status" class="text-sm text-muted">
        {{ shown.length ? `Lane A allowed ${shown.filter((row) => row.a.allowed).length}. Lane B allowed ${shown.filter((row) => row.b.allowed).length}.` : 'Step or play to see decisions.' }}
      </p>
      <div v-if="shown.length" class="max-h-80 overflow-auto">
        <table class="w-full text-left text-sm">
          <caption class="sr-only">Limiter decisions by request timestamp</caption>
          <thead class="sticky top-0 bg-surface"><tr class="border-b border-line">
            <th scope="col" class="p-2">Request</th><th scope="col" class="p-2">Timestamp (ms)</th>
            <th scope="col" class="p-2">Lane A</th><th scope="col" class="p-2">Lane B</th>
          </tr></thead>
          <tbody><tr v-for="(row, index) in shown" :key="index" class="border-b border-line">
            <th scope="row" class="p-2 font-normal">{{ index + 1 }}</th><td class="p-2 font-mono">{{ row.time }}</td>
            <td v-for="id in laneIds" :key="id" class="p-2">
              {{ formatReplayDecision(row[id]) }}
            </td>
          </tr></tbody>
        </table>
      </div>
    </section>
  </div>
</template>
