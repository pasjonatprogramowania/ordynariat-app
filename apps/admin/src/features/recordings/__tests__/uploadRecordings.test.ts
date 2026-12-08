// Wgrywanie nagrań przez panel organizatora (ADR-0069): rekord, potem oryginał; przy błędzie bez sierot.
import { describe, expect, it, vi } from 'vitest'
import { MAX_SOURCE_BYTES, uploadRecordings, type UploadRecordingsRepo } from '../uploadRecordings'

const ok = <T>(data: T) => ({ ok: true as const, data })
const fail = (message: string) => ({ ok: false as const, error: { message } })

const recording = (id: string, title: string) => ({
  id,
  category: 'c1',
  title,
  status: 'pending' as const,
})

function fakeRepo(overrides: Partial<UploadRecordingsRepo> = {}): UploadRecordingsRepo {
  let counter = 0
  return {
    createRecording: vi.fn(async (input: { title: string }) => {
      counter += 1
      return ok(recording(`n${counter}`, input.title))
    }),
    uploadSource: vi.fn(async () => ok(undefined)),
    removeRecording: vi.fn(async () => ok(undefined)),
    ...overrides,
  }
}

const file = (name: string, bytes = 10) => new File([new Uint8Array(bytes)], name, { type: 'audio/mpeg' })

describe('uploadRecordings', () => {
  it('tytuł to nazwa pliku bez rozszerzenia, a kolejność rośnie od nextSortOrder', async () => {
    const repo = fakeRepo()

    const outcomes = await uploadRecordings(repo, 'c1', [file('stacja-1.mp3'), file('stacja-2.wav')], {
      nextSortOrder: 5,
    })

    expect(outcomes.map((o) => o.status)).toEqual(['ok', 'ok'])
    expect(repo.createRecording).toHaveBeenNthCalledWith(1, {
      category: 'c1',
      title: 'stacja-1',
      sortOrder: 5,
    })
    expect(repo.createRecording).toHaveBeenNthCalledWith(2, {
      category: 'c1',
      title: 'stacja-2',
      sortOrder: 6,
    })
  })

  it('oryginał idzie po utworzeniu rekordu, w tej samej kolejności plików', async () => {
    const repo = fakeRepo()
    const first = file('a.mp3')

    await uploadRecordings(repo, 'c1', [first])

    expect(repo.uploadSource).toHaveBeenCalledWith('n1', first)
  })

  it('błąd oryginału cofa rekord, żeby nie zostawić sieroty w stanie pending', async () => {
    const repo = fakeRepo({ uploadSource: vi.fn(async () => fail('plik odrzucony')) })

    const outcomes = await uploadRecordings(repo, 'c1', [file('zly.mp3')])

    expect(outcomes).toEqual([{ fileName: 'zly.mp3', status: 'failed', error: 'plik odrzucony' }])
    expect(repo.removeRecording).toHaveBeenCalledWith('n1')
  })

  it('błąd tworzenia rekordu kończy się wynikiem failed bez wywołania uploadSource', async () => {
    const repo = fakeRepo({ createRecording: vi.fn(async () => fail('brak uprawnień')) })

    const outcomes = await uploadRecordings(repo, 'c1', [file('a.mp3')])

    expect(outcomes).toEqual([{ fileName: 'a.mp3', status: 'failed', error: 'brak uprawnień' }])
    expect(repo.uploadSource).not.toHaveBeenCalled()
    expect(repo.removeRecording).not.toHaveBeenCalled()
  })

  it('plik większy niż limit odrzuca lokalnie, bez żadnego żądania', async () => {
    const repo = fakeRepo()
    const huge = file('duzy.mp3')
    Object.defineProperty(huge, 'size', { value: MAX_SOURCE_BYTES + 1 })

    const outcomes = await uploadRecordings(repo, 'c1', [huge])

    expect(outcomes[0]?.status).toBe('failed')
    expect(outcomes[0]?.error).toContain('200 MB')
    expect(repo.createRecording).not.toHaveBeenCalled()
  })

  it('jeden błąd nie przerywa reszty kolejki', async () => {
    let calls = 0
    const repo = fakeRepo({
      createRecording: vi.fn(async (input: { title: string }) => {
        calls += 1
        return calls === 1 ? fail('timeout') : ok(recording(`n${calls}`, input.title))
      }),
    })

    const outcomes = await uploadRecordings(repo, 'c1', [file('a.mp3'), file('b.mp3')])

    expect(outcomes.map((o) => o.status)).toEqual(['failed', 'ok'])
    expect(repo.uploadSource).toHaveBeenCalledTimes(1)
  })

  it('tytuł przycina do 200 znaków, bo tyle przyjmuje kolekcja', async () => {
    const repo = fakeRepo()
    const long = `${'x'.repeat(250)}.mp3`

    await uploadRecordings(repo, 'c1', [file(long)])

    const input = (repo.createRecording as ReturnType<typeof vi.fn>).mock.calls[0]?.[0] as { title: string }
    expect(input.title).toHaveLength(200)
  })

  it('nigdy nie rzuca wyjątku, nawet gdy repozytorium rzuca', async () => {
    const repo = fakeRepo({
      createRecording: vi.fn(async () => {
        throw new Error('sieć')
      }),
    })

    await expect(uploadRecordings(repo, 'c1', [file('a.mp3')])).resolves.toEqual([
      { fileName: 'a.mp3', status: 'failed', error: 'sieć' },
    ])
  })
})
