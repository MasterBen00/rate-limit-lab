<script setup lang="ts">
import { ALGORITHMS, PARAM_BOUNDS, PARAMS_USED, type AlgorithmId, type LaneConfig } from '../../shared/limiter'
import { ALGORITHM_INFO, PARAM_LABEL, formatParam } from '../lib/algorithms'

const props = defineProps<{ config: LaneConfig; lane: string }>()
const emit = defineEmits<{ algorithm: [AlgorithmId] }>()

function setParam(key: 'limit' | 'rate' | 'windowMs', e: Event) {
  props.config.params[key] = Number((e.target as HTMLInputElement).value)
}
</script>

<template>
  <div>
    <fieldset>
      <legend class="eyebrow mb-2 px-1">Algorithm</legend>
      <div class="grid grid-cols-2 gap-1 rounded-[20px] border border-line bg-surface-2 p-1 sm:grid-cols-5">
        <label
          v-for="algo in ALGORITHMS"
          :key="algo"
          class="cursor-pointer rounded-full px-2 py-2 text-center text-[0.8125rem] font-medium transition-colors last:col-span-2 sm:last:col-span-1"
          :class="config.algorithm === algo ? 'bg-signal text-white shadow-[0_6px_18px_-8px_rgb(91_140_255/0.9)]' : 'text-muted hover:text-fg'"
          :title="ALGORITHM_INFO[algo].name"
        >
          <input type="radio" class="sr-only" :name="`algo-${lane}`" :value="algo" :checked="config.algorithm === algo" @change="emit('algorithm', algo)" />
          {{ ALGORITHM_INFO[algo].name.replace('Sliding window ', 'Sliding ') }}
        </label>
      </div>
    </fieldset>

    <div class="mt-4 grid gap-4 sm:grid-cols-2">
      <label v-for="key in PARAMS_USED[config.algorithm]" :key="key" class="block">
        <span class="eyebrow mb-1.5 flex items-center justify-between px-1">
          <span>{{ PARAM_LABEL[config.algorithm][key] }}</span>
          <span class="font-mono text-[0.8125rem] tracking-normal normal-case text-fg">{{ formatParam(key, config.params[key]) }}</span>
        </span>
        <input
          type="range"
          class="range w-full"
          :min="PARAM_BOUNDS[key].min"
          :max="PARAM_BOUNDS[key].max"
          :step="PARAM_BOUNDS[key].step"
          :value="config.params[key]"
          :aria-label="`${PARAM_LABEL[config.algorithm][key]} for lane ${lane.toUpperCase()}`"
          @input="setParam(key, $event)"
        />
      </label>
    </div>
  </div>
</template>
