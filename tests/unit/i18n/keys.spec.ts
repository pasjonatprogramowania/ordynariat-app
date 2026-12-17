/**
 * Testy spójności kluczy i18n (T-13, ADR-0008 pkt 3).
 *
 * A. Każdy klucz użyty w kodzie istnieje w słowniku aplikacji — inaczej
 *    użytkownik zobaczyłby surowy klucz zamiast tekstu.
 * B. Każdy klucz w słowniku jest używany — martwe klucze zatrzymują CI.
 *    Wyjątki: prefiks `__` (rezerwa/dynamika), `validation.*` (doklejane
 *    ze `packages/shared` w plikach `apps/web/src/i18n/index.ts`
 *    i `apps/admin/src/i18n/index.ts`), prefiksy wykryte
 *    przez skaner jako dynamiczne oraz jawna lista REZERWY poniżej.
 * C. Prefiksy budowane dynamicznie mają komplet wariantów dla unii domenowych
 *    z `packages/shared/src/types.ts` (np. `plan.eventTypes.<EventType>`).
 *
 * REZERWA to lista zamknięta: klucz funkcji w budowie (F-07, Z-12, E3-*),
 * której kod jeszcze nie woła `t()`. Usunięcie wpisu = podpięcie klucza
 * w kodzie. Dopisanie nowego wpisu wymaga uzasadnienia w przeglądzie —
 * każdy NOWY martwy klucz spoza listy failuje ten test.
 */
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import type {
  ConsentSource,
  ConsentType,
  EventType,
  ParticipantStatus,
  PilgrimageStatus,
  UserRole,
} from '@ordynariat/shared'
import { collectKeys, flattenMessages } from './helpers/collectKeys'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')

const readJson = (rel: string): Record<string, unknown> =>
  JSON.parse(readFileSync(join(ROOT, rel), 'utf8')) as Record<string, unknown>

const webPl = readJson('apps/web/src/locales/pl.json')
const adminPl = readJson('apps/admin/src/locales/pl.json')
const sharedPl = readJson('packages/shared/src/locales/pl.json')

/** Komunikaty tak, jak składa je i18n aplikacji: słownik aplikacji + shared.validation. */
const mergeApp = (appPl: Record<string, unknown>): Map<string, unknown> =>
  flattenMessages({
    ...appPl,
    validation: {
      ...((appPl.validation as Record<string, unknown> | undefined) ?? {}),
      ...((sharedPl.validation as Record<string, unknown> | undefined) ?? {}),
    },
  })

const webKeys = mergeApp(webPl)
const adminKeys = mergeApp(adminPl)

const { used, dynamic } = collectKeys(ROOT)

/** Prefiksy dynamiczne wykryte w danej aplikacji (`apps/web` albo `apps/admin`). */
const prefixesFor = (app: string): string[] =>
  dynamic
    .map((entry) => entry.split('  ← ')[0])
    .filter(
      (prefix) =>
        prefix.endsWith('.') &&
        dynamic.some(
          (entry) => entry.startsWith(prefix) && (entry.includes(app) || entry.includes('packages/ui/src')),
        ),
    )

const usedInApp = (app: string): Set<string> => {
  const keys = new Set<string>()
  for (const [key, locs] of used) {
    if (locs.some((loc) => loc.startsWith(`${app}/`) || loc.startsWith('packages/ui/src/'))) {
      keys.add(key)
    }
  }
  return keys
}

/**
 * Klucze słownika, których kod jeszcze nie woła — rezerwa funkcji w budowie.
 * Format: klucz → właściciel (zadanie). Lista zamknięta, patrz nagłówek pliku.
 */
const RESERVE_WEB: Record<string, string> = {
  // F-07: ponawianie OTP z odliczaniem 60 s (ADR-0003 pkt 5).
  'auth.cooldown': 'F-07',
  'auth.error': 'F-07',
  'auth.resend': 'F-07',
  'auth.resendHint': 'F-07',
  // E2 / P-04: konto, nawigacja, pasek offline, plan, śpiewnik, zapis.
  'account.identifier': 'F-11',
  'common.close': 'wspólne etykiety',
  'common.loading': 'E2 (stany ładowania widoków)',
  'common.menu': 'E2',
  'common.search': 'E2 (wyszukiwarki)',
  'plan.tips': 'E2 (wskazówki wydarzenia)',
  'common.offline': 'P-04',
  'common.updatedAt': 'P-04',
  'nav.account': 'E2',
  'nav.spirit': 'E2',
  'offline.updated': 'P-04',
  'plan.groups': 'E2',
  'signup.required': 'E2',
  'songbook.contents': 'E2',
  // T-13: klucz pluralizacyjny (pokryty w plural.spec.ts).
  'songbook.count': 'T-13',
}

