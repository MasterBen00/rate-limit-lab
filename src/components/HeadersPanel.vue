<script setup lang="ts">
import { computed } from 'vue'
import { SHOWN_HEADERS } from '../lib/api'
import type { Decision } from '../../shared/limiter'

const props = defineProps<{
  response: { status: number; headers: Record<string, string>; decision: Decision; delayMs: number } | null
  compare: boolean
}>()

const statusText = computed(() => (props.response?.status === 429 ? 'Too Many Requests' : 'OK'))
</script>

<template>
  <section class="card p-5 sm:p-6">
    <div class="flex items-center justify-between gap-3">
      <h2 class="font-display text-lg font-semibold tracking-tight">Response headers</h2>
      <span class="chip">{{ compare ? 'lane A' : 'last request' }}</span>
    </div>
    <div class="scroll-thin mt-4 overflow-x-auto rounded-2xl border border-line bg-ink/50 p-4 font-mono text-[0.8125rem] leading-relaxed">
      <template v-if="response">
        <p :class="response.status === 429 ? 'text-danger' : 'text-ok'">HTTP/1.1 {{ response.status }} {{ statusText }}</p>
        <p v-for="h in SHOWN_HEADERS" :key="h" :class="response.headers[h] === undefined ? 'text-faint/60' : ''">
          <span class="text-cyan">{{ h }}</span>: <span class="text-fg">{{ response.headers[h] ?? '(not sent)' }}</span>
        </p>
        <p v-if="response.delayMs" class="mt-2 text-warn"># queued {{ response.delayMs }} ms before processing</p>
      </template>
      <p v-else class="text-faint"># Send a request to see the real headers the Worker returns.</p>
    </div>
    <p class="mt-3 text-xs leading-relaxed text-muted">
      Field names follow the IETF <span class="text-fg">RateLimit</span> header draft. <code class="font-mono text-fg">Retry-After</code> is only sent with a 429. Values
      are rounded up to whole seconds, as the headers require.
    </p>
  </section>
</template>
