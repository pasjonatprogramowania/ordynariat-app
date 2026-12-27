/**
 * Plan pielgrzymki w CSV (issue #582): kolumny po ludzku - bez ID, slugów,
 * kolorów i innych pól technicznych. Eksport i import dzielą jeden układ
 * kolumn, więc plik wyeksportowany wczytuje się z powrotem.
 */
import { parseTimestamp, type Group, type PilgrimageEvent, type PlanDay } from '@ordynariat/shared'
import type { ImportColumn } from '@/components/ImportDialog.vue'
import { toCsv, type CsvColumn } from '@/utils/csv'
import { parseCsv } from '@/utils/csvImport'

export const PLAN_CSV_COLUMNS: CsvColumn[] = [
  { key: 'dayNumber', label: 'Dzień' },
  { key: 'date', label: 'Data' },
  { key: 'dayTitle', label: 'Tytuł dnia' },
  { key: 'dayGroups', label: 'Grupy dnia' },
  { key: 'startTime', label: 'Godzina od' },
  { key: 'endTime', label: 'Godzina do' },
  { key: 'eventTitle', label: 'Wydarzenie' },
  { key: 'placeName', label: 'Miejsce' },
  { key: 'address', label: 'Adres' },
  { key: 'description', label: 'Opis' },
  { key: 'eventGroups', label: 'Grupy wydarzenia' },
]

const GROUP_HINT = 'nazwy grup po przecinku; puste = wszystkie'

export const PLAN_IMPORT_COLUMNS: ImportColumn[] = [
  { key: 'dayNumber', label: 'Dzień', required: true, format: 'liczba' },
  { key: 'date', label: 'Data', required: true, format: 'RRRR-MM-DD' },
  { key: 'dayTitle', label: 'Tytuł dnia', required: true },
  { key: 'dayGroups', label: 'Grupy dnia', required: false, format: GROUP_HINT },
  { key: 'startTime', label: 'Godzina od', required: true, format: 'GG:MM' },
  { key: 'endTime', label: 'Godzina do', required: false, format: 'GG:MM' },
  { key: 'eventTitle', label: 'Wydarzenie', required: true },
  { key: 'placeName', label: 'Miejsce', required: false },
  { key: 'address', label: 'Adres', required: false },
  { key: 'description', label: 'Opis', required: false },
  { key: 'eventGroups', label: 'Grupy wydarzenia', required: false, format: GROUP_HINT },
]

// Plan pokazujemy w czasie polskim, więc CSV też go używa - niezależnie od strefy komputera.
// `sv-SE` daje `RRRR-MM-DD GG:MM:SS`.
const WARSAW_CLOCK = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Warsaw',
  dateStyle: 'short',
  timeStyle: 'medium',
})

/** Polska godzina `HH:MM` z daty ISO/PocketBase (UTC). */
export const formatTimeHm = (iso?: string): string => {
  const parsed = parseTimestamp(iso)
  return parsed ? WARSAW_CLOCK.format(parsed).slice(11, 16) : ''
}

/** Polska data i godzina -> ISO UTC. Drugi krok poprawia przesunięcie w dniu zmiany czasu. */
const warsawToIso = (date: string, time: string): string => {
  const wall = Date.parse(`${date}T${time}:00Z`)
  const offset = (ms: number): number => Date.parse(`${WARSAW_CLOCK.format(ms).replace(' ', 'T')}Z`) - ms
  return new Date(wall - offset(wall - offset(wall))).toISOString()
}

/** Eksport planu: dni po numerze i dacie, wydarzenia w dniu po godzinie. */
export const exportPlanCsv = (
  days: ReadonlyArray<PlanDay>,
  events: ReadonlyArray<PilgrimageEvent>,
  groups: ReadonlyArray<Group>,
): string => {
  const nameById = new Map(groups.map((group) => [group.id, group.name]))
  const groupNames = (ids: ReadonlyArray<string> | undefined): string =>
    (ids ?? [])
      .map((id) => nameById.get(id))
      .filter((name): name is string => Boolean(name))
      .sort((a, b) => a.localeCompare(b))
      .join(', ')

  const rows: Array<Record<string, string>> = []
  for (const day of [...days].sort((a, b) => a.dayNumber - b.dayNumber || a.date.localeCompare(b.date))) {
    const dayEvents = events
      .filter((event) => event.day === day.id)
      .sort((a, b) => a.startsAt.localeCompare(b.startsAt))
    const dayColumns = {
      dayNumber: String(day.dayNumber),
      date: day.date.slice(0, 10),
      dayTitle: day.title ?? '',
      dayGroups: groupNames(day.groups),
    }
    if (dayEvents.length === 0) {
      rows.push({ ...dayColumns })
      continue
    }
    for (const event of dayEvents) {
      rows.push({
        ...dayColumns,
        startTime: formatTimeHm(event.startsAt),
        endTime: formatTimeHm(event.endsAt),
        eventTitle: event.title,
        placeName: event.placeName ?? '',
        address: event.address ?? '',
        description: event.description ?? '',
        eventGroups: groupNames(event.groups),
      })
    }
  }
  return toCsv(rows, PLAN_CSV_COLUMNS)
}

