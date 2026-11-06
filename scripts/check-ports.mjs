#!/usr/bin/env node
/**
 * Sprawdza, czy porty deweloperskie są wolne przed startem stosu Docker
 * (A-16). Konflikt ma być czytelnym komunikatem, a nie „port already
 * allocated” z compose.
 *
 * Uruchomienie: node scripts/check-ports.mjs
 */
import net from 'node:net'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const DEFAULT_PORTS = [8080, 8090, 8443, 5173, 5174]
export const DEFAULT_HOSTS = ['127.0.0.1', '::1']

/** `true`, gdy na porcie ktoś przyjmuje połączenie (IPv4 albo IPv6). */
export const isPortBusy = (port, host, timeoutMs = 500) =>
  new Promise((resolve) => {
    const socket = net.connect({ port, host })
    let settled = false
    const finish = (busy) => {
      if (settled) return
      settled = true
      socket.destroy()
      resolve(busy)
    }
    socket.setTimeout(timeoutMs)
    socket.once('connect', () => finish(true))
    socket.once('timeout', () => finish(false))
    socket.once('error', () => finish(false))
  })

/**
 * Zwraca konflikty `{ port, host }`. `probe` jest wstrzykiwane w testach,
 * żeby nie zależeć od stanu maszyny.
 */
export const checkPorts = async ({
  ports = DEFAULT_PORTS,
  hosts = DEFAULT_HOSTS,
  probe = isPortBusy,
} = {}) => {
  const conflicts = []
  for (const port of ports) {
    for (const host of hosts) {
      if (await probe(port, host)) conflicts.push({ port, host })
    }
  }
  return { conflicts }
}

const main = async () => {
  const { conflicts } = await checkPorts()
  if (conflicts.length > 0) {
    console.error('BŁĄD: porty potrzebne do stosu deweloperskiego są zajęte:')
    for (const { port, host } of conflicts) {
      console.error(`  - ${port} (${host}) — zatrzymaj proces, który go używa.`)
    }
    console.error('Nie uruchamiam Docker Compose, żeby nie maskować konfliktu.')
    process.exit(1)
  }
  console.log(`Porty wolne: ${DEFAULT_PORTS.join(', ')}.`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