const RESERVE_ADMIN: Record<string, string> = {
  // F-07: ponawianie OTP w panelu.
  'auth.cooldown': 'F-07',
  'auth.error': 'F-07',
  'auth.resend': 'F-07',
  'auth.resendHint': 'F-07',
  // Z-12: tabele, eksport CSV, grupy.
  'common.add': 'Z-12',
  'common.close': 'Z-12',
  'common.records': 'Z-12',
  'common.refresh': 'Z-12',
  'export.error': 'Z-12',
  'groups.assignDone': 'Z-12',
  'groups.colorRequired': 'Z-12',
  'groups.sector': 'Z-12',
  'participants.error': 'Z-12',
  'participants.exportSelected': 'Z-12',
  // E3-12: filtry logu dostępu.
  'accessLog.filterActor': 'E3-12',
  // E3-14: filtry rejestru zgód, twarde usuwanie.
  'consents.dateFrom': 'E3-14',
  'consents.dateTo': 'E3-14',
  'dataRequests.deleteBlocked': 'E3-14',
  // E3-04: przełącznik kontekstu pielgrzymki.
  'context.use': 'E3-04',
  // E3-10: ostrzeżenie o punkcie daleko od trasy.
  'mapPoints.farWarning': 'E3-10',
  // E3-05: karta uczestnika (ślad zmian, maskowanie e-maila, nagłówki).
  'participants.audit': 'E3-05',
  'participants.auditEmpty': 'E3-05',
  'participants.consentAcceptedAt': 'E3-05/E3-14',
  'participants.consentHealth': 'E3-05/E3-14',
  'participants.consentPhoto': 'E3-05/E3-14',
  'participants.consentProcessing': 'E3-05/E3-14',
  'participants.consentSource': 'E3-05/E3-14',
  'participants.consentSourcePaper': 'E3-05/E3-14',
  'participants.consentSourceWeb': 'E3-05/E3-14',
  'participants.consentVersion': 'E3-05/E3-14',
  'participants.copyEmail': 'E3-05',
  'participants.detailTitle': 'E3-05',
  // E3-09: wskazówki wydarzenia.
  'plan.addTip': 'E3-09',
  // Z-12: dane pielgrzymki (termin, ostrzeżenie o zmianie polityki).
  'pilgrimages.dataPolicyWarning': 'Z-12',
  'pilgrimages.dates': 'Z-12',
  // E3-08: podgląd pieśni u pielgrzyma.
  'songs.openPilgrim': 'E3-08',
  // E3-11: role użytkowników.
  'users.forbidden': 'E3-11',
  'users.granted': 'E3-11',
  'users.registrations': 'E3-11',
  'users.revoked': 'E3-11',
  // ADR-0038: klucze budowane dynamicznie w `attachmentError`
  // (`${scope}.imageTooBig` itd., MediaLinksEditor.vue) i wołane przez
  // `t(invalidKey)` w dialogach. Skaner T-13 nie widzi szablonu `${scope}.`,
  // więc te 6 kluczy jest jawnie wymienionych, żeby test B nie zgłaszał ich
  // jako martwe. Usunięcie wpisu = zmiana `attachmentError` na klucze statyczne.
  'news.imageTooBig': 'ADR-0038',
  'news.fileTooBig': 'ADR-0038',
  'news.imageBadType': 'ADR-0038',
  'news.fileBadType': 'ADR-0038',
  'documents.fileTooBig': 'ADR-0038',
  'documents.fileBadType': 'ADR-0038',
  // ADR-0102: zdjęcie wydarzenia planu - te same dynamiczne klucze
  // budowane w `attachmentError` ze scope `plan`.
  'plan.imageTooBig': 'ADR-0102',
  'plan.imageBadType': 'ADR-0102',
  // ADR-0068: komunikaty zod przekazywane jako klucze do `t(issue.message)`.
  'driveLinks.descriptionError': 'ADR-0068',
  'driveLinks.urlError': 'ADR-0068',
}