/** Nazwy grup z CSV → ID; nieznane nazwy wracają do komunikatu błędu. */
export const resolveGroupNames = (
  raw: string,
  groups: ReadonlyArray<Group>,
): { ids: string[]; unknown: string[] } => {
  const byName = new Map(groups.map((group) => [group.name.trim().toLowerCase(), group.id]))
  const ids: string[] = []
  const unknown: string[] = []
  for (const part of raw.split(',')) {
    const name = part.trim()
    if (!name) continue
    const id = byName.get(name.toLowerCase())
    if (id) {
      if (!ids.includes(id)) ids.push(id)
    } else if (!unknown.includes(name)) {
      unknown.push(name)
    }
  }
  return { ids, unknown }
}

export interface ParsedPlanRow {
  dayNumber: number
  date: string
  dayTitle: string
  dayGroups: string[]
  startTime: string
  endTime?: string
  eventTitle: string
  placeName?: string
  address?: string
  description?: string
  eventGroups: string[]
  startsAt: string
  endsAt?: string
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/
const TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/

/** `Date.parse` przyjmuje 30 lutego jako 2 marca, więc porównujemy dzień po odczycie. */
const isCalendarDate = (value: string): boolean => {
  const ms = DATE_PATTERN.test(value) ? Date.parse(value) : Number.NaN
  return !Number.isNaN(ms) && new Date(ms).toISOString().startsWith(value)
}

export const validatePlanRow = (row: Record<string, string>, groups: ReadonlyArray<Group>): string | null => {
  const dayNumber = Number(row.dayNumber)
  if (!Number.isInteger(dayNumber) || dayNumber <= 0) return 'Numer dnia musi być dodatnią liczbą całkowitą.'
  if (!isCalendarDate(row.date ?? '')) {
    return 'Data musi być w formacie RRRR-MM-DD.'
  }
  if (!(row.dayTitle ?? '').trim()) return 'Tytuł dnia jest wymagany.'
  if (!TIME_PATTERN.test(row.startTime ?? '')) return 'Godzina od musi być w formacie GG:MM.'
  if ((row.endTime ?? '').trim() && !TIME_PATTERN.test(row.endTime ?? '')) {
    return 'Godzina do musi być w formacie GG:MM.'
  }
  if (!(row.eventTitle ?? '').trim()) return 'Wydarzenie jest wymagane.'
  const dayGroups = resolveGroupNames(row.dayGroups ?? '', groups)
  if (dayGroups.unknown.length > 0) return `Nieznana grupa: ${dayGroups.unknown.join(', ')}`
  const eventGroups = resolveGroupNames(row.eventGroups ?? '', groups)
  if (eventGroups.unknown.length > 0) return `Nieznana grupa: ${eventGroups.unknown.join(', ')}`
  return null
}

export const toParsedPlanRow = (row: Record<string, string>, groups: ReadonlyArray<Group>): ParsedPlanRow => {
  const date = row.date ?? ''
  const startTime = row.startTime ?? ''
  const endTime = (row.endTime ?? '').trim()
  const optional = (value: string | undefined): string | undefined => value?.trim() || undefined
  return {
    dayNumber: Number(row.dayNumber),
    date,
    dayTitle: (row.dayTitle ?? '').trim(),
    dayGroups: resolveGroupNames(row.dayGroups ?? '', groups).ids,
    startTime,
    endTime: endTime || undefined,
    eventTitle: (row.eventTitle ?? '').trim(),
    placeName: optional(row.placeName),
    address: optional(row.address),
    description: optional(row.description),
    eventGroups: resolveGroupNames(row.eventGroups ?? '', groups).ids,
    startsAt: warsawToIso(date, startTime),
    endsAt: endTime ? warsawToIso(date, endTime) : undefined,
  }
}

/** Tekst CSV → wiersze z błędem walidacji (nagłówek pomijany). */
export const parsePlanCsv = (
  text: string,
  groups: ReadonlyArray<Group>,
): Array<{ rowIndex: number; row: ParsedPlanRow | null; error: string | null }> => {
  const rows = parseCsv(text)
  return rows.slice(1).map((cells, index) => {
    const values: Record<string, string> = {}
    PLAN_CSV_COLUMNS.forEach((column, columnIndex) => {
      values[column.key] = cells[columnIndex] ?? ''
    })
    const error = validatePlanRow(values, groups)
    return { rowIndex: index + 2, row: error ? null : toParsedPlanRow(values, groups), error }
  })
}
