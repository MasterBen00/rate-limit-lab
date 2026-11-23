<script setup lang="ts">
import { computed } from 'vue'
import type { AlgorithmId } from '../../shared/limiter'
import { ALGORITHM_INFO } from '../lib/algorithms'
import RichText from './RichText.vue'

const props = defineProps<{ algorithm: AlgorithmId; lane?: string }>()
const info = computed(() => ALGORITHM_INFO[props.algorithm])
</script>

<template>
  <section class="card p-5 sm:p-6">
    <p class="eyebrow">How it works<template v-if="lane"> · lane {{ lane }}</template></p>
    <h2 class="font-display mt-1 text-2xl font-bold tracking-tight">{{ info.name }}</h2>
    <p class="mt-1.5 text-sm text-muted">{{ info.tagline }}</p>
    <ol class="mt-4 space-y-2 text-sm leading-relaxed">
      <li v-for="(step, i) in info.how" :key="i" class="flex gap-3">
        <span class="bg-signal mt-0.5 grid size-5 shrink-0 place-items-center rounded-full font-mono text-[0.6875rem] font-semibold text-white">{{ i + 1 }}</span>
        <RichText :text="step" />
      </li>
    </ol>
    <div class="mt-5 grid gap-4 sm:grid-cols-2">
      <div>
        <p class="eyebrow !text-ok">Pros</p>
        <ul class="mt-2 space-y-1.5 text-sm leading-relaxed text-muted">
          <li v-for="(x, i) in info.pros" :key="i" class="flex gap-2"><span class="text-ok" aria-hidden="true">+</span><RichText :text="x" /></li>
        </ul>
      </div>
      <div>
        <p class="eyebrow !text-danger">Cons</p>
        <ul class="mt-2 space-y-1.5 text-sm leading-relaxed text-muted">
          <li v-for="(x, i) in info.cons" :key="i" class="flex gap-2"><span class="text-danger" aria-hidden="true">−</span><RichText :text="x" /></li>
        </ul>
      </div>
    </div>
    <p class="mt-5 border-t border-line pt-4 text-sm leading-relaxed text-muted">
      <span class="eyebrow mr-1.5">Seen in</span><RichText :text="info.usedBy" />
    </p>
  </section>
</template>
