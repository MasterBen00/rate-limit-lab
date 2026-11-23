<script setup lang="ts">
import { computed } from 'vue'

/** Renders `backtick` spans as inline code without v-html. */
const props = defineProps<{ text: string }>()
const parts = computed(() => props.text.split('`').map((s, i) => ({ s, code: i % 2 === 1 })))
</script>

<template>
  <span
    ><template v-for="(p, i) in parts" :key="i"
      ><code v-if="p.code" class="rounded-md bg-surface-2 px-1 py-px font-mono text-[0.86em] text-fg">{{ p.s }}</code
      ><template v-else>{{ p.s }}</template></template
    ></span
  >
</template>