describe('i18n — spójność kluczy (T-13)', () => {
  it('A. każdy użyty klucz istnieje w słowniku aplikacji', () => {
    const missing: string[] = []
    for (const [key, locs] of used) {
      if (key.startsWith('__')) continue
      for (const loc of locs) {
        if (loc.startsWith('packages/ui/src/')) {
          if (!webKeys.has(key)) missing.push(`${key} (web) ← ${loc}`)
          if (!adminKeys.has(key)) missing.push(`${key} (admin) ← ${loc}`)
          continue
        }
        const keys = loc.startsWith('apps/web/') ? webKeys : loc.startsWith('apps/admin/') ? adminKeys : null
        if (keys && !keys.has(key)) missing.push(`${key} ← ${loc}`)
      }
    }
    expect(missing).toEqual([])
  })

  it.each([
    ['web', webPl, webKeys, RESERVE_WEB],
    ['admin', adminPl, adminKeys, RESERVE_ADMIN],
  ] as const)('B. każdy klucz pl.json (%s) jest używany albo w rezerwie', (_app, appPl, appKeys, reserve) => {
    const app = _app === 'web' ? 'apps/web' : 'apps/admin'
    const appUsed = usedInApp(app)
    const prefixes = prefixesFor(app)
    const localeKeys = [...flattenMessages(appPl).keys()]
    const unused = localeKeys.filter(
      (key) =>
        !appUsed.has(key) &&
        !key.startsWith('__') &&
        !key.startsWith('validation.') &&
        !prefixes.some((prefix) => key.startsWith(prefix)) &&
        !(key in reserve),
    )
    expect(unused).toEqual([])
  })

  it('B2. wpisy rezerwy istnieją w słownikach (rezerwa bez klucza to błąd)', () => {
    const stale = [
      ...Object.keys(RESERVE_WEB).filter((key) => !flattenMessages(webPl).has(key)),
      ...Object.keys(RESERVE_ADMIN).filter((key) => !flattenMessages(adminPl).has(key)),
    ]
    expect(stale).toEqual([])
  })

  it('C. prefiks plan.eventTypes. ma komplet wariantów EventType', () => {
    const eventTypes: EventType[] = ['departure', 'mass', 'meal', 'rest', 'prayer', 'transport', 'other']
    expect(prefixesFor('apps/admin')).toContain('plan.eventTypes.')
    const missing = eventTypes.filter((value) => !adminKeys.has(`plan.eventTypes.${value}`))
    expect(missing).toEqual([])
  })

  it('C2. pozostałe prefiksy dynamiczne mają komplet wariantów unii', () => {
    const pairs: Array<{ prefix: string; app: 'apps/web' | 'apps/admin'; values: string[] }> = [
      {
        prefix: 'signup.status.',
        app: 'apps/web',
        values: ['pending', 'confirmed', 'waitlist', 'cancelled'] as ParticipantStatus[],
      },
      {
        prefix: 'participants.statusLabel.',
        app: 'apps/admin',
        values: ['pending', 'confirmed', 'waitlist', 'cancelled'] as ParticipantStatus[],
      },
      {
        prefix: 'pilgrimages.statusLabel.',
        app: 'apps/admin',
        values: ['draft', 'published', 'archived'] as PilgrimageStatus[],
      },
      { prefix: 'users.roles.', app: 'apps/admin', values: ['user', 'admin'] as UserRole[] },
      {
        prefix: 'consents.types.',
        app: 'apps/admin',
        values: ['processing', 'health_data', 'photo', 'other'] as ConsentType[],
      },
      { prefix: 'consents.sources.', app: 'apps/admin', values: ['web', 'paper'] as ConsentSource[] },
      {
        prefix: 'mapPoints.categories.',
        app: 'apps/admin',
        values: ['stop', 'water', 'attraction', 'other'],
      },
    ]
    const missing: string[] = []
    for (const { prefix, app, values } of pairs) {
      const keys = app === 'apps/web' ? webKeys : adminKeys
      for (const value of values) {
        if (!keys.has(`${prefix}${value}`)) missing.push(`${prefix}${value}`)
      }
    }
    expect(missing).toEqual([])
  })
})
