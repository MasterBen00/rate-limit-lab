<script setup lang="ts">
import { computed } from 'vue'
import type { LaneView } from '../lib/useLab'

const props = defineProps<{ lane: LaneView }>()
const rate = computed(() => {
  const done = props.lane.allowed + props.lane.dropped
  return done ? `${Math.round((props.lane.allowed / done) * 100)}%` : '—'
})
</script>

<template>
  <dl class="grid grid-cols-4 gap-1.5 sm:gap-2">
    <div class="rounded-2xl border border-line bg-surface-2 px-2 py-2.5 text-center sm:px-3">
      <dt class="eyebrow !text-[0.625rem] !tracking-[0.12em]">Sent</dt>
      <dd class="font-display mt-0.5 text-xl font-bold tabular-nums sm:text-2xl">{{ lane.sent }}</dd>
    </div>
    <div class="rounded-2xl border border-line bg-surface-2 px-2 py-2.5 text-center sm:px-3">
      <dt class="eyebrow !text-[0.625rem] !tracking-[0.12em]">Allowed</dt>
      <dd class="font-display mt-0.5 text-xl font-bold text-ok tabular-nums sm:text-2xl">{{ lane.allowed }}</dd>
    </div>
    <div class="rounded-2xl border border-line bg-surface-2 px-2 py-2.5 text-center sm:px-3">
      <dt class="eyebrow !text-[0.625rem] !tracking-[0.12em]">Dropped</dt>
      <dd class="font-display mt-0.5 text-xl font-bold text-danger tabular-nums sm:text-2xl">{{ lane.dropped }}</dd>
    </div>
    <div class="rounded-2xl border border-line bg-surface-2 px-2 py-2.5 text-center sm:px-3">
      <dt class="eyebrow !text-[0.625rem] !tracking-[0.12em]">Allow&nbsp;%</dt>
      <dd class="font-display text-gradient mt-0.5 text-xl font-bold tabular-nums sm:text-2xl">{{ rate }}</dd>
    </div>
  </dl>
</template>
