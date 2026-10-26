/**
 * Jedyny produkcyjny logger (R-05). Każde zdarzenie przechodzi przez `redact`,
 * więc nowy plik nie musi pamiętać o maskowaniu.
 *
 * Konwencja pól: { level, event, recordId, pilgrimageId, status, durationMs }.
 */
import { redact } from './redact.js'

export interface LogFields {
  event: string
  recordId?: string
  pilgrimageId?: string
  status?: number | string
  durationMs?: number
  [key: string]: unknown
}

type LogLevel = 'info' | 'warn' | 'error'

const emit = (level: LogLevel, fields: LogFields): void => {
  const payload = redact({ level, ...fields })
  const line = JSON.stringify(payload)
  if (level === 'error') {
    console.error(line)
  } else if (level === 'warn') {
    console.warn(line)
  } else {
    console.log(line)
  }
}

export const logger = {
  info: (fields: LogFields): void => emit('info', fields),
  warn: (fields: LogFields): void => emit('warn', fields),
  error: (fields: LogFields): void => emit('error', fields),
}
