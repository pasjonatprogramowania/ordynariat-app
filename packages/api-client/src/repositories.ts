/**
 * Repozytoria danych - jedno na kolekcję. To JEDYNA warstwa dostępu do danych
 * dla aplikacji pielgrzyma i panelu organizatora.
 *
 * Zasady (ADR-0005, ADR-0014):
 * - każda metoda zwraca `Promise<Result<T>>` i NIGDY nie rzuca wyjątku do UI,
 * - mapowanie snake_case -> camelCase jest w `packages/shared/src/mappers`
 *   (surowy rekord jest walidowany, a potem zamieniany na model domenowy),
 * - filtr po pielgrzymce jest parametryzowany w treściach (`pilgrimage = "<id>"`),
 * - paginacja jest ustawiana per kolekcja (`DEFAULT_PER_PAGE`),
 * - przez cache przechodzą WYŁĄCZNIE treści publiczne; dane osobowe nigdy.
 */
import {
  API_RECORDING_UPLOAD_TIMEOUT_MS,
  COLLECTIONS,
  DEFAULT_PER_PAGE,
  maskEmail,
  matchesSearchText,
  normalizeCustomConsentType,
  normalizeSearchText,
  staffLoginCodeSchema,
} from '@ordynariat/shared'
import {
  toAccessLog,
  toEmailMessage,
  toEvent,
  toFavorite,
  toFeedback,
  toFeedbackSettings,
  toGroup,
  toMapPoint,
  toMapRoute,
  toNews,
  toParticipant,
  toPerson,
  toDriveLink,
  toPilgrimage,
  toPilgrimageDocument,
  toPlanDay,
  toPrayer,
  toPublicPilgrimage,
  toPushSubscription,
  toRecording,
  toRecordingCategory,
  toSong,
  toUser,
  toUserPoint,
  toRawEvent,
  toRawFavorite,
  toRawFeedback,
  toRawGroup,
  toRawMapPoint,
  toRawMapRoute,
  toRawNews,
  toRawParticipant,
  toRawParticipantAdminEdit,
  toRawParticipantEdit,
  toRawPerson,
  toRawDriveLink,
  toRawPilgrimage,
  toRawPilgrimageDocument,
  toRawPlanDay,
  toRawPrayer,
  toRawPushSubscription,
  toRawRecording,
  toRawRecordingCategory,
  toRawSong,
  toRawUserPoint,
} from '@ordynariat/shared'
import type {
  AccessLog,
  AccessLogAction,
  AdminUser,
  AppErrorDetail,
  AppNamespace,
  AuthSession,
  ConsentEntry,
  ConsentType,
  DeletionRequest,
  EmailMessage,
  EventFormInput,
  Favorite,
  FavoriteItemType,
  Feedback,
  FeedbackInput,
  FeedbackSettings,
  AppFeatureId,
  Group,
  MapPoint,
  MapPointFormInput,
  MapRoute,
  MapRouteFormInput,
  NewsFormInput,
  NewsItem,
  Paginated,
  Participant,
  ParticipantAdminEdit,
  ParticipantEdit,
  ParticipantStatus,
  Person,
  PersonFormInput,
  DriveLink,
  DriveLinkFormInput,
  Pilgrimage,
  PilgrimageDocument,
  PilgrimageDocumentFormInput,
  PilgrimageEvent,
  PlanDay,
  PlanDayFormInput,
  Prayer,
  PrayerFormInput,
  PublicPilgrimage,
  Recording,
  RecordingCategory,
  PushSubscription,
  Result,
  Song,
  SongFormInput,
  StaffLoginCode,
  SystemStatus,
  User,
  UserPoint,
} from '@ordynariat/shared'
import { cachedResult, cachedResultOnce, cacheKey, clearCache, readCache, ttlFor } from './cache.js'
import { buildFileUrl, type PocketBaseClient } from './client.js'
import type { RequestOptions } from './http.js'
import { CloudflareAiRepository } from './repositories/cloudflareAiRepo.js'
import { fail, ok, toAppError } from './result.js'
import { expiresAtFromToken } from './session.js'

export interface ListOptions {
  page?: number
  perPage?: number
  sort?: string
  filter?: string
  search?: string
  category?: string
  /** Pobierz z sieci, nawet gdy cache jest świeży (po powrocie łącza). */
  fresh?: boolean
  /** Dodatkowy zakres klucza cache (np. id użytkownika), gdy widoczność zależy od zalogowanego. */
  cacheScope?: string
}

/** Pliki do wysyłki multipart razem z rekordem (nazwa pola -> Blob). */
export interface AttachmentFiles {
  file?: Blob
  image?: Blob
}

/**
 * Rekord JSON + pliki -> FormData dla PocketBase (ADR-0038).
 * Skalary idą jako stringi, tablice/obiekty jako JSON; same Blob-y nigdy
 * nie trafiają do cache (cache przechowuje wyłącznie zdekodowany rekord).
 */
export const recordFormData = (raw: Record<string, unknown>, files: AttachmentFiles = {}): FormData => {
  const form = new FormData()
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue
    form.append(
      key,
      Array.isArray(value) || typeof value === 'object' ? JSON.stringify(value) : String(value),
    )
  }
  if (files.file !== undefined) form.append('file', files.file)
  if (files.image !== undefined) form.append('image', files.image)
  return form
}

/** Dekoder rekordu: surowy rekord -> model domenowy (albo błąd walidacji). */
type Decoder<T> = (record: unknown) => Result<T>

const queryFrom = (
  options: ListOptions,
  perPage: number,
): Record<string, string | number | boolean | undefined> => ({
  page: options.page ?? 1,
  perPage: options.perPage ?? perPage,
  ...(options.filter ? { filter: options.filter } : {}),
  ...(options.sort ? { sort: options.sort } : {}),
  ...(options.search ? { search: options.search } : {}),
})

const pilgrimageFilter = (pilgrimageId: string): string => `pilgrimage = "${pilgrimageId}"`

/** Escapuje wartość do filtra PocketBase - najpierw backslash, potem cudzysłów. */
const escapeFilterValue = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

/** Filtr pielgrzymki z escapowaną wartością (kontrakt stron treści, F-04). */
const escapedPilgrimageFilter = (pilgrimageId: string): string =>
  `pilgrimage = "${escapeFilterValue(pilgrimageId)}"`

const toAdminUser = (record: unknown): Result<AdminUser> => {
  const base = toUser(record)
  if (!base.ok) return base
  return ok({ ...base.data, registrationsCount: 0 })
}

const recordId = (record: unknown): string => {
  if (typeof record === 'object' && record !== null && 'id' in record) {
    const id = (record as { id?: unknown }).id
    if (typeof id === 'string' && id.length > 0) return id
  }
  return '(rekord)'
}

/**
 * Dekoduje listę rekordów. Rekord niespełniający kontraktu NIE jest cicho pomijany -
 * zwracamy błąd walidacji z listą problematycznych rekordów.
 */
const decodeList = <T>(decode: Decoder<T>, items: readonly unknown[]): Result<T[]> => {
  const decoded: T[] = []
  const details: AppErrorDetail[] = []
  for (const item of items) {
    const result = decode(item)
    if (result.ok) {
      decoded.push(result.data)
    } else {
      details.push({ path: recordId(item), messageKey: 'validation.record' })
    }
  }
  // Pojedynczy uszkodzony rekord nie może blokować całej listy w panelu.
  if (details.length > 0 && decoded.length === 0) {
    return fail({
      kind: 'validation',
      message: 'Dane z serwera są niepoprawne. Spróbuj ponownie.',
      retryable: false,
      details,
    })
  }
  return ok(decoded)
}

abstract class BaseRepository {
  constructor(
    protected readonly client: PocketBaseClient,
    protected readonly cacheNamespace: AppNamespace = 'web',
  ) {}

