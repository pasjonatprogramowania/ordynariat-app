// Wgrywanie nagrań przez panel organizatora (ADR-0065): najpierw rekord w kolekcji,
// potem oryginał; błąd oryginału cofa rekord, żeby nie zostawić sieroty w stanie pending.

/** Maksymalny rozmiar pliku źródłowego przyjmowany przez kolekcję (200 MB). */
export const MAX_SOURCE_BYTES = 200 * 1024 * 1024

/** Wynik operacji repozytorium w kształcie zgodnym z `Result` aplikacji (definiowany lokalnie). */
export type UploadResult<T> = { ok: true; data: T } | { ok: false; error: { message: string } }

/** Operacje repozytorium potrzebne do wgrania nagrania (kolejność wywołań ma znaczenie). */
export interface UploadRecordingsRepo {
  createRecording(input: {
    category: string
    title: string
    sortOrder?: number
  }): Promise<UploadResult<{ id: string }>>
  uploadSource(recordingId: string, file: Blob): Promise<UploadResult<void>>
  removeRecording(id: string): Promise<UploadResult<void>>
}

/** Wynik wgrania pojedynczego pliku (jeden wpis na plik wejściowy). */
export interface UploadOutcome {
  fileName: string
  status: 'ok' | 'failed'
  error?: string
  recordingId?: string
}

const MESSAGES = {
  tooLarge: 'Plik jest większy niż 200 MB.',
} as const

const MAX_TITLE_LENGTH = 200

/** Tytuł z nazwy pliku: bez ostatniego rozszerzenia, przycięty i skrócony do 200 znaków. */
function titleFromFileName(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  const base = dot > 0 ? fileName.slice(0, dot) : fileName
  return base.trim().slice(0, MAX_TITLE_LENGTH)
}

/** Komunikat z nieznanego wyjątku bez rzucania dalej. */
function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/** Cofnięcie rekordu; wynik i ewentualny wyjątek są ignorowane, bo rollback nie może przerwać kolejki. */
async function rollback(repo: UploadRecordingsRepo, recordingId: string): Promise<void> {
  try {
    await repo.removeRecording(recordingId)
  } catch {
    // Rollback best-effort: oryginalny błąd jest ważniejszy dla wyniku.
  }
}

/** Buduje wpis niepowodzenia bez klucza `recordingId`, żeby kształt wyniku był dokładnie taki, jak oczekuje UI. */
function failure(fileName: string, error: string): UploadOutcome {
  return { fileName, status: 'failed', error }
}

/** Przetwarza jeden plik: walidacja rozmiaru, rekord, oryginał, rollback przy błędzie. */
async function processOne(
  repo: UploadRecordingsRepo,
  categoryId: string,
  file: File,
  sortOrder: number,
): Promise<UploadOutcome> {
  if (file.size > MAX_SOURCE_BYTES) {
    return failure(file.name, MESSAGES.tooLarge)
  }

  let createdId: string | undefined
  try {
    const created = await repo.createRecording({
      category: categoryId,
      title: titleFromFileName(file.name),
      sortOrder,
    })
    if (!created.ok) {
      return failure(file.name, created.error.message)
    }
    createdId = created.data.id

    const uploaded = await repo.uploadSource(createdId, file)
    if (!uploaded.ok) {
      await rollback(repo, createdId)
      return failure(file.name, uploaded.error.message)
    }

    return { fileName: file.name, status: 'ok', recordingId: createdId }
  } catch (error) {
    // Rekord mógł powstać, zanim wyjątek przerwał wysyłkę — sprzątamy, żeby nie zostawić sieroty.
    if (createdId !== undefined) {
      await rollback(repo, createdId)
    }
    return failure(file.name, messageOf(error))
  }
}

/**
 * Wgrywa pliki sekwencyjnie (jeden po drugim, w kolejności tablicy) i zwraca jeden wynik na plik.
 * Nigdy nie rzuca: błąd pojedynczego pliku nie przerywa reszty kolejki.
 */
export async function uploadRecordings(
  repo: UploadRecordingsRepo,
  categoryId: string,
  files: File[],
  options?: { nextSortOrder?: number },
): Promise<UploadOutcome[]> {
  const firstSortOrder = options?.nextSortOrder ?? 0
  const outcomes: UploadOutcome[] = []

  let index = 0
  for (const file of files) {
    outcomes.push(await processOne(repo, categoryId, file, firstSortOrder + index))
    index += 1
  }

  return outcomes
}
