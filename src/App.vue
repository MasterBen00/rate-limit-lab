<script setup lang="ts">
import { RouterLink, RouterView } from 'vue-router'
import LogoMark from './components/LogoMark.vue'
import ThemeToggle from './components/ThemeToggle.vue'
</script>

<template>
  <div class="mx-auto flex min-h-dvh w-full max-w-6xl flex-col px-4 sm:px-6">
    <header class="flex items-center justify-between gap-3 py-5 sm:py-7">
      <RouterLink to="/" class="group flex min-w-0 items-center gap-2.5" aria-label="Rate Limit Lab home">
        <LogoMark class="size-9 shrink-0 transition-transform duration-300 group-hover:-rotate-6" />
        <span class="font-display truncate text-[1.35rem] font-bold tracking-tight">Rate Limit Lab</span>
        <span class="chip ml-1 hidden md:inline-flex">5 algorithms · real limiter</span>
      </RouterLink>
      <div class="flex items-center gap-2">
        <RouterLink to="/replay" class="btn btn-ghost btn-sm">Replay</RouterLink>
        <ThemeToggle />
      </div>
    </header>

    <main class="flex-1 pb-16">
      <RouterView v-slot="{ Component }">
        <component :is="Component" />
      </RouterView>
    </main>

    <footer class="flex flex-col items-center justify-between gap-3 border-t border-line py-8 text-sm text-muted sm:flex-row">
      <p>
        Made by
        <a href="https://baniamin.com" class="font-medium text-fg underline decoration-line-strong underline-offset-4 hover:decoration-signal">Baniamin Shams</a>
      </p>
      <p class="eyebrow text-center !tracking-[0.12em]">Live decisions on the server · replay in your browser</p>
    </footer>
  </div>
</template>
