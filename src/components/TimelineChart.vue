<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { LaneConfig } from '../../shared/limiter'
import { TIMELINE_MS, type LabEvent } from '../lib/useLab'

const props = defineProps<{ events: LabEvent[]; now: number; config: LaneConfig }>()

const wrap = ref<HTMLDivElement | null>(null)
const canvas = ref<HTMLCanvasElement | null>(null)
const HEIGHT = 150
/** A little room on the right so leaky-bucket queue delays (in the future) are visible. */
const FUTURE_MS = 3000
const LEFT = 58

let width = 0
let ro: ResizeObserver | undefined

const OK = '#34d399'
const DROP = '#fb7185'
const WAIT = '#fbbf24'
const SIGNAL = '#7c6cff'

function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || '#888'
}

function draw() {
  const c = canvas.value
  if (!c || !width) return
  const dpr = window.devicePixelRatio || 1
  if (c.width !== Math.round(width * dpr)) {
    c.width = Math.round(width * dpr)
    c.height = Math.round(HEIGHT * dpr)
  }
  const ctx = c.getContext('2d')
  if (!ctx) return
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.clearRect(0, 0, width, HEIGHT)

  const now = props.now
  const t0 = now - TIMELINE_MS
  const t1 = now + FUTURE_MS
  const plotW = width - LEFT - 8
  const x = (t: number) => LEFT + ((t - t0) / (t1 - t0)) * plotW
  const line = cssVar('--c-line-strong')
  const faint = cssVar('--c-faint')
  const bandA = { top: 14, bottom: 62 }
  const bandD = { top: 84, bottom: 132 }

  ctx.font = '500 10px "JetBrains Mono Variable", ui-monospace, monospace'
  ctx.textBaseline = 'middle'

  // Row labels and separators
  ctx.fillStyle = OK
  ctx.fillText('ALLOWED', 4, (bandA.top + bandA.bottom) / 2)
  ctx.fillStyle = DROP
  ctx.fillText('DROPPED', 4, (bandD.top + bandD.bottom) / 2)
  ctx.strokeStyle = line
  ctx.lineWidth = 1
  ctx.setLineDash([])
  ctx.beginPath()
  ctx.moveTo(LEFT, 73.5)
  ctx.lineTo(width - 8, 73.5)
  ctx.stroke()

  // Window boundaries (fixed + sliding counter) scroll with time
  const algo = props.config.algorithm
  if (algo === 'fixed-window' || algo === 'sliding-counter') {
    const w = props.config.params.windowMs
    ctx.strokeStyle = SIGNAL
    ctx.globalAlpha = 0.55
    ctx.setLineDash([3, 4])
    for (let b = Math.ceil(t0 / w) * w; b <= t1; b += w) {
      ctx.beginPath()
      ctx.moveTo(Math.round(x(b)) + 0.5, 6)
      ctx.lineTo(Math.round(x(b)) + 0.5, 140)
      ctx.stroke()
    }
    ctx.globalAlpha = 1
    ctx.setLineDash([])
  }
  // Rolling window (sliding log / counter) as a shaded band ending at now
  if (algo === 'sliding-log' || algo === 'sliding-counter') {
    ctx.fillStyle = SIGNAL
    ctx.globalAlpha = 0.08
    const xs = Math.max(LEFT, x(now - props.config.params.windowMs))
    ctx.fillRect(xs, 6, x(now) - xs, 134)
    ctx.globalAlpha = 1
  }

  // Seconds grid
  ctx.fillStyle = faint
  ctx.textAlign = 'center'
  for (let s = 0; s <= TIMELINE_MS / 1000; s += 5) {
    const tx = x(now - s * 1000)
    ctx.fillText(s === 0 ? 'now' : `−${s}s`, tx, 144)
  }
  ctx.textAlign = 'start'

  // Now line
  ctx.strokeStyle = cssVar('--c-text')
  ctx.globalAlpha = 0.4
  ctx.beginPath()
  ctx.moveTo(Math.round(x(now)) + 0.5, 6)
  ctx.lineTo(Math.round(x(now)) + 0.5, 136)
  ctx.stroke()
  ctx.globalAlpha = 1

  // Requests
  for (const e of props.events) {
    if (e.t < t0 - 500) continue
    const ex = x(e.t)
    const band = e.allowed ? bandA : bandD
    const ey = band.top + 4 + e.y * (band.bottom - band.top - 8)
    if (e.allowed && e.delayMs > 0) {
      // Queue wait: line from arrival to when it actually leaves the bucket.
      ctx.strokeStyle = WAIT
      ctx.globalAlpha = 0.55
      ctx.beginPath()
      ctx.moveTo(ex, ey)
      ctx.lineTo(x(e.t + e.delayMs), ey)
      ctx.stroke()
      ctx.globalAlpha = 1
      ctx.fillStyle = WAIT
      ctx.beginPath()
      ctx.arc(x(e.t + e.delayMs), ey, 2, 0, Math.PI * 2)
      ctx.fill()
    }
    ctx.fillStyle = e.allowed ? OK : DROP
    ctx.beginPath()
    ctx.arc(ex, ey, 3.5, 0, Math.PI * 2)
    ctx.fill()
  }
}

onMounted(() => {
  ro = new ResizeObserver(([entry]) => {
    width = entry.contentRect.width
    draw()
  })
  if (wrap.value) ro.observe(wrap.value)
})
onBeforeUnmount(() => ro?.disconnect())
watch(() => props.now, draw)
</script>

<template>
  <div ref="wrap" class="w-full overflow-hidden">
    <canvas
      ref="canvas"
      :height="HEIGHT"
      :style="{ height: `${HEIGHT}px` }"
      class="block w-full"
      role="img"
      :aria-label="`Timeline of the last 30 seconds: ${events.filter((e) => e.allowed).length} allowed and ${events.filter((e) => !e.allowed).length} dropped requests`"
    ></canvas>
  </div>
</template>
