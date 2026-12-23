<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import type { LaneConfig } from '../../shared/limiter'
import { ALGORITHM_INFO } from '../lib/algorithms'
import { codeSample } from '../lib/codeSamples'
import RichText from './RichText.vue'

const props = defineProps<{ config: LaneConfig; lane?: string }>()

const TABS = [
  { id: 'lua', label: 'Redis Lua' },
  { id: 'java', label: 'Spring Boot' },
] as const
type Tab = (typeof TABS)[number]['id']

const tab = ref<Tab>('lua')
const sample = computed(() => codeSample(props.config))
const code = computed(() => sample.value[tab.value])

const note = ref('')
let timer: ReturnType<typeof setTimeout> | undefined
async function copy() {
  clearTimeout(timer)
  try {
    await navigator.clipboard.writeText(code.value)
    note.value = 'Copied'
  } catch {
    note.value = 'Copy failed. Select the code instead.'
  }
  timer = setTimeout(() => (note.value = ''), 2500)
}
watch(code, () => (note.value = ''))
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <section class="card min-w-0 p-5 sm:p-6" :aria-label="lane ? `Code, lane ${lane}` : 'Code'">
    <p class="eyebrow">Code<template v-if="lane"> · lane {{ lane }}</template></p>
    <h2 class="font-display mt-1 text-2xl font-bold tracking-tight">{{ ALGORITHM_INFO[config.algorithm].name }} in your app</h2>
    <p class="mt-1.5 text-sm text-muted">The same rules as the lab, with your current settings. The Spring Boot filter calls the Redis script.</p>

    <div class="mt-4 flex flex-wrap items-center gap-2">
      <div class="grid grid-cols-2 gap-1 rounded-full border border-line bg-surface-2 p-1" role="radiogroup" aria-label="Code version">
        <button
          v-for="t in TABS"
          :key="t.id"
          type="button"
          role="radio"
          :aria-checked="tab === t.id"
          class="rounded-full px-3 py-2 text-[0.8125rem] font-medium transition-colors"
          :class="tab === t.id ? 'bg-raised text-fg' : 'text-muted hover:text-fg'"
          @click="tab = t.id"
        >
          {{ t.label }}
        </button>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" @click="copy">Copy code</button>
      <span class="text-xs text-muted" role="status">{{ note }}</span>
    </div>

    <pre
      class="scroll-thin mt-4 max-h-[28rem] overflow-auto rounded-2xl border border-line bg-ink/50 p-4 font-mono text-[0.8125rem] leading-relaxed"
      tabindex="0"
      :aria-label="tab === 'lua' ? 'Redis Lua script' : 'Spring Boot filter'"
    ><code>{{ code }}</code></pre>

    <ul class="mt-4 list-disc space-y-1.5 pl-5 text-xs leading-relaxed text-muted">
      <li v-for="n in sample.notes" :key="n"><RichText :text="n" /></li>
    </ul>
  </section>
</template>
