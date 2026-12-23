/**
 * Własności kolejki zapisów offline sprawdzane losowymi ciągami zdarzeń (ADR-0126).
 *
 * 1. Nic nie ginie: przyjęty wpis dociera na serwer albo zostaje z widocznym błędem. Znika wcześniej
 *    tylko wtedy, gdy osoba go odrzuci albo minie 7 dni.
 * 2. Brak podwójnego skutku: ponowienia niosą ten sam klucz, także po zgubionej odpowiedzi i przeładowaniu,
 *    a równoległe `flush()` nie wysyłają tego samego wpisu naraz.
 * 3. Usunięty wpis (wysłany albo odrzucony) nie wraca i nie wychodzi ponownie (#762).
 * 4. Prośba o wysłanie obejmuje wpis przyjęty przed nią, także w trakcie trwającego przebiegu.
 * 5. `flush(konto)` nie podaje do wysłania wpisów innych kont (#768).
 * 6. Kolejność: od najstarszego; w ankiecie jednej osoby najpierw cofnięcia, a czekający głos
 *    wstrzymuje następne (#762).
 *
 * Przy błędzie fast-check wypisuje ziarno i najkrótszy ciąg. Szersze szukanie: FC_SEED i FC_RUNS.
 */
import * as fc from 'fast-check'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ok, type Result } from '@ordynariat/shared'
import type { QueuedWrite } from '../types.js'
import { createWriteQueue } from '../writeQueue.js'
import {
  ACCOUNTS,
  createIds,
  Disk,
  failure,
  numberOf,
  QueueWorld,
  VirtualClock,
  type Step,
} from './queueWorld.js'

const settings = (numRuns: number) => ({
  seed: Number(process.env.FC_SEED ?? 20261223),
  numRuns: Number(process.env.FC_RUNS ?? numRuns),
})

const salt = fc.nat()

const step: fc.Arbitrary<Step> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.record({
      do: fc.constant('enqueue'),
      kind: fc.constantFrom('chat.message.send', 'registration.submit', 'chat.poll.vote'),
      poll: fc.constantFrom('p1', 'p2'),
      undo: fc.boolean(),
      givenKey: fc.boolean(),
      flush: fc.boolean(),
    }),
  },
  { weight: 6, arbitrary: fc.record({ do: fc.constant('wait'), ms: fc.integer({ min: 0, max: 12 }) }) },
  {
    weight: 2,
    arbitrary: fc.record({
      do: fc.constant('wait'),
      ms: fc.constantFrom(2_100, 30_000, 600_000, 259_200_000),
    }),
  },
  { weight: 2, arbitrary: fc.record({ do: fc.constant('network'), online: fc.boolean() }) },
  {
    weight: 3,
    arbitrary: fc.record({
      do: fc.constant('server'),
      mode: fc.constantFrom('ok', 'busy', 'reject', 'lost'),
    }),
  },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('login'), account: fc.constantFrom(...ACCOUNTS) }) },
  { weight: 4, arbitrary: fc.record({ do: fc.constantFrom('flushOwn', 'sendNow') }) },
  { weight: 1, arbitrary: fc.record({ do: fc.constant('reload') }) },
  { weight: 3, arbitrary: fc.record({ do: fc.constantFrom('discard', 'retry'), pick: fc.nat(9) }) },
)

const useIds = (seed: number): void => {
  vi.spyOn(globalThis.crypto, 'randomUUID').mockImplementation(createIds(seed))
}

const useTimers = (
  clock: Pick<VirtualClock, 'cancel'>,
  start: (run: () => void, ms?: number) => number,
): void => {
  vi.stubGlobal('setTimeout', start)
  vi.stubGlobal('clearTimeout', clock.cancel)
}

// Szersze szukanie trwa dłużej niż domyślny limit czasu testu.
const options = process.env.FC_RUNS ? { timeout: 600_000 } : {}