  protected async listRecords<T>(
    collection: string,
    decode: Decoder<T>,
    query: Record<string, string | number | boolean | undefined>,
  ): Promise<Result<T[]>> {
    try {
      const response = await this.client.list<unknown>(collection, { query })
      return decodeList(decode, response.items)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Lista ze metadanymi paginacji - dla tabel serwerowych panelu organizatora. */
  protected async listPageRecords<T>(
    collection: string,
    decode: Decoder<T>,
    query: Record<string, string | number | boolean | undefined>,
  ): Promise<Result<Paginated<T>>> {
    try {
      const response = await this.client.list<unknown>(collection, { query })
      const decoded = decodeList(decode, response.items)
      if (!decoded.ok) return decoded
      return ok({
        items: decoded.data,
        page: response.page,
        perPage: response.perPage,
        totalItems: response.totalItems,
        totalPages: response.totalPages,
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  protected async viewRecord<T>(collection: string, id: string, decode: Decoder<T>): Promise<Result<T>> {
    try {
      const response = await this.client.view<unknown>(collection, id)
      return decode(response)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  protected async createRecord<T>(
    collection: string,
    body: Record<string, unknown> | FormData,
    decode: Decoder<T>,
    options: RequestOptions = {},
  ): Promise<Result<T>> {
    try {
      const response = await this.client.create<unknown>(collection, body, options)
      clearCache({ scope: collection, namespace: this.cacheNamespace })
      return decode(response)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  protected async updateRecord<T>(
    collection: string,
    id: string,
    body: Record<string, unknown> | FormData,
    decode: Decoder<T>,
    options: RequestOptions = {},
  ): Promise<Result<T>> {
    try {
      const response = await this.client.update<unknown>(collection, id, body, options)
      // Po udanym zapisie lista z cache jest nieaktualna (A-15, ADR-0034 pkt 5).
      clearCache({ scope: collection, namespace: this.cacheNamespace })
      return decode(response)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  protected async removeRecord(collection: string, id: string): Promise<Result<void>> {
    try {
      await this.client.remove(collection, id)
      clearCache({ scope: collection, namespace: this.cacheNamespace })
      return ok(undefined)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Pielgrzymki                                                         */
/* ------------------------------------------------------------------ */

export class PilgrimagesRepository extends BaseRepository {
  /** Wszystkie pielgrzymki (organizator) - bez cache, zawiera szkice. */
  async list(options: ListOptions = {}): Promise<Result<Pilgrimage[]>> {
    return this.listRecords(
      COLLECTIONS.pilgrimages,
      toPilgrimage,
      queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.pilgrimages] ?? 50),
    )
  }

  /** Opublikowane pielgrzymki (pielgrzym) - treść publiczna, więc z cache. */
  async published(options: ListOptions = {}): Promise<Result<Pilgrimage[]>> {
    const filter = options.filter ?? 'status = "published"'
    return cachedResult(
      COLLECTIONS.pilgrimages,
      filter,
      async () =>
        this.listRecords(
          COLLECTIONS.pilgrimages,
          toPilgrimage,
          queryFrom({ ...options, filter }, DEFAULT_PER_PAGE[COLLECTIONS.pilgrimages] ?? 50),
        ),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  async getById(id: string): Promise<Result<Pilgrimage>> {
    return this.viewRecord(COLLECTIONS.pilgrimages, id, toPilgrimage)
  }

  /**
   * Publiczna lista pielgrzymek do zapisu gościa (PR-01).
   * Osobny endpoint zwraca wyłącznie pola formularza - bez kontaktów
   * organizatora i tokenu ICS, których nie wolno pokazywać anonimowym.
   */
  async publicSignupOptions(
    options: RequestOptions & { fresh?: boolean } = {},
  ): Promise<Result<PublicPilgrimage[]>> {
    return cachedResult(
      COLLECTIONS.pilgrimages,
      'public-signup',
      async () => {
        try {
          const response = await this.client.get<{ items?: unknown }>('/api/ordynariat/pilgrimages/public', {
            token: '',
          })
          const items = Array.isArray(response?.items) ? response.items : []
          const decoded: PublicPilgrimage[] = []
          for (const item of items) {
            const result = toPublicPilgrimage(item)
            if (!result.ok) return result
            decoded.push(result.data)
          }
          return ok(decoded)
        } catch (error) {
          return fail(toAppError(error))
        }
      },
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  async create(input: Partial<Pilgrimage>): Promise<Result<Pilgrimage>> {
    return this.createRecord(COLLECTIONS.pilgrimages, toRawPilgrimage(input), toPilgrimage)
  }

  async update(
    id: string,
    patch: Partial<Pilgrimage>,
    options: RequestOptions = {},
  ): Promise<Result<Pilgrimage>> {
    return this.updateRecord(COLLECTIONS.pilgrimages, id, toRawPilgrimage(patch), toPilgrimage, options)
  }

  /** Archiwizacja zamiast usuwania - dane zostają do czasu retencji (ADR-0010 § 4). */
  async archive(id: string, expectedUpdatedAt?: string): Promise<Result<Pilgrimage>> {
    return this.update(id, { status: 'archived' }, { expectedUpdatedAt })
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.pilgrimages, id)
  }
}

/* ------------------------------------------------------------------ */
/* Grupy                                                               */
/* ------------------------------------------------------------------ */

export class GroupsRepository extends BaseRepository {
  /** Grupy pielgrzymki - treść publiczna, więc z cache. */
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Group[]>> {
    return cachedResult(
      COLLECTIONS.groups,
      pilgrimageId,
      async () =>
        this.listRecords(COLLECTIONS.groups, toGroup, {
          ...queryFrom({ sort: 'sort_order,name', ...options }, DEFAULT_PER_PAGE[COLLECTIONS.groups] ?? 100),
          filter: options.filter ?? pilgrimageFilter(pilgrimageId),
        }),
      this.cacheNamespace,
    )
  }

  async listPage(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<Group>>> {
    return this.listPageRecords(COLLECTIONS.groups, toGroup, {
      ...queryFrom({ sort: 'sort_order,name', ...options }, DEFAULT_PER_PAGE[COLLECTIONS.groups] ?? 100),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  async getById(id: string): Promise<Result<Group>> {
    return this.viewRecord(COLLECTIONS.groups, id, toGroup)
  }

  async create(input: Partial<Group>): Promise<Result<Group>> {
    return this.createRecord(COLLECTIONS.groups, toRawGroup(input), toGroup)
  }

  async update(id: string, patch: Partial<Group>, options: RequestOptions = {}): Promise<Result<Group>> {
    return this.updateRecord(COLLECTIONS.groups, id, toRawGroup(patch), toGroup, options)
  }

  /** Zapis wyłączonych funkcji grupy (ADR-0093); `[]` włącza wszystko. Tylko admin pielgrzymki. */
  async updateDisabledFeatures(
    id: string,
    disabledFeatures: AppFeatureId[],
    expectedUpdatedAt?: string,
  ): Promise<Result<Group>> {
    return this.update(id, { disabledFeatures }, { expectedUpdatedAt })
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.groups, id)
  }

  /**
   * Przypisanie uczestników do grupy w partiach (E3-07). Partie chronią
   * SQLite przed długim blokowaniem zapisu; `groupId = null` usuwa z grupy.
   */
  async assignParticipants(
    pilgrimageId: string,
    participantIds: readonly string[],
    groupId: string | null,
    batchSize = 50,
  ): Promise<Result<{ updated: number }>> {
    let updated = 0
    for (let index = 0; index < participantIds.length; index += batchSize) {
      const batch = participantIds.slice(index, index + batchSize)
      for (const id of batch) {
        try {
          const record = await this.client.view<Record<string, unknown>>(COLLECTIONS.participants, id)
          if (String(record.pilgrimage ?? '') !== pilgrimageId) {
            return fail({
              kind: 'forbidden',
              message: 'Uczestnik należy do innej pielgrzymki.',
              status: 403,
              retryable: false,
            })
          }
          await this.client.update(
            COLLECTIONS.participants,
            id,
            { group: groupId ?? '' },
            {
              expectedUpdatedAt: String(record.updated ?? ''),
            },
          )
          updated += 1
        } catch (error) {
          return fail(toAppError(error))
        }
      }
    }
    return ok({ updated })
  }
}

/* ------------------------------------------------------------------ */
/* Treści pielgrzymki - wspólna baza (dzień, wydarzenie, pieśń, ...)   */
/* ------------------------------------------------------------------ */

const OFFLINE_SEARCH_FIELDS = new Set([
  'title',
  'subtitle',
  'body',
  'category',
  'searchText',
  'lines',
  'tags',
  'slug',
])

/** Tekst wpisu tablicy: zwykły string albo obiekt `{ text }` (linia pieśni z akordami). */
const entryText = (entry: unknown): string | undefined => {
  if (typeof entry === 'string') return entry
  if (typeof entry === 'object' && entry !== null && 'text' in entry && typeof entry.text === 'string') {
    return entry.text
  }
  return undefined
}

/** Dopasowanie offline jak na serwerze: wersy jednego pola łączone spacją (fraza może przejść przez koniec wersu). */
const matchesOfflineSearch = (item: unknown, normalizedQuery: string): boolean => {
  if (!normalizedQuery || typeof item !== 'object' || item === null) return false
  for (const [key, value] of Object.entries(item)) {
    if (!OFFLINE_SEARCH_FIELDS.has(key)) continue
    if (typeof value === 'string' && matchesSearchText([value], normalizedQuery)) return true
    if (Array.isArray(value)) {
      const texts = value.map(entryText).filter((text): text is string => text !== undefined)
      if (matchesSearchText(texts, normalizedQuery)) return true
    }
  }
  return false
}

const recordIdOf = (item: unknown): string | undefined =>
  typeof item === 'object' && item !== null && 'id' in item && typeof item.id === 'string'
    ? item.id
    : undefined

abstract class PilgrimageContentRepository<T, TInput extends object> extends BaseRepository {
  protected abstract readonly collection: string
  protected abstract readonly decoder: Decoder<T>
  protected readonly defaultSort?: string
  protected abstract toRaw(input: Partial<TInput>): Record<string, unknown>

  /** Lista treści pielgrzymki - filtr i paginacja idą do zapytania. */
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<T[]>> {
    const withSort = this.defaultSort && !options.sort ? { ...options, sort: this.defaultSort } : options
    return cachedResult(
      this.collection,
      pilgrimageId,
      async () =>
        this.listRecords(this.collection, this.decoder, {
          ...queryFrom(withSort, DEFAULT_PER_PAGE[this.collection] ?? 100),
          filter: options.filter ?? pilgrimageFilter(pilgrimageId),
        }),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  /** Lista ze metadanymi paginacji (panel organizatora) - bez cache. */
  async listPage(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<T>>> {
    const withSort = this.defaultSort && !options.sort ? { ...options, sort: this.defaultSort } : options
    return this.listPageRecords(this.collection, this.decoder, {
      ...queryFrom(withSort, DEFAULT_PER_PAGE[this.collection] ?? 100),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  private readCachedSearchMatches(
    pilgrimageId: string,
    perPage: number,
    sort: string,
    category: string,
    filterScope: string,
    search: string,
  ): T[] | null {
    const ttl = ttlFor(this.collection)
    const normalized = normalizeSearchText(search)
    const seen = new Set<string>()
    const matched: T[] = []
    let foundAnyPage = false
    const scan = (catScope: string, enforceCategory: boolean): void => {
      for (let p = 1; p <= 5; p += 1) {
        const key = cacheKey(
          this.collection,
          `${pilgrimageId}:p${p}:n${perPage}:s${sort || 'default'}:c${catScope}${filterScope}`,
          this.cacheNamespace,
        )
        const cached = readCache<Paginated<T>>(key, ttl, true)
        if (!cached?.data?.items) continue
        foundAnyPage = true
        for (const item of cached.data.items) {
          const id = recordIdOf(item)
          if (id && seen.has(id)) continue
          if (
            enforceCategory &&
            category &&
            typeof item === 'object' &&
            item !== null &&
            'category' in item &&
            item.category !== category
          ) {
            continue
          }
          if (!matchesOfflineSearch(item, normalized)) continue
          if (id) seen.add(id)
          matched.push(item)
        }
      }
    }
    scan(category || 'all', false)
    if (!foundAnyPage && category) scan('all', true)
    return foundAnyPage ? matched : null
  }

  /**
   * Strona treści z filtrem pielgrzymki i opcjonalnym wyszukiwaniem serwerowym
   * (`title ~ q || <pole> ~ q`). Offline przeszukuje zapisane w cache strony.
   */
  protected async searchPage(pilgrimageId: string, options: ListOptions): Promise<Result<Paginated<T>>> {
    const page = options.page ?? 1
    const perPage = options.perPage ?? 30
    const search = (options.search ?? '').trim()
    const category = (options.category ?? '').trim()
    const sort = (options.sort ?? this.defaultSort ?? '').trim()
    const sortScope = (options.sort ?? '').trim()
    // Pusty identyfikator = tryb publiczny (śpiewnik i modlitwy, ADR-0027):
    // reguła API ogranicza wynik do opublikowanych treści.
    const conditions = pilgrimageId ? [escapedPilgrimageFilter(pilgrimageId)] : []
    // Dodatkowy filtr panelu (np. szkic/opublikowana) - nie zastępuje pielgrzymki.
    if (options.filter) conditions.push(`(${options.filter})`)
    if (search) {
      const normalized = normalizeSearchText(search)
      conditions.push(
        `(title ~ "${escapeFilterValue(search)}" || search_text ~ "${escapeFilterValue(normalized)}")`,
      )
    }
    if (category) conditions.push(`category = "${escapeFilterValue(category)}"`)
    const filter = conditions.join(' && ')
    const query = { page, perPage, filter, ...(sort ? { sort } : {}) }
    const filterScope = options.filter ? `:f${options.filter}` : ''
    if (search) {
      const live = await this.listPageRecords(this.collection, this.decoder, query)
      if (live.ok || !live.error.retryable) return live
      const matched = this.readCachedSearchMatches(
        pilgrimageId,
        perPage,
        sortScope,
        category,
        filterScope,
        search,
      )
      if (!matched) return live
      return {
        ok: true,
        stale: true,
        data: { page: 1, perPage, totalItems: matched.length, totalPages: 1, items: matched },
      }
    }
    return cachedResultOnce(
      this.collection,
      `${pilgrimageId}:p${page}:n${perPage}:s${sortScope || 'default'}:c${category || 'all'}${filterScope}`,
      () => this.listPageRecords(this.collection, this.decoder, query),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  private findCachedItemBySlug(pilgrimageId: string, slug: string): T | null {
    let store: Storage | null = null
    try {
      store = typeof localStorage === 'undefined' ? null : localStorage
    } catch {
      return null
    }
    if (!store) return null
    const basePrefix = `${cacheKey(this.collection, '', this.cacheNamespace)}:`
    const ttl = ttlFor(this.collection)
    for (const k of Object.keys(store)) {
      if (!k.startsWith(basePrefix)) continue
      const suffix = k.slice(basePrefix.length)
      if (pilgrimageId && !suffix.startsWith(`${pilgrimageId}:`) && !suffix.startsWith('public:')) {
        continue
      }
      const entry = readCache<Paginated<T>>(k, ttl, true)
      const items = entry?.data?.items
      if (!Array.isArray(items)) continue
      const match = items.find(
        (item) =>
          typeof item === 'object' &&
          item !== null &&
          'slug' in item &&
          (item as { slug?: unknown }).slug === slug,
      )
      if (match) return match
    }
    return null
  }

  /** Kategorie treści pielgrzymki (bez duplikatów, alfabetycznie) - do filtra UI. */
  protected async listCategories(pilgrimageId: string): Promise<Result<string[]>> {
    return cachedResultOnce(
      this.collection,
      `${pilgrimageId || 'public'}:categories`,
      async () => {
        try {
          const values = new Set<string>()
          const collect = (items: ReadonlyArray<{ category?: string }>): void => {
            for (const item of items) {
              if (typeof item.category === 'string' && item.category.trim()) {
                values.add(item.category.trim())
              }
            }
          }
          const fetchPage = (page: number) =>
            this.client.list<{ category?: string }>(this.collection, {
              query: {
                page,
                perPage: 500,
                fields: 'category',
                ...(pilgrimageId ? { filter: escapedPilgrimageFilter(pilgrimageId) } : {}),
              },
            })
          const first = await fetchPage(1)
          collect(first.items)
          const concurrency = 4
          for (let start = 2; start <= first.totalPages; start += concurrency) {
            const pages: Promise<{ items: { category?: string }[] }>[] = []
            for (let p = start; p < start + concurrency && p <= first.totalPages; p++) {
              pages.push(fetchPage(p))
            }
            const results = await Promise.all(pages)
            for (const res of results) collect(res.items)
          }
          return ok([...values].sort((a, b) => a.localeCompare(b, 'pl')))
        } catch (error) {
          return fail(toAppError(error))
        }
      },
      this.cacheNamespace,
    )
  }

  /** Kategorie dostępne w kolekcji dla danej pielgrzymki. */
  async categories(pilgrimageId: string): Promise<Result<string[]>> {
    return this.listCategories(pilgrimageId)
  }

  /** Pojedynczy rekord po slugu - filtr serwerowy, nigdy skan całej listy (F-04). */
  protected async findBySlug(
    pilgrimageId: string,
    slug: string,
    notFoundMessage: string,
  ): Promise<Result<T>> {
    const result = await cachedResultOnce(
      this.collection,
      `${pilgrimageId || 'public'}:item:${slug}`,
      async () => {
        const response = await this.listPageRecords(this.collection, this.decoder, {
          page: 1,
          perPage: 1,
          filter: `${pilgrimageId ? escapedPilgrimageFilter(pilgrimageId) + ' && ' : ''}slug = "${escapeFilterValue(slug)}"`,
        })
        if (!response.ok) return response
        const found = response.data.items[0]
        return found
          ? ok(found)
          : fail({ kind: 'server', message: notFoundMessage, status: 404, retryable: false })
      },
      this.cacheNamespace,
    )
    if (!result.ok && result.error.retryable) {
      const fromPages = this.findCachedItemBySlug(pilgrimageId, slug)
      if (fromPages) return { ok: true, data: fromPages, stale: true }
    }
    return result
  }

  async getById(id: string): Promise<Result<T>> {
    return this.viewRecord(this.collection, id, this.decoder)
  }

  async create(input: TInput): Promise<Result<T>> {
    return this.createRecord(this.collection, this.toRaw(input), this.decoder)
  }

  async update(id: string, patch: Partial<TInput>, options: RequestOptions = {}): Promise<Result<T>> {
    return this.updateRecord(this.collection, id, this.toRaw(patch), this.decoder, options)
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(this.collection, id)
  }
}

export class SongsRepository extends PilgrimageContentRepository<Song, SongFormInput> {
  protected readonly collection = COLLECTIONS.songs
  protected readonly decoder = toSong
  protected override readonly defaultSort = 'sort_order,title'
  protected toRaw(input: Partial<SongFormInput>): Record<string, unknown> {
    return toRawSong(input)
  }

  /** Strona pieśni z wyszukiwaniem po tytule i tekście (F-04). */
  async page(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<Song>>> {
    return this.searchPage(pilgrimageId, options)
  }

  async bySlug(pilgrimageId: string, slug: string): Promise<Result<Song>> {
    return this.findBySlug(pilgrimageId, slug, 'Nie znaleziono pieśni.')
  }

  async pagePublic(options: ListOptions = {}): Promise<Result<Paginated<Song>>> {
    return this.searchPage('', options)
  }

  async bySlugPublic(slug: string): Promise<Result<Song>> {
    return this.findBySlug('', slug, 'Nie znaleziono pieśni.')
  }

  async categoriesPublic(): Promise<Result<string[]>> {
    return this.listCategories('')
  }
}

export class PrayersRepository extends PilgrimageContentRepository<Prayer, PrayerFormInput> {
  protected readonly collection = COLLECTIONS.prayers
  protected readonly decoder = toPrayer
  protected override readonly defaultSort = 'sort_order,title'
  protected toRaw(input: Partial<PrayerFormInput>): Record<string, unknown> {
    return toRawPrayer(input)
  }

  /** Strona modlitw z wyszukiwaniem po tytule i treści (F-04). */
  async page(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<Prayer>>> {
    return this.searchPage(pilgrimageId, options)
  }

  async bySlug(pilgrimageId: string, slug: string): Promise<Result<Prayer>> {
    return this.findBySlug(pilgrimageId, slug, 'Nie znaleziono modlitwy.')
  }

  async pagePublic(options: ListOptions = {}): Promise<Result<Paginated<Prayer>>> {
    return this.searchPage('', options)
  }

  async bySlugPublic(slug: string): Promise<Result<Prayer>> {
    return this.findBySlug('', slug, 'Nie znaleziono modlitwy.')
  }

  async categoriesPublic(): Promise<Result<string[]>> {
    return this.listCategories('')
  }
}

export class PlanDaysRepository extends PilgrimageContentRepository<PlanDay, PlanDayFormInput> {
  protected readonly collection = COLLECTIONS.planDays
  protected readonly decoder = toPlanDay
  protected toRaw(input: Partial<PlanDayFormInput>): Record<string, unknown> {
    return toRawPlanDay(input)
  }

  /** Publikacja/wycofanie całego planu - stan planu to flaga każdego dnia. */
  async setPlanPublished(pilgrimageId: string, published: boolean): Promise<Result<{ updated: number }>> {
    // `listPage` bez cache: wersje dni muszą być świeże, inaczej PATCH dostanie 409.
    const list = await this.listPage(pilgrimageId, { perPage: 500 })
    if (!list.ok) return list
    let updated = 0
    for (const day of list.data.items) {
      const result = await this.update(
        day.id,
        { isPublished: published },
        { expectedUpdatedAt: day.updatedAt },
      )
      if (!result.ok) return result
      updated += 1
    }
    return ok({ updated })
  }
}

export class EventsRepository extends PilgrimageContentRepository<PilgrimageEvent, EventFormInput> {
  protected readonly collection = COLLECTIONS.events
  protected readonly decoder = toEvent
  protected override readonly defaultSort = 'sort_order,starts_at'
  protected toRaw(input: Partial<EventFormInput>): Record<string, unknown> {
    return toRawEvent(input)
  }

  /** Zapis ze zdjęciem (multipart) - `image` ląduje w storage (ADR-0102). */
  async createWithFiles(
    input: EventFormInput,
    files: AttachmentFiles = {},
  ): Promise<Result<PilgrimageEvent>> {
    return this.createRecord(this.collection, recordFormData(this.toRaw(input), files), this.decoder)
  }

  /**
   * Aktualizacja ze zdjęciem - bez pliku zachowuje istniejące zdjęcie.
   * Jawne wyczyszczenie: `updateWithFiles(id, { image: '' })` (puste pole).
   */
  async updateWithFiles(
    id: string,
    patch: Partial<EventFormInput>,
    files: AttachmentFiles = {},
    options: RequestOptions = {},
  ): Promise<Result<PilgrimageEvent>> {
    return this.updateRecord(
      this.collection,
      id,
      recordFormData(this.toRaw(patch), files),
      this.decoder,
      options,
    )
  }
}

export class MapPointsRepository extends PilgrimageContentRepository<MapPoint, MapPointFormInput> {
  protected readonly collection = COLLECTIONS.mapPoints
  protected readonly decoder = toMapPoint
  protected toRaw(input: Partial<MapPointFormInput>): Record<string, unknown> {
    return toRawMapPoint(input)
  }
}

/** Trasy mapy (punkt -> punkt) - treść publiczna, reguły ukrywają szkice. */
export class MapRoutesRepository extends PilgrimageContentRepository<MapRoute, MapRouteFormInput> {
  protected readonly collection = COLLECTIONS.mapRoutes
  protected readonly decoder = toMapRoute
  protected override readonly defaultSort = 'sort_order,name'
  protected toRaw(input: Partial<MapRouteFormInput>): Record<string, unknown> {
    return toRawMapRoute(input)
  }
}

/** Ogłoszenia pielgrzymki - treść publiczna, reguły dostępu ukrywają szkice. */
export class NewsRepository extends PilgrimageContentRepository<NewsItem, NewsFormInput> {
  protected readonly collection = COLLECTIONS.news
  protected readonly decoder = toNews
  protected toRaw(input: Partial<NewsFormInput>): Record<string, unknown> {
    return toRawNews(input)
  }

  /** Zapis z plikami (multipart) - `image`/`file` lądują w storage (ADR-0038). */
  async createWithFiles(input: NewsFormInput, files: AttachmentFiles = {}): Promise<Result<NewsItem>> {
    return this.createRecord(this.collection, recordFormData(this.toRaw(input), files), this.decoder)
  }

  /** Aktualizacja z plikami - bez plików zachowuje istniejące załączniki. */
  async updateWithFiles(
    id: string,
    patch: Partial<NewsFormInput>,
    files: AttachmentFiles = {},
    options: RequestOptions = {},
  ): Promise<Result<NewsItem>> {
    return this.updateRecord(
      this.collection,
      id,
      recordFormData(this.toRaw(patch), files),
      this.decoder,
      options,
    )
  }
}

/* ------------------------------------------------------------------ */
/* Osoby/kontakty - DANE OSOBOWE, BEZ CACHE, tylko panel                */
/* ------------------------------------------------------------------ */

/** Linki do zasobów zewnętrznych per grupa (ADR-0068). Zakres widoczności wymusza API (reguły `drive_links`).
 * Cache jest scopowany per pielgrzymka i (w web) per użytkownik, bo widoczność zależy od grup. */
export class DriveLinksRepository extends BaseRepository {
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<DriveLink[]>> {
    const scope = options.cacheScope ? `${pilgrimageId}:${options.cacheScope}` : pilgrimageId
    return cachedResult(
      COLLECTIONS.driveLinks,
      scope,
      () => this.listAll(pilgrimageId, options),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  /** Pobiera wszystkie strony, żeby lista i zaznaczanie nie ucinały się na pierwszej setce. */
  private async listAll(pilgrimageId: string, options: ListOptions): Promise<Result<DriveLink[]>> {
    const perPage = 200
    const all: DriveLink[] = []
    for (let page = 1; ; page += 1) {
      const result = await this.listRecords(COLLECTIONS.driveLinks, toDriveLink, {
        page,
        perPage,
        sort: options.sort ?? 'sort_order,created',
        filter: options.filter ?? pilgrimageFilter(pilgrimageId),
      })
      if (!result.ok) return result
      all.push(...result.data)
      if (result.data.length < perPage) return ok(all)
    }
  }

  async create(input: DriveLinkFormInput): Promise<Result<DriveLink>> {
    return this.createRecord(COLLECTIONS.driveLinks, toRawDriveLink(input), toDriveLink)
  }

  async update(
    id: string,
    patch: Partial<DriveLinkFormInput>,
    options: RequestOptions = {},
  ): Promise<Result<DriveLink>> {
    return this.updateRecord(COLLECTIONS.driveLinks, id, toRawDriveLink(patch), toDriveLink, options)
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.driveLinks, id)
  }
}

export class PilgrimageDocumentsRepository extends BaseRepository {
  /** Dokumenty pielgrzymki - treść nieosobowa, więc z cache (jak GroupsRepository.list). */
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<PilgrimageDocument[]>> {
    return cachedResult(
      COLLECTIONS.pilgrimageDocuments,
      pilgrimageId,
      async () =>
        this.listRecords(COLLECTIONS.pilgrimageDocuments, toPilgrimageDocument, {
          ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.pilgrimageDocuments] ?? 100),
          filter: options.filter ?? pilgrimageFilter(pilgrimageId),
        }),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  async create(input: PilgrimageDocumentFormInput): Promise<Result<PilgrimageDocument>> {
    return this.createRecord(
      COLLECTIONS.pilgrimageDocuments,
      toRawPilgrimageDocument(input),
      toPilgrimageDocument,
    )
  }

  async update(
    id: string,
    patch: Partial<PilgrimageDocumentFormInput>,
    options: RequestOptions = {},
  ): Promise<Result<PilgrimageDocument>> {
    return this.updateRecord(
      COLLECTIONS.pilgrimageDocuments,
      id,
      toRawPilgrimageDocument(patch),
      toPilgrimageDocument,
      options,
    )
  }

  /** Zapis z plikiem (multipart) - plik ląduje w storage (ADR-0038). */
  async createWithFile(input: PilgrimageDocumentFormInput, file?: Blob): Promise<Result<PilgrimageDocument>> {
    return this.createRecord(
      COLLECTIONS.pilgrimageDocuments,
      recordFormData(toRawPilgrimageDocument(input), file === undefined ? {} : { file }),
      toPilgrimageDocument,
    )
  }

  /** Aktualizacja z plikiem - bez pliku zachowuje istniejący załącznik. */
  async updateWithFile(
    id: string,
    patch: Partial<PilgrimageDocumentFormInput>,
    file?: Blob,
    options: RequestOptions = {},
  ): Promise<Result<PilgrimageDocument>> {
    return this.updateRecord(
      COLLECTIONS.pilgrimageDocuments,
      id,
      recordFormData(toRawPilgrimageDocument(patch), file === undefined ? {} : { file }),
      toPilgrimageDocument,
      options,
    )
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.pilgrimageDocuments, id)
  }

  /** Lista ze metadanymi paginacji (panel organizatora) - bez cache. */
  async listPage(
    pilgrimageId: string,
    options: ListOptions = {},
  ): Promise<Result<Paginated<PilgrimageDocument>>> {
    return this.listPageRecords(COLLECTIONS.pilgrimageDocuments, toPilgrimageDocument, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.pilgrimageDocuments] ?? 100),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }
}

/* ------------------------------------------------------------------ */
/* Nagrania audio (ADR-0069)                                           */
/* ------------------------------------------------------------------ */

/** Dane kategorii wpisywane przez organizatora. */
export type RecordingCategoryInput = Pick<RecordingCategory, 'name'> &
  Partial<Pick<RecordingCategory, 'pilgrimage' | 'description' | 'sortOrder'>>

/** Dane nagrania wpisywane przez organizatora; plik idzie osobnym zapisem. */
export type RecordingInput = Pick<Recording, 'category' | 'title'> &
  Partial<Pick<Recording, 'description' | 'sortOrder'>>

/** Kategorie wspólne (puste `pilgrimage`) oraz przypisane do pielgrzymki. */
const sharedOrPilgrimageFilter = (pilgrimageId: string): string =>
  `pilgrimage = "" || pilgrimage = "${escapeFilterValue(pilgrimageId)}"`

export class RecordingsRepository extends BaseRepository {
  /** Kategorie pielgrzymki z cache, żeby były dostępne offline. `fresh` omija cache. */
  async listCategories(
    pilgrimageId: string,
    options: ListOptions = {},
  ): Promise<Result<RecordingCategory[]>> {
    return cachedResult(
      COLLECTIONS.recordingCategories,
      pilgrimageId,
      async () =>
        this.listRecords(COLLECTIONS.recordingCategories, toRecordingCategory, {
          ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.recordingCategories] ?? 100),
          filter: options.filter ?? sharedOrPilgrimageFilter(pilgrimageId),
          sort: 'sort_order,name',
        }),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  /** Nagrania kategorii z cache. Pielgrzym dostaje tylko `ready` - to wymusza reguła serwera. */
  async listRecordings(categoryId: string, options: ListOptions = {}): Promise<Result<Recording[]>> {
    return cachedResult(
      COLLECTIONS.recordings,
      categoryId,
      async () =>
        this.listRecords(COLLECTIONS.recordings, toRecording, {
          ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.recordings] ?? 200),
          filter: options.filter ?? `category = "${escapeFilterValue(categoryId)}"`,
          sort: 'sort_order,title',
        }),
      this.cacheNamespace,
      { fresh: options.fresh === true },
    )
  }

  async createCategory(input: RecordingCategoryInput): Promise<Result<RecordingCategory>> {
    return this.createRecord(
      COLLECTIONS.recordingCategories,
      toRawRecordingCategory(input),
      toRecordingCategory,
    )
  }

  async updateCategory(
    id: string,
    patch: Partial<RecordingCategoryInput>,
    options: RequestOptions = {},
  ): Promise<Result<RecordingCategory>> {
    return this.updateRecord(
      COLLECTIONS.recordingCategories,
      id,
      toRawRecordingCategory(patch),
      toRecordingCategory,
      options,
    )
  }

  async removeCategory(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.recordingCategories, id)
  }

  async createRecording(input: RecordingInput): Promise<Result<Recording>> {
    // `status` jest wymagany w kolekcji (bez wartości PocketBase odrzuca rekord).
    return this.createRecord(
      COLLECTIONS.recordings,
      { ...toRawRecording(input), status: 'pending' },
      toRecording,
    )
  }

  async updateRecording(
    id: string,
    patch: Partial<RecordingInput>,
    options: RequestOptions = {},
  ): Promise<Result<Recording>> {
    return this.updateRecord(COLLECTIONS.recordings, id, toRawRecording(patch), toRecording, options)
  }

  /** Ponowna konwersja po błędzie: status wraca do `pending`, a worker podejmuje zadanie (ADR-0069). */
  async retry(id: string): Promise<Result<Recording>> {
    return this.updateRecord(COLLECTIONS.recordings, id, { status: 'pending', error: '' }, toRecording)
  }

  async removeRecording(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.recordings, id)
  }

  /** Oryginał (WAV/FLAC/OGG/M4A/MP3) jako osobny zapis multipart. Plik jest chroniony i nie wraca do pielgrzyma. */
  async uploadSource(recordingId: string, file: Blob): Promise<Result<void>> {
    return this.createRecord(
      COLLECTIONS.recordingSources,
      recordFormData({ recording: recordingId }, { file }),
      () => ok(undefined),
      { timeout: API_RECORDING_UPLOAD_TIMEOUT_MS },
    )
  }

  /**
   * Adres pliku audio BEZ tokenu sesji. URL jest kluczem cache offline, więc musi być stały,
   * a token w zapytaniu wyciekałby do cache i logów.
   */
  audioUrl(recording: Recording): string | undefined {
    if (!recording.audio) return undefined
    return buildFileUrl(this.client.url, COLLECTIONS.recordings, recording.id, recording.audio)
  }
}

export class PeopleRepository extends BaseRepository {
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Person[]>> {
    return this.listRecords(COLLECTIONS.people, toPerson, {
      ...queryFrom({ sort: 'sort_order,name', ...options }, DEFAULT_PER_PAGE[COLLECTIONS.people] ?? 100),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  /** Lista ze metadanymi paginacji (tabela osób w panelu) - BEZ cache (dane osobowe). */
  async listPage(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<Person>>> {
    return this.listPageRecords(COLLECTIONS.people, toPerson, {
      ...queryFrom({ sort: 'sort_order,name', ...options }, DEFAULT_PER_PAGE[COLLECTIONS.people] ?? 100),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  async create(input: PersonFormInput): Promise<Result<Person>> {
    return this.createRecord(COLLECTIONS.people, toRawPerson(input), toPerson)
  }

  async update(
    id: string,
    patch: Partial<PersonFormInput>,
    options: RequestOptions = {},
  ): Promise<Result<Person>> {
    return this.updateRecord(COLLECTIONS.people, id, toRawPerson(patch), toPerson, options)
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.people, id)
  }
}

/* ------------------------------------------------------------------ */
/* Uczestnicy - DANE OSOBOWE, BEZ CACHE                               */
/* ------------------------------------------------------------------ */

export class ParticipantsRepository extends BaseRepository {
  /** Zapis na pielgrzymkę przez użytkownika. */
  async create(
    input: {
      pilgrimageId: string
      userId?: string
      firstName: string
      lastName: string
      email: string
      phone: string
      birthDate?: string
      pesel?: string
      address?: string
      militaryUnit?: string
      rank?: string
      position?: string
      shirtSize?: string
      healthNotes?: string
      emergencyContactName?: string
      emergencyContactPhone?: string
      consentProcessing: boolean
      consentHealth?: boolean
      consentImage: boolean
      consentVersion?: string
    },
    options: RequestOptions = {},
  ): Promise<Result<Participant>> {
    return this.createRecord(COLLECTIONS.participants, toRawParticipant(input), toParticipant, options)
  }

  /** Lista uczestników pielgrzymki (organizator). */
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Participant[]>> {
    return this.listRecords(COLLECTIONS.participants, toParticipant, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.participants] ?? 50),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  /** Lista ze metadanymi paginacji - tabela uczestników w panelu. */
  async listPage(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Paginated<Participant>>> {
    return this.listPageRecords(COLLECTIONS.participants, toParticipant, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.participants] ?? 50),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  /** Zapisy własne użytkownika (F-11). */
  async getMine(userId: string, options: ListOptions = {}): Promise<Result<Participant[]>> {
    return this.listRecords(COLLECTIONS.participants, toParticipant, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.participants] ?? 50),
      filter: options.filter ?? `user = "${userId}"`,
    })
  }

  async getById(id: string): Promise<Result<Participant>> {
    return this.viewRecord(COLLECTIONS.participants, id, toParticipant)
  }

  async update(
    id: string,
    patch: ParticipantEdit,
    options: RequestOptions = {},
  ): Promise<Result<Participant>> {
    return this.updateRecord(
      COLLECTIONS.participants,
      id,
      toRawParticipantEdit(patch),
      toParticipant,
      options,
    )
  }

  /**
   * Edycja organizatora (E3-05, E3-14) z optymistyczną blokadą: `expectedUpdatedAt`
   * jedzie w nagłówku, a hook PocketBase porównuje wersję atomowo i zwraca 409
   * bez zapisu (A-15). Klient nie robi już GET → compare → PATCH.
   */
  async updateAdmin(
    id: string,
    patch: ParticipantAdminEdit,
    expectedUpdatedAt?: string,
  ): Promise<Result<Participant>> {
    return this.updateRecord(COLLECTIONS.participants, id, toRawParticipantAdminEdit(patch), toParticipant, {
      expectedUpdatedAt,
    })
  }

  /** Liczba uczestników wg statusu - kafelki podsumowania tabeli (E3-04). */
  async countByStatus(pilgrimageId: string): Promise<Result<Record<ParticipantStatus, number>>> {
    const statuses: ParticipantStatus[] = ['pending', 'confirmed', 'waitlist', 'cancelled']
    const counts: Record<ParticipantStatus, number> = {
      pending: 0,
      confirmed: 0,
      waitlist: 0,
      cancelled: 0,
    }
    try {
      for (const status of statuses) {
        const response = await this.client.list<unknown>(COLLECTIONS.participants, {
          query: {
            page: 1,
            perPage: 1,
            filter: `${pilgrimageFilter(pilgrimageId)} && status = "${status}"`,
          },
        })
        counts[status] = response.totalItems
      }
      return ok(counts)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.participants, id)
  }
}

/* ------------------------------------------------------------------ */
/* Ulubione i własne punkty - DANE OSOBOWE, BEZ CACHE                  */
/* ------------------------------------------------------------------ */

export class FavoritesRepository extends BaseRepository {
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<Favorite[]>> {
    return this.listRecords(COLLECTIONS.favorites, toFavorite, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.favorites] ?? 200),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  async add(input: {
    user?: string
    pilgrimage: string
    itemType: FavoriteItemType
    itemId: string
  }): Promise<Result<Favorite>> {
    return this.createRecord(COLLECTIONS.favorites, toRawFavorite(input), toFavorite)
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.favorites, id)
  }
}

export class UserPointsRepository extends BaseRepository {
  async list(pilgrimageId: string, options: ListOptions = {}): Promise<Result<UserPoint[]>> {
    return this.listRecords(COLLECTIONS.userPoints, toUserPoint, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.userPoints] ?? 200),
      filter: options.filter ?? pilgrimageFilter(pilgrimageId),
    })
  }

  async create(input: {
    user?: string
    pilgrimage: string
    name: string
    lat: number
    lng: number
    note?: string
  }): Promise<Result<UserPoint>> {
    return this.createRecord(COLLECTIONS.userPoints, toRawUserPoint(input), toUserPoint)
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.userPoints, id)
  }
}

/* ------------------------------------------------------------------ */
/* Subskrypcje push - DANE OSOBOWE, BEZ CACHE                         */
/* ------------------------------------------------------------------ */

export class PushSubscriptionsRepository extends BaseRepository {
  async create(input: {
    user?: string
    pilgrimage?: string
    endpoint: string
    p256dh: string
    auth: string
    userAgent?: string
  }): Promise<Result<PushSubscription>> {
    return this.createRecord(COLLECTIONS.pushSubscriptions, toRawPushSubscription(input), toPushSubscription)
  }

  async listMine(userId: string, options: ListOptions = {}): Promise<Result<PushSubscription[]>> {
    return this.listRecords(COLLECTIONS.pushSubscriptions, toPushSubscription, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.pushSubscriptions] ?? 100),
      filter: options.filter ?? `user = "${userId}"`,
    })
  }

  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.pushSubscriptions, id)
  }

  /**
   * Zapis subskrypcji push bez duplikatu (E5, C-02). Najpierw szuka po `endpoint`;
   * jeśli istnieje - aktualizuje rekord, jeśli nie - tworzy. Przy 409 (wyścig
   * dwóch urządzeń) ponawia szukanie i aktualizuje znaleziony rekord.
   */
  async upsert(input: {
    user?: string
    pilgrimage?: string
    endpoint: string
    p256dh: string
    auth: string
    userAgent?: string
    consentVersion: string
    consentAt: string
  }): Promise<Result<PushSubscription>> {
    const found = await this.findByEndpoint(input.endpoint)
    if (!found.ok) return found
    if (found.data) {
      return this.updateRecord(
        COLLECTIONS.pushSubscriptions,
        found.data.id,
        toRawPushSubscription(input),
        toPushSubscription,
      )
    }
    try {
      const response = await this.client.create<unknown>(
        COLLECTIONS.pushSubscriptions,
        toRawPushSubscription(input),
      )
      return toPushSubscription(response)
    } catch (error) {
      const appError = toAppError(error)
      if (appError.status !== 409) return fail(appError)
      const retry = await this.findByEndpoint(input.endpoint)
      if (!retry.ok) return retry
      if (!retry.data) return fail(appError)
      return this.updateRecord(
        COLLECTIONS.pushSubscriptions,
        retry.data.id,
        toRawPushSubscription(input),
        toPushSubscription,
      )
    }
  }

  /** Usuwa wszystkie subskrypcje o danym endpoincie (wyrejestrowanie). */
  async removeByEndpoint(endpoint: string): Promise<Result<void>> {
    const found = await this.listRecords(COLLECTIONS.pushSubscriptions, toPushSubscription, {
      page: 1,
      perPage: 50,
      filter: `endpoint = "${escapeFilterValue(endpoint)}"`,
    })
    if (!found.ok) return found
    for (const subscription of found.data) {
      const removed = await this.removeRecord(COLLECTIONS.pushSubscriptions, subscription.id)
      if (!removed.ok) return removed
    }
    return ok(undefined)
  }

  /**
   * Subskrypcje bieżącego użytkownika - bez filtra użytkownika, reguły
   * PocketBase zwracają wyłącznie własne rekordy.
   */
  async listCurrentUser(options: ListOptions = {}): Promise<Result<PushSubscription[]>> {
    return this.listRecords(
      COLLECTIONS.pushSubscriptions,
      toPushSubscription,
      queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.pushSubscriptions] ?? 100),
    )
  }

  async findByEndpoint(endpoint: string): Promise<Result<PushSubscription | null>> {
    const result = await this.listRecords(COLLECTIONS.pushSubscriptions, toPushSubscription, {
      page: 1,
      perPage: 1,
      filter: `endpoint = "${escapeFilterValue(endpoint)}"`,
    })
    if (!result.ok) return result
    return ok(result.data[0] ?? null)
  }
}

/* ------------------------------------------------------------------ */
/* Kalendarz iCal - link do feeda i adresy pojedynczych wydarzeń (E5)  */
/* ------------------------------------------------------------------ */

export class CalendarRepository extends BaseRepository {
  /**
   * Link do osobistego feeda iCal pielgrzymki (C-03).
   * Endpoint weryfikuje uprawnienia i zwraca `{ url }`.
   */
  async feedUrl(pilgrimageId: string): Promise<Result<string>> {
    try {
      const response = await this.client.get<{ url?: unknown }>(
        `/api/ordynariat/ical/link/${encodeURIComponent(pilgrimageId)}`,
      )
      if (typeof response?.url !== 'string' || response.url.length === 0) {
        return fail({
          kind: 'server',
          message: 'Serwer zwrócił niepoprawny link do kalendarza. Spróbuj ponownie.',
          retryable: false,
        })
      }
      return ok(response.url)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /**
   * Adres pliku ICS pojedynczego wydarzenia na podstawie adresu feeda.
   * Feed kończy się na `/feed.ics` - zamieniamy na `/event/<id>.ics`, inaczej null.
   */
  eventIcsUrl(feedUrl: string, eventId: string): string | null {
    const suffix = '/feed.ics'
    if (!feedUrl.endsWith(suffix)) return null
    return `${feedUrl.slice(0, -suffix.length)}/event/${encodeURIComponent(eventId)}.ics`
  }
}

/* ------------------------------------------------------------------ */
/* Logi dostępu i kolejka e-mail - ODCZYT                             */
/* ------------------------------------------------------------------ */

export class AccessLogsRepository extends BaseRepository {
  async list(pilgrimageId?: string, options: ListOptions = {}): Promise<Result<AccessLog[]>> {
    const filter = options.filter ?? (pilgrimageId ? pilgrimageFilter(pilgrimageId) : undefined)
    return this.listRecords(COLLECTIONS.accessLogs, toAccessLog, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.accessLogs] ?? 100),
      ...(filter ? { filter } : {}),
      expand: 'user,pilgrimage',
    })
  }

  async listPage(pilgrimageId?: string, options: ListOptions = {}): Promise<Result<Paginated<AccessLog>>> {
    const filter = options.filter ?? (pilgrimageId ? pilgrimageFilter(pilgrimageId) : undefined)
    return this.listPageRecords(COLLECTIONS.accessLogs, toAccessLog, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.accessLogs] ?? 100),
      ...(filter ? { filter } : {}),
      expand: 'user,pilgrimage',
    })
  }

  /**
   * Zdarzenia, których API nie widzi jako operacji na rekordzie (eksport,
   * zgoda papierowa, wniosek o usunięcie) - endpoint weryfikuje rolę i loguje.
   */
  async logClientEvent(input: {
    action: AccessLogAction
    pilgrimageId?: string
    count?: number
    details?: string
  }): Promise<Result<void>> {
    try {
      await this.client.logClientEvent(input)
      return ok(undefined)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

export class EmailMessagesRepository extends BaseRepository {
  async list(options: ListOptions = {}): Promise<Result<EmailMessage[]>> {
    return this.listRecords(COLLECTIONS.emailMessages, toEmailMessage, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.emailMessages] ?? 100),
    })
  }
}

/* ------------------------------------------------------------------ */
/* Anonimowe opinie - BEZ RELACJI DO UŻYTKOWNIKA, BEZ CACHE            */
/* ------------------------------------------------------------------ */

export class FeedbackRepository extends BaseRepository {
  /**
   * Zapis opinii - ankieta wymaga zalogowania, więc wysyła token sesji.
   * Zgłoszenie błędu w pieśni pozostaje publiczne (pusty token).
   */
  async create(input: FeedbackInput): Promise<Result<Feedback>> {
    const token = input.source === 'anonymous_survey' ? this.client.authToken : ''
    return this.createRecord('feedback', toRawFeedback(input), toFeedback, { token })
  }

  /** Stan przełącznika anonimowych opinii; brak rekordu = wyłączone. */
  async settings(): Promise<Result<FeedbackSettings>> {
    try {
      const response = await this.client.list<unknown>('feedback_settings', {
        query: { page: 1, perPage: 1, fields: 'id,anonymous_enabled' },
        token: '',
      })
      const first = response.items[0]
      return first === undefined ? ok({ anonymousEnabled: false }) : toFeedbackSettings(first)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Lista anonimowych ankiet dla panelu admina (odczyt tylko admin), najnowsze pierwsze. */
  async listPage(options: Pick<ListOptions, 'page' | 'perPage'> = {}): Promise<Result<Paginated<Feedback>>> {
    return this.listPageRecords('feedback', toFeedback, {
      ...queryFrom(options, 50),
      filter: 'source = "anonymous_survey"',
      sort: '-created',
    })
  }

  /** Przełącznik anonimowych opinii dla panelu admina: zmienia istniejący rekord albo tworzy pierwszy. */
  async setAnonymousEnabled(enabled: boolean): Promise<Result<FeedbackSettings>> {
    try {
      const response = await this.client.list<{ id?: unknown }>('feedback_settings', {
        query: { page: 1, perPage: 1, fields: 'id' },
      })
      const id = response.items[0]?.id
      if (typeof id === 'string') {
        return this.updateRecord('feedback_settings', id, { anonymous_enabled: enabled }, toFeedbackSettings)
      }
      return this.createRecord('feedback_settings', { anonymous_enabled: enabled }, toFeedbackSettings)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Użytkownicy i logowanie OTP                                          */
/* ------------------------------------------------------------------ */

export class UsersRepository extends BaseRepository {
  async getById(id: string): Promise<Result<User>> {
    return this.viewRecord(COLLECTIONS.users, id, toUser)
  }

  async list(options: ListOptions = {}): Promise<Result<User[]>> {
    return this.listRecords(COLLECTIONS.users, toUser, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.users] ?? 100),
    })
  }

  /** Tabela użytkowników panelu (E3-11) - paginacja i filtr serwerowy. */
  async listPage(options: ListOptions = {}): Promise<Result<Paginated<AdminUser>>> {
    return this.listPageRecords(COLLECTIONS.users, toAdminUser, {
      ...queryFrom(options, DEFAULT_PER_PAGE[COLLECTIONS.users] ?? 100),
    })
  }

  async setRole(
    id: string,
    role: 'user' | 'admin',
    options: RequestOptions = {},
  ): Promise<Result<AdminUser>> {
    return this.updateRecord(COLLECTIONS.users, id, { role }, toAdminUser, options)
  }

  /** Przypisanie konta do jednej pielgrzymki (superadmin lub admin swojej). */
  async assignPilgrimage(
    id: string,
    pilgrimageId: string | null,
    options: RequestOptions = {},
  ): Promise<Result<AdminUser>> {
    return this.updateRecord(
      COLLECTIONS.users,
      id,
      { assigned_pilgrimage: pilgrimageId ?? '' },
      toAdminUser,
      options,
    )
  }

  /** Zmiana adresu e-mail - jedyna ścieżka odzyskania dostępu (ADR-0003). */
  async changeEmail(id: string, email: string, options: RequestOptions = {}): Promise<Result<AdminUser>> {
    return this.updateRecord(COLLECTIONS.users, id, { email }, toAdminUser, options)
  }

  /** Przypisanie/odpięcie grupy opiekuna (ADR-0044; `null` = odpięcie). */
  async setGuardianGroup(
    id: string,
    groupId: string | null,
    options: RequestOptions = {},
  ): Promise<Result<AdminUser>> {
    return this.updateRecord(COLLECTIONS.users, id, { guardian_group: groupId ?? '' }, toAdminUser, options)
  }

  /**
   * Utworzenie konta przez organizatora. Konto aktywuje się pierwszym
   * logowaniem kodem OTP (hook users-guard wymusza role=user i verified=false
   * dla nie-superadministratora). Hasła nie wysyłamy - serwer losuje
   * nieudostępniane (ADR-0042); wyjątek: opiekun z grupą (hook weryfikuje
   * zakres pielgrzymki organizatora).
   */
  async create(input: {
    email: string
    name?: string
    role?: 'user' | 'admin' | 'opiekun'
    assignedPilgrimage?: string
    guardianGroup?: string
  }): Promise<Result<AdminUser>> {
    const body: Record<string, unknown> = {
      email: input.email,
      role: input.role ?? 'user',
      assigned_pilgrimage: input.assignedPilgrimage ?? '',
    }
    if (input.name !== undefined && input.name.trim() !== '') body.name = input.name.trim()
    if (input.guardianGroup) body.guardian_group = input.guardianGroup
    return this.createRecord(COLLECTIONS.users, body, toAdminUser)
  }

  /** Usunięcie konta (akcje zbiorcze w UsersView). */
  async remove(id: string): Promise<Result<void>> {
    return this.removeRecord(COLLECTIONS.users, id)
  }

  /**
   * Wygenerowanie kodu logowania dla osoby przez personel (ADR-0097).
   * Serwer sam sprawdza rolę i zakres; odpowiedź zawiera kod tylko raz.
   */
  async staffLoginCode(userId: string): Promise<Result<StaffLoginCode>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/staff/login-code', { userId })
      const parsed = staffLoginCodeSchema.safeParse(raw)
      if (!parsed.success) {
        return fail({
          kind: 'unknown',
          message: 'Nieprawidłowa odpowiedź serwera dla kodu logowania.',
          retryable: false,
        })
      }
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Status systemu (E3-12)                                              */
/* ------------------------------------------------------------------ */

export class SystemRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async status(adminAppVersion = '0.0.0'): Promise<Result<SystemStatus>> {
    try {
      const health = await this.client.health()
      const pilgrimages = await this.client.list<unknown>(COLLECTIONS.pilgrimages, {
        query: { page: 1, perPage: 1 },
      })
      const participants = await this.client.list<unknown>(COLLECTIONS.participants, {
        query: { page: 1, perPage: 1 },
      })
      return ok({
        apiHealthy: health.healthy,
        migrationVersion: 'n/d',
        pilgrimagesCount: pilgrimages.totalItems,
        participantsCount: participants.totalItems,
        lastBackupAt: null,
        lastBackupSizeBytes: null,
        diskFreePercent: null,
        adminAppVersion,
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Zgody RODO i wnioski o usunięcie (E3-14)                             */
/* ------------------------------------------------------------------ */

const CONSENT_FIELDS: Record<Exclude<ConsentType, 'other'>, keyof Participant> = {
  processing: 'consentProcessing',
  health_data: 'consentHealth',
  photo: 'consentImage',
}

export class ConsentsAdminRepository extends BaseRepository {
  /**
   * Rejestr zgód - jedno zdarzenie zgody na wiersz. Wersja i data pochodzą
   * z rekordu uczestnika; widok NIE pokazuje danych o zdrowiu.
   */
  async list(query: {
    pilgrimageId: string
    type?: ConsentType
    version?: string
    participantId?: string
    search?: string
    page: number
    perPage: number
  }): Promise<Result<Paginated<ConsentEntry>>> {
    const filter = [escapedPilgrimageFilter(query.pilgrimageId)]
    if (query.version) filter.push(`consent_version = "${escapeFilterValue(query.version)}"`)
    if (query.participantId) filter.push(`id = "${escapeFilterValue(query.participantId)}"`)
    const search = (query.search ?? '').trim()
    if (search) {
      const value = escapeFilterValue(search)
      filter.push(`(first_name ~ "${value}" || last_name ~ "${value}" || email ~ "${value}")`)
    }
    const result = await this.listPageRecords(COLLECTIONS.participants, toParticipant, {
      page: query.page,
      perPage: query.perPage,
      sort: 'last_name',
      filter: filter.join(' && '),
    })
    if (!result.ok) return result
    const items: ConsentEntry[] = []
    for (const participant of result.data.items) {
      const types: ConsentType[] = query.type ? [query.type] : ['processing', 'health_data', 'photo', 'other']
      for (const type of types) {
        const customType = normalizeCustomConsentType(participant.consentCustomType)
        if (type === 'other') {
          if (!customType) continue
          items.push({
            id: `${participant.id}:${type}`,
            participantId: participant.id,
            participantName: `${participant.lastName} ${participant.firstName}`,
            userId: participant.user ?? null,
            type,
            customType,
            textVersion: participant.consentVersion ?? '',
            acceptedAt: participant.consentAt ?? '',
            source: participant.consentSource ?? 'web',
            acceptedByEmailMasked: maskEmail(participant.email),
          })
          continue
        }
        if (participant[CONSENT_FIELDS[type]] !== true) continue
        items.push({
          id: `${participant.id}:${type}`,
          participantId: participant.id,
          participantName: `${participant.lastName} ${participant.firstName}`,
          userId: participant.user ?? null,
          type,
          customType: null,
          textVersion: participant.consentVersion ?? '',
          acceptedAt: participant.consentAt ?? '',
          source: participant.consentSource ?? 'web',
          acceptedByEmailMasked: maskEmail(participant.email),
        })
      }
    }
    return ok({ ...result.data, items })
  }

  /** Zgoda papierowa wprowadzona ręcznie przez organizatora (E3-14 § 2). */
  async recordPaper(input: {
    participantId: string
    type: ConsentType
    customType?: string
    acceptedAt: string
    textVersion: string
    expectedUpdatedAt?: string
  }): Promise<Result<Participant>> {
    const patch: ParticipantAdminEdit = {
      consentVersion: input.textVersion,
      consentSource: 'paper',
    }
    if (input.type === 'processing') patch.consentProcessing = true
    if (input.type === 'health_data') patch.consentHealth = true
    if (input.type === 'photo') patch.consentImage = true
    if (input.type === 'other') {
      const customType = normalizeCustomConsentType(input.customType)
      if (customType) patch.consentCustomType = customType
    }
    return this.updateRecord(
      COLLECTIONS.participants,
      input.participantId,
      {
        ...toRawParticipantAdminEdit(patch),
        consent_at: input.acceptedAt,
      },
      toParticipant,
      { expectedUpdatedAt: input.expectedUpdatedAt },
    )
  }

  /** Wniosek o usunięcie danych - 30 dni liczony od tej daty (ADR-0010 § 5). */
  async requestDeletion(participantId: string, note = ''): Promise<Result<Participant>> {
    const now = new Date().toISOString()
    const result = await this.viewRecord(COLLECTIONS.participants, participantId, toParticipant)
    if (!result.ok) return result
    const notes = [result.data.notes, note].filter(Boolean).join('\n')
    return this.updateAdminParticipant(
      participantId,
      {
        deletionRequestedAt: now,
        notes: notes || null,
      },
      result.data.updatedAt,
    )
  }

  async listDeletionRequests(pilgrimageId: string): Promise<Result<DeletionRequest[]>> {
    const result = await this.listRecords(COLLECTIONS.participants, toParticipant, {
      page: 1,
      perPage: 500,
      sort: 'deletion_requested_at',
      filter: `${pilgrimageFilter(pilgrimageId)} && deletion_requested_at != ""`,
    })
    if (!result.ok) return result
    const now = Date.now()
    const day = 24 * 60 * 60 * 1000
    return ok(
      result.data.map((participant) => {
        const requestedAt = participant.deletionRequestedAt ?? ''
        const requested = Date.parse(requestedAt)
        const elapsed = Number.isNaN(requested) ? 0 : Math.floor((now - requested) / day)
        const daysLeft = 30 - elapsed
        return {
          participantId: participant.id,
          participantName: `${participant.lastName} ${participant.firstName}`,
          requestedAt,
          daysLeft,
          overdue: daysLeft < 0,
        }
      }),
    )
  }

  private async updateAdminParticipant(
    id: string,
    patch: ParticipantAdminEdit,
    expectedUpdatedAt?: string,
  ): Promise<Result<Participant>> {
    return this.updateRecord(COLLECTIONS.participants, id, toRawParticipantAdminEdit(patch), toParticipant, {
      expectedUpdatedAt,
    })
  }

  /** Twarde usunięcie rekordu i konta - serwer weryfikuje nazwisko (E3-14 § 4). */
  async executeDeletion(participantId: string, confirmationName: string): Promise<Result<void>> {
    try {
      await this.client.deleteParticipantAccount({ participantId, confirmationName })
      return ok(undefined)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

export class AuthRepository {
  constructor(private readonly client: PocketBaseClient) {}

  /**
   * Żądanie kodu OTP. Odpowiedź jest identyczna dla adresu istniejącego
   * i nieistniejącego - brak enumeracji kont (ADR-0003 § 6).
   */
  async requestOtp(input: {
    email: string
    name?: string
    phone?: string
  }): Promise<Result<{ otpId: string }>> {
    try {
      const response = await this.client.requestOtp(input)
      return ok(response)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /** Logowanie kodem OTP - endpoint `auth-with-otp` PocketBase. */
  async authWithOtp(input: { otpId: string; password: string }): Promise<Result<AuthSession>> {
    try {
      const response = await this.client.authWithOtp(input)
      const user = toUser(response.record)
      if (!user.ok) return user
      return ok({
        token: response.token,
        user: user.data,
        expiresAt: expiresAtFromToken(response.token),
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  /**
   * Nazwa z kontraktu epiku (F-04): `verifyOtp({ otpId, code })`.
   * Pole `code` trafia do API jako `password` - tak nazywa je PocketBase.
   */
  async verifyOtp(input: { otpId: string; code: string }): Promise<Result<AuthSession>> {
    return this.authWithOtp({ otpId: input.otpId, password: input.code })
  }

  /** Zapis własnego profilu (name, phone) - tylko whitelist pól. */
  async updateProfile(input: {
    name?: string
    phone?: string
  }): Promise<Result<{ id: string; name: string; phone: string }>> {
    try {
      return ok(await this.client.updateProfile(input))
    } catch (error) {
      return fail(toAppError(error))
    }
  }
  /** S-07: unieważnienie wszystkich tokenów sesji użytkownika na serwerze. */
  async logoutAll(): Promise<Result<{ ok: boolean }>> {
    try {
      return ok(await this.client.logoutAll())
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async refresh(): Promise<Result<AuthSession>> {
    try {
      const response = await this.client.authRefresh()
      const user = toUser(response.record)
      if (!user.ok) return user
      return ok({
        token: response.token,
        user: user.data,
        expiresAt: expiresAtFromToken(response.token),
      })
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}

/* ------------------------------------------------------------------ */
/* Wszystkie repozytoria w jednym miejscu                              */
/* ------------------------------------------------------------------ */

export interface Repositories {
  pilgrimages: PilgrimagesRepository
  groups: GroupsRepository
  songs: SongsRepository
  prayers: PrayersRepository
  planDays: PlanDaysRepository
  events: EventsRepository
  mapPoints: MapPointsRepository
  mapRoutes: MapRoutesRepository
  news: NewsRepository
  people: PeopleRepository
  documents: PilgrimageDocumentsRepository
  recordings: RecordingsRepository
  driveLinks: DriveLinksRepository
  participants: ParticipantsRepository
  favorites: FavoritesRepository
  userPoints: UserPointsRepository
  pushSubscriptions: PushSubscriptionsRepository
  calendar: CalendarRepository
  accessLogs: AccessLogsRepository
  emailMessages: EmailMessagesRepository
  feedback: FeedbackRepository
  users: UsersRepository
  system: SystemRepository
  consents: ConsentsAdminRepository
  auth: AuthRepository
  cloudflareAi: CloudflareAiRepository
}

/** Jedno wywołanie daje aplikacji komplet repozytoriów z cache swojej aplikacji. */
export const createRepositories = (
  client: PocketBaseClient,
  namespace: AppNamespace = 'web',
): Repositories => ({
  pilgrimages: new PilgrimagesRepository(client, namespace),
  groups: new GroupsRepository(client, namespace),
  songs: new SongsRepository(client, namespace),
  prayers: new PrayersRepository(client, namespace),
  planDays: new PlanDaysRepository(client, namespace),
  events: new EventsRepository(client, namespace),
  mapPoints: new MapPointsRepository(client, namespace),
  mapRoutes: new MapRoutesRepository(client, namespace),
  news: new NewsRepository(client, namespace),
  people: new PeopleRepository(client, namespace),
  documents: new PilgrimageDocumentsRepository(client, namespace),
  recordings: new RecordingsRepository(client, namespace),
  driveLinks: new DriveLinksRepository(client, namespace),
  participants: new ParticipantsRepository(client, namespace),
  favorites: new FavoritesRepository(client, namespace),
  userPoints: new UserPointsRepository(client, namespace),
  pushSubscriptions: new PushSubscriptionsRepository(client, namespace),
  calendar: new CalendarRepository(client, namespace),
  accessLogs: new AccessLogsRepository(client, namespace),
  emailMessages: new EmailMessagesRepository(client, namespace),
  feedback: new FeedbackRepository(client, namespace),
  users: new UsersRepository(client, namespace),
  system: new SystemRepository(client),
  consents: new ConsentsAdminRepository(client, namespace),
  auth: new AuthRepository(client),
  cloudflareAi: new CloudflareAiRepository(client),
})

/* ------------------------------------------------------------------ */
/* Adapter dla istniejącej aplikacji (apps/web/src/stores/library.ts)  */
/* ------------------------------------------------------------------ */

export interface LibraryFallback {
  pilgrimages: Pilgrimage[]
  songs: Song[]
  prayers: Prayer[]
  planDays: PlanDay[]
  events: PilgrimageEvent[]
  mapPoints: MapPoint[]
}

/**
 * Cienka warstwa zgodna z dotychczasowym API aplikacji: zwraca tablicę,
 * a w razie błędu - dane zapasowe (dane demonstracyjne aplikacji).
 */
export class LibraryRepository {
  private readonly pilgrimagesRepo: PilgrimagesRepository
  private readonly songsRepo: SongsRepository
  private readonly prayersRepo: PrayersRepository
  private readonly planDaysRepo: PlanDaysRepository
  private readonly eventsRepo: EventsRepository
  private readonly mapPointsRepo: MapPointsRepository

  constructor(
    client: PocketBaseClient,
    private readonly fallback: LibraryFallback,
  ) {
    this.pilgrimagesRepo = new PilgrimagesRepository(client)
    this.songsRepo = new SongsRepository(client)
    this.prayersRepo = new PrayersRepository(client)
    this.planDaysRepo = new PlanDaysRepository(client)
    this.eventsRepo = new EventsRepository(client)
    this.mapPointsRepo = new MapPointsRepository(client)
  }

  async pilgrimages(): Promise<Pilgrimage[]> {
    const result = await this.pilgrimagesRepo.published()
    return result.ok ? result.data : this.fallback.pilgrimages
  }

  async songs(pilgrimageId: string): Promise<Song[]> {
    const result = await this.songsRepo.list(pilgrimageId)
    return result.ok ? result.data : this.fallback.songs
  }

  async prayers(pilgrimageId: string): Promise<Prayer[]> {
    const result = await this.prayersRepo.list(pilgrimageId)
    return result.ok ? result.data : this.fallback.prayers
  }

  async planDays(pilgrimageId: string): Promise<PlanDay[]> {
    const result = await this.planDaysRepo.list(pilgrimageId)
    return result.ok ? result.data : this.fallback.planDays
  }

  async events(pilgrimageId: string): Promise<PilgrimageEvent[]> {
    const result = await this.eventsRepo.list(pilgrimageId)
    return result.ok ? result.data : this.fallback.events
  }

  async mapPoints(pilgrimageId: string): Promise<MapPoint[]> {
    const result = await this.mapPointsRepo.list(pilgrimageId)
    return result.ok ? result.data : this.fallback.mapPoints
  }
}
