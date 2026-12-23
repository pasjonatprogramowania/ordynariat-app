/**
 * Klient PocketBase Realtime (SSE) oparty o fetch + Authorization header.
 * Nie używa EventSource (brak nagłówka Authorization). Format ramek zgodny z PB.
 */

export interface RealtimeEvent<T = unknown> {
  action: string
  record: T
}

export type RealtimeHandler = (event: RealtimeEvent) => void

/**
 * Limit czasu na odpowiedź serwera: POST subskrypcji i nagłówki GET (#715).
 * Otwarty strumień nie ma limitu. Przekroczenie działa jak błąd sieci.
 */
export const REALTIME_REQUEST_TIMEOUT_MS = 10_000

interface RealtimeClientOptions {
  baseUrl: string
  getToken: () => string
  /** Status odpowiedzi: 401 = utracona sesja, 403 = brak dostępu (np. wyłączony czat). */
  onUnauthorized?: (status: number) => void
  onStatusChange?: (connected: boolean) => void
  /**
   * Subskrypcja udała się na ponownym połączeniu (nie na pierwszym): właściciel dociąga przerwę.
   * Wołane raz na połączenie, po udanym POST (nie po PB_CONNECT, bo wtedy subskrypcja jeszcze nie działa).
   */
  onReconnected?: () => void
  /** Pierwsza udana subskrypcja: dopiero od niej zdarzenia przychodzą na żywo. */
  onFirstSubscribed?: () => void
}

export class RealtimeClient {
  private clientId = ''
  private abort: AbortController | null = null
  private subscriptions = new Map<string, Set<RealtimeHandler>>()
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null
  private backoff = 1000
  private stopped = true
  private onlineListener: (() => void) | null = null
  /** Numer połączenia od start(); pierwsze połączenie nie woła onReconnected. */
  private connectionNo = 0
  /** Połączenie, dla którego onReconnected już wywołano. */
  private reportedConnectionNo = 0
  /** Timery żądań czekających na odpowiedź; zdejmowane przy stop, przerwaniu, sukcesie i błędzie. */
  private requestTimers = new Set<ReturnType<typeof setTimeout>>()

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
    this.disarmAllRequestTimers()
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
    this.connectionNo = 0
    this.reportedConnectionNo = 0
  }

  /** Timer limitu dla żądania, które czeka na odpowiedź. */
  private armRequestTimer(onTimeout: () => void): ReturnType<typeof setTimeout> {
    const timer = setTimeout(() => {
      this.requestTimers.delete(timer)
      onTimeout()
    }, REALTIME_REQUEST_TIMEOUT_MS)
    this.requestTimers.add(timer)
    return timer
  }

  private disarmRequestTimer(timer: ReturnType<typeof setTimeout>): void {
    clearTimeout(timer)
    this.requestTimers.delete(timer)
  }

  private disarmAllRequestTimers(): void {
    for (const timer of this.requestTimers) clearTimeout(timer)
    this.requestTimers.clear()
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
    // Numer rośnie też przy próbie pominiętej offline: pierwsze UDANE połączenie po niej
    // jest ponownym połączeniem i musi dociągnąć przerwę (#715).
    this.connectionNo += 1
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      this.opts.onStatusChange?.(false)
      return
    }
    this.disarmAllRequestTimers()
    if (this.abort) this.abort.abort()
    const controller = new AbortController()
    this.abort = controller
    // Identyfikator należał do przerwanego strumienia; nowy dostanie własny w PB_CONNECT.
    this.clientId = ''
    // Limit tylko na nagłówki: po nich timer znika, a strumień trwa bez limitu.
    let timedOut = false
    const headersTimer = this.armRequestTimer(() => {
      timedOut = true
      controller.abort()
    })
    try {
      const res = await fetch(`${this.opts.baseUrl}/api/realtime`, {
        headers: this.opts.getToken() ? { Authorization: this.opts.getToken() } : {},
        signal: controller.signal,
      })
      this.disarmRequestTimer(headersTimer)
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
      // abort, limit czasu albo sieć - reconnect poniżej
    }
    this.disarmRequestTimer(headersTimer)
    // Przekroczenie limitu to błąd sieci; nasze przerwanie (stop, nowe połączenie) nic nie planuje.
    if ((timedOut || !controller.signal.aborted) && !this.stopped) this.scheduleReconnect()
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
    const connection = this.connectionNo
    const topics = Array.from(this.subscriptions.keys())
    // Odpowiedź lub błąd POST dotyczy połączenia, które już nie jest bieżące.
    const isStale = () => this.stopped || this.clientId !== clientId || controller?.signal.aborted === true
    // Przekroczenie to błąd tej subskrypcji. Nie przerywamy strumienia tutaj: failSubscription
    // zrywa go i planuje ponowienie, dokładnie jak przy błędzie sieci.
    const timer = this.armRequestTimer(() => {
      if (!isStale()) this.failSubscription()
    })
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
      this.disarmRequestTimer(timer)
      // Spóźniona odpowiedź poprzedniego połączenia nie rusza nowego.
      if (isStale()) return
      if (res.status === 403) {
        // Np. wyłączony czat (ADR-0117): ponawianie nic nie da, jak przy odmowie połączenia.
        this.opts.onUnauthorized?.(res.status)
        this.stop()
        return
      }
      if (!res.ok) {
        this.failSubscription()
        return
      }
    } catch {
      this.disarmRequestTimer(timer)
      // Przerwanie przez nasze połączenie (AbortError) albo spóźniony błąd sieci: nic nie planujemy.
      if (!isStale()) this.failSubscription()
      return
    }
    // Zerowane dopiero tutaj: samo połączenie bez subskrypcji to jeszcze nie sukces.
    this.backoff = 1000
    // Ponowne połączenie z udaną subskrypcją: właściciel dociąga przerwę (raz na połączenie).
    if (this.reportedConnectionNo !== connection) {
      this.reportedConnectionNo = connection
      if (connection > 1) this.opts.onReconnected?.()
      else this.opts.onFirstSubscribed?.()
    }
  }

  /** Nieudana subskrypcja (odpowiedź HTTP, błąd sieci albo limit czasu): zrywa strumień i planuje ponowne połączenie. */
  private failSubscription(): void {
    this.disarmAllRequestTimers()
    this.abort?.abort()
    this.abort = null
    this.scheduleReconnect()
  }
}
