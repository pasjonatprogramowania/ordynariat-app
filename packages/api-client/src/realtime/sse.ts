/**
 * Klient PocketBase Realtime (SSE) oparty o fetch + Authorization header.
 * Nie używa EventSource (brak nagłówka Authorization). Format ramek zgodny z PB.
 */

export interface RealtimeEvent<T = unknown> {
  action: string
  record: T
}

export type RealtimeHandler = (event: RealtimeEvent) => void

interface RealtimeClientOptions {
  baseUrl: string
  getToken: () => string
  /** Status odpowiedzi: 401 = utracona sesja, 403 = brak dostępu (np. wyłączony czat). */
  onUnauthorized?: (status: number) => void
  onStatusChange?: (connected: boolean) => void
}

export class RealtimeClient {
  private clientId = ''
  private abort: AbortController | null = null
  private subscriptions = new Map<string, Set<RealtimeHandler>>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private backoff = 1000
  private stopped = true
  private onlineListener: (() => void) | null = null

  constructor(private readonly opts: RealtimeClientOptions) {}

  subscribe(topic: string, handler: RealtimeHandler): () => void {
    let set = this.subscriptions.get(topic)
    if (!set) {
      set = new Set<RealtimeHandler>()
      this.subscriptions.set(topic, set)
    }
    set.add(handler)
    if (this.clientId) void this.sendSubscriptions()
    if (this.stopped) this.start()
    return () => {
      const s = this.subscriptions.get(topic)
      if (s) {
        s.delete(handler)
        if (s.size === 0) this.subscriptions.delete(topic)
      }
      if (this.clientId) void this.sendSubscriptions()
    }
  }

  start(): void {
    if (!this.stopped && (this.abort || this.onlineListener)) return
    this.stopped = false
    if (
      !this.onlineListener &&
      typeof window !== 'undefined' &&
      typeof window.addEventListener === 'function'
    ) {
      this.onlineListener = () => {
        if (this.stopped) return
        if (this.reconnectTimer) {
          clearTimeout(this.reconnectTimer)
          this.reconnectTimer = null
        }
        this.backoff = 1000
        void this.connect()
      }
      window.addEventListener('online', this.onlineListener)
    }
    void this.connect()
  }

  stop(): void {
    this.stopped = true
    this.opts.onStatusChange?.(false)
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer)
      this.reconnectTimer = null
    }
    if (this.abort) {
      this.abort.abort()
      this.abort = null
    }
    if (
      this.onlineListener &&
      typeof window !== 'undefined' &&
      typeof window.removeEventListener === 'function'
    ) {
      window.removeEventListener('online', this.onlineListener)
    }
    this.onlineListener = null
    this.clientId = ''
    this.backoff = 1000
  }

  private scheduleReconnect(): void {
    // Połączenie przestaje działać, więc jego clientId nie może trafić do kolejnych POST.
    this.clientId = ''
    this.opts.onStatusChange?.(false)
    if (this.stopped) return
    if (this.reconnectTimer) clearTimeout(this.reconnectTimer)
    const delay = this.backoff
    this.backoff = Math.min(this.backoff * 2, 30000)
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      void this.connect()
    }, delay)
  }

  private async connect(): Promise<void> {
    if (this.stopped) return
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.opts.onStatusChange?.(false)
      return
    }
    if (this.abort) this.abort.abort()
    const controller = new AbortController()
    this.abort = controller
    // Identyfikator należał do przerwanego strumienia; nowy dostanie własny w PB_CONNECT.
    this.clientId = ''
    try {
      const res = await fetch(`${this.opts.baseUrl}/api/realtime`, {
        headers: this.opts.getToken() ? { Authorization: this.opts.getToken() } : {},
        signal: controller.signal,
      })
      if (controller.signal.aborted || this.stopped) return
      if (res.status === 401 || res.status === 403) {
        this.opts.onUnauthorized?.(res.status)
        this.stop()
        return
      }
      if (!res.ok || !res.body) {
        this.scheduleReconnect()
        return
      }
      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        let idx: number
        while ((idx = buffer.indexOf('\n\n')) >= 0) {
          const chunk = buffer.slice(0, idx)
          buffer = buffer.slice(idx + 2)
          this.handleChunk(chunk)
        }
      }
    } catch {
      // abort lub sieć - reconnect poniżej
    }
    if (!controller.signal.aborted && !this.stopped) this.scheduleReconnect()
  }

  private handleChunk(chunk: string): void {
    const lines = chunk.split('\n')
    let eventName = ''
    let data = ''
    for (const line of lines) {
      if (line.startsWith('event:')) eventName = line.slice(6).trim()
      if (line.startsWith('data:')) data += line.slice(5).trim()
    }
    if (!data) return
    let parsed: unknown
    try {
      parsed = JSON.parse(data)
    } catch {
      return
    }
    const obj = parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null
    if (eventName === 'PB_CONNECT' && obj?.clientId) {
      this.clientId = String(obj.clientId)
      this.opts.onStatusChange?.(true)
      void this.sendSubscriptions()
      return
    }
    if (obj?.action && obj?.record) {
      const collection = eventName || ''
      const evt: RealtimeEvent = { action: String(obj.action), record: obj.record }
      const called = new Set<RealtimeHandler>()
      for (const [topic, handlers] of this.subscriptions) {
        const base = topic.endsWith('/*') ? topic.slice(0, -2) : topic
        const matches = base && collection && (collection === base || collection.startsWith(base + '/'))
        if (matches) {
          for (const h of handlers) {
            if (!called.has(h)) {
              called.add(h)
              h(evt)
            }
          }
        }
      }
    }
  }

  private async sendSubscriptions(): Promise<void> {
    if (!this.clientId) return
    const clientId = this.clientId
    const controller = this.abort
    const topics = Array.from(this.subscriptions.keys())
    // Odpowiedź lub błąd POST dotyczy połączenia, które już nie jest bieżące.
    const isStale = () => this.stopped || this.clientId !== clientId || controller?.signal.aborted === true
    try {
      const res = await fetch(`${this.opts.baseUrl}/api/realtime`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.opts.getToken() ? { Authorization: this.opts.getToken() } : {}),
        },
        body: JSON.stringify({ clientId, subscriptions: topics }),
        signal: controller?.signal,
      })
      // Spóźniona odpowiedź poprzedniego połączenia nie rusza nowego.
      if (isStale()) return
      if (res.ok) {
        // Zerowane dopiero tutaj: samo połączenie bez subskrypcji to jeszcze nie sukces.
        this.backoff = 1000
        return
      }
      if (res.status === 403) {
        // Np. wyłączony czat (ADR-0117): ponawianie nic nie da, jak przy odmowie połączenia.
        this.opts.onUnauthorized?.(res.status)
        this.stop()
        return
      }
      this.failSubscription()
    } catch {
      // Przerwanie przez nasze połączenie (AbortError) albo spóźniony błąd sieci: nic nie planujemy.
      if (!isStale()) this.failSubscription()
    }
  }

  /** Nieudana subskrypcja (odpowiedź HTTP albo błąd sieci): zrywa strumień i planuje ponowne połączenie. */
  private failSubscription(): void {
    this.abort?.abort()
    this.abort = null
    this.scheduleReconnect()
  }
}
