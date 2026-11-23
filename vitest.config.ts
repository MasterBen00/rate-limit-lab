import { defineConfig } from 'vitest/config'

// Unit tests cover the pure limiter algorithms in shared/ (no Workers runtime needed).
export default defineConfig({
  test: { include: ['test/**/*.test.ts'], environment: 'node' },
})