describe('własności kolejki zapisów', options, () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('nic nie ginie, nie dubluje się i nie wraca przy dowolnym ciągu zdarzeń', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(step, { minLength: 1, maxLength: 40, size: 'max' }),
        fc.constantFrom(1, 0),
        salt,
        async (steps, diskDelayMs, seed) => {
          useIds(seed)
          const world = new QueueWorld(diskDelayMs)
          useTimers(world.clock, world.setTimeout)
          vi.stubGlobal('navigator', {
            get onLine() {
              return world.online
            },
          })
          for (const next of steps) await world.run(next)
          expect(await world.finish()).toEqual([])
        },
      ),
      settings(300),
    )
  })

  it('flush(konto) nie podaje do wysłania wpisów kont, które o to nie prosiły', async () => {
    const owner = fc.constantFrom('anna', 'jan', 'ewa')
    await fc.assert(
      fc.asyncProperty(
        fc.array(owner, { minLength: 1, maxLength: 6 }),
        fc.array(fc.record({ owner, waitMs: fc.nat(8) }), { minLength: 1, maxLength: 5 }),
        salt,
        async (entries, requests, seed) => {
          useIds(seed)
          const clock = new VirtualClock()
          useTimers(clock, clock.schedule)
          const handed = new Set<string | undefined>()
          const sender = async (write: QueuedWrite): Promise<Result<unknown>> => {
            handed.add(write.ownerId)
            await new Promise<void>((resolve) => clock.schedule(resolve, 5))
            return ok(null)
          }
          const queue = createWriteQueue(sender, new Disk(clock, 1).connect(), () => clock.now)
          for (const ownerId of entries) {
            void queue.enqueue({ kind: 'chat.message.send', payload: {}, ownerId })
          }
          await clock.advance(100)
          for (const request of requests) {
            void queue.flush(request.owner)
            await clock.advance(request.waitMs)
          }
          await clock.advance(1_000)
          const asked = new Set(requests.map((request) => request.owner))
          expect([...handed].sort()).toEqual([...new Set(entries)].filter((name) => asked.has(name)).sort())
        },
      ),
      settings(300),
    )
  })

  it('wysyła od najstarszego, a w ankiecie najpierw cofnięcia i nic przed czekającym głosem', async () => {
    const entry = fc.record({
      owner: fc.constantFrom('anna', 'jan'),
      poll: fc.constantFrom(null, 'p1', 'p2'),
      undo: fc.boolean(),
      gapMs: fc.constantFrom(0, 0, 1, 50),
      result: fc.constantFrom('ok', 'offline', 'busy', 'reject'),
    })
    await fc.assert(
      fc.asyncProperty(fc.array(entry, { minLength: 2, maxLength: 8 }), salt, async (entries, seed) => {
        useIds(seed)
        const clock = new VirtualClock()
        useTimers(clock, clock.schedule)
        const sent: number[] = []
        const sender = async (write: QueuedWrite): Promise<Result<unknown>> => {
          const n = numberOf(write)
          sent.push(n)
          const result = entries[n]?.result ?? 'ok'
          return result === 'ok' ? ok(null) : failure(result)
        }
        // Zegar kolejki stoi podczas zapisu, więc `gapMs: 0` daje dwa wpisy z tej samej milisekundy.
        let nowMs = clock.now
        const queue = createWriteQueue(sender, new Disk(clock, 1).connect(), () => nowMs)
        for (const [n, { owner, poll, undo, gapMs }] of entries.entries()) {
          nowMs += gapMs
          void queue.enqueue({
            kind: poll ? 'chat.poll.vote' : 'chat.message.send',
            payload: { n, poll, undo },
            ownerId: owner,
          })
          await clock.advance(5)
        }
        void queue.flush()
        await clock.advance(1_000)

        const numbered = entries.map((value, n) => ({ ...value, n }))
        const messages = numbered.filter(({ poll }) => !poll).map(({ n }) => n)
        expect(sent.filter((n) => messages.includes(n))).toEqual(messages)

        for (const key of new Set(
          numbered.filter(({ poll }) => poll).map(({ owner, poll }) => `${owner}:${poll}`),
        )) {
          const votes = numbered.filter(({ owner, poll }) => `${owner}:${poll}` === key)
          const inOrder = [...votes.filter(({ undo }) => undo), ...votes.filter(({ undo }) => !undo)]
          const waiting = inOrder.findIndex(({ result }) => result === 'offline' || result === 'busy')
          const expected = (waiting < 0 ? inOrder : inOrder.slice(0, waiting + 1)).map(({ n }) => n)
          expect(sent.filter((n) => votes.some((vote) => vote.n === n))).toEqual(expected)
        }
      }),
      settings(300),
    )
  })
})
