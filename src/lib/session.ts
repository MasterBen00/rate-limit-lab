const KEY = 'rll-session'

function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  // Fallback for non-secure contexts: RFC 4122 v4 from getRandomValues.
  const b = crypto.getRandomValues(new Uint8Array(16))
  b[6] = (b[6] & 0x0f) | 0x40
  b[8] = (b[8] & 0x3f) | 0x80
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

/** One lab session per browser, kept across reloads when storage is available. */
export function sessionId(): string {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved && UUID_RE.test(saved)) return saved
  } catch {
    /* storage blocked */
  }
  const id = newId()
  try {
    localStorage.setItem(KEY, id)
  } catch {
    /* private mode: session lasts until reload */
  }
  return id
}
