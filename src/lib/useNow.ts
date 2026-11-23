import { onBeforeUnmount, onMounted, ref } from 'vue'

export function prefersReducedMotion(): boolean {
  return typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
}

/**
 * A ticking clock for animations. ~30 fps normally; with prefers-reduced-motion it
 * steps twice a second so values update without continuous movement.
 */
export function useNow() {
  const now = ref(Date.now())
  let raf = 0
  let timer: ReturnType<typeof setInterval> | undefined
  let last = 0

  const loop = (t: number) => {
    if (t - last >= 33) {
      last = t
      now.value = Date.now()
    }
    raf = requestAnimationFrame(loop)
  }

  onMounted(() => {
    if (prefersReducedMotion()) timer = setInterval(() => (now.value = Date.now()), 500)
    else raf = requestAnimationFrame(loop)
  })
  onBeforeUnmount(() => {
    cancelAnimationFrame(raf)
    if (timer) clearInterval(timer)
  })
  return now
}
