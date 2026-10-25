/**
 * Czysta logika retencji (R-03) - testowana bez bazy (ADR-0006 pkt 1).
 *
 * Hook PocketBase nie może importować TypeScript, więc tę samą regułę
 * (koniec pielgrzymki + retention_months, maks. 12) powtarza w JS.
 * Ten plik jest kontraktem i źródłem przypadku brzegowego.
 */
import type { RetentionScope } from '../types.js'

export const DEFAULT_RETENTION_MONTHS = 12
export const MAX_RETENTION_MONTHS = 12
export const ACCESS_LOG_RETENTION_MONTHS = 12
export const EMAIL_QUEUE_RETENTION_DAYS = 90

export interface RetentionPilgrimage {
  id: string
  endDate: string
  retentionMonths: number
}

export interface RetentionParticipant {
  id: string
  pilgrimage: string
  createdAt: string
}

export interface RetentionRecord {
  id: string
  createdAt: string
}

export interface RetentionSource {
  pilgrimages: RetentionPilgrimage[]
  participants: RetentionParticipant[]
  accessLogs: RetentionRecord[]
  emailMessages: RetentionRecord[]
}

const toDate = (value: string): Date | null => {
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? null : parsed
}

/** Dodaje miesiące w UTC, bez przesunięcia strefy. */
export const addMonthsUtc = (date: Date, months: number): Date => {
  const result = new Date(date.getTime())
  const day = result.getUTCDate()
  result.setUTCDate(1)
  result.setUTCMonth(result.getUTCMonth() + months)
  const lastDay = new Date(Date.UTC(result.getUTCFullYear(), result.getUTCMonth() + 1, 0)).getUTCDate()
  result.setUTCDate(Math.min(day, lastDay))
  return result
}

export const addDaysUtc = (date: Date, days: number): Date => {
  const result = new Date(date.getTime())
  result.setUTCDate(result.getUTCDate() + days)
  return result
}

/**
 * Wylicza zakres retencji. Nie usuwa niczego - zwraca identyfikatory i ostrzeżenia.
 * `retention_months` > 12 jest odrzucane (przycinane do 12) i raportowane.
 */
export function computeDueRecords(source: RetentionSource, now: Date): RetentionScope {
  const warnings: string[] = []
  const pilgrimageIds: string[] = []
  const duePilgrimage = new Set<string>()

  for (const pilgrimage of source.pilgrimages) {
    const end = toDate(pilgrimage.endDate)
    if (!end) {
      warnings.push(`Pielgrzymka ${pilgrimage.id}: nieprawidłowa data zakończenia.`)
      continue
    }
    let months = Number.isFinite(pilgrimage.retentionMonths)
      ? Math.trunc(pilgrimage.retentionMonths)
      : DEFAULT_RETENTION_MONTHS
    if (months > MAX_RETENTION_MONTHS) {
      warnings.push(
        `Pielgrzymka ${pilgrimage.id}: retention_months=${months} odrzucone, zastosowano ${MAX_RETENTION_MONTHS}.`,
      )
      months = MAX_RETENTION_MONTHS
    }
    if (months < 0) months = 0
    const dueAt = addMonthsUtc(end, months)
    if (now.getTime() > dueAt.getTime()) {
      pilgrimageIds.push(pilgrimage.id)
      duePilgrimage.add(pilgrimage.id)
    }
  }

  const participantIds = source.participants
    .filter((participant) => duePilgrimage.has(participant.pilgrimage))
    .map((participant) => participant.id)

  const accessCutoff = addMonthsUtc(now, -ACCESS_LOG_RETENTION_MONTHS).getTime()
  const accessLogIds = source.accessLogs
    .filter((record) => {
      const created = toDate(record.createdAt)
      return created !== null && created.getTime() < accessCutoff
    })
    .map((record) => record.id)

  const emailCutoff = addDaysUtc(now, -EMAIL_QUEUE_RETENTION_DAYS).getTime()
  const emailMessageIds = source.emailMessages
    .filter((record) => {
      const created = toDate(record.createdAt)
      return created !== null && created.getTime() < emailCutoff
    })
    .map((record) => record.id)

  const allDates = source.participants
    .filter((participant) => duePilgrimage.has(participant.pilgrimage))
    .map((participant) => participant.createdAt)
    .filter((value) => toDate(value) !== null)
    .sort()

  return {
    pilgrimageIds: [...new Set(pilgrimageIds)].sort(),
    participantIds: participantIds.sort(),
    accessLogIds: accessLogIds.sort(),
    emailMessageIds: emailMessageIds.sort(),
    participantCount: participantIds.length,
    accessLogCount: accessLogIds.length,
    emailMessageCount: emailMessageIds.length,
    oldestRecordAt: allDates[0] ?? null,
    newestRecordAt: allDates.length > 0 ? (allDates[allDates.length - 1] ?? null) : null,
    warnings,
  }
}

/** Idempotencja: ten sam zakres = ten sam skrót (bez daty wykonania). */
export const scopeHashInput = (scope: RetentionScope): string =>
  JSON.stringify({
    p: [...scope.participantIds].sort(),
    a: [...scope.accessLogIds].sort(),
    e: [...scope.emailMessageIds].sort(),
    g: [...scope.pilgrimageIds].sort(),
  })
