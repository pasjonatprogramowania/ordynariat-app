import { describe, expect, it } from 'vitest'
import type { AssistantErrorCode, TranslatorWorkerResponse } from '@ordynariat/shared'
import { createAssistantRunner, type AssistantGenerator } from './assistantRunner'

const deferred = <T = void>() => {
  let resolve!: (v: T) => void
  let reject!: (e: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

const tick = () => new Promise((r) => setTimeout(r, 0))

/** Generator, który „mówi” podane fragmenty i czeka na zwolnienie albo przerwanie. */
function fakeGenerator(chunks: string[]) {
  let active = 0
  let maxActive = 0
  const gates: ReturnType<typeof deferred<void>>[] = []
  const generator: AssistantGenerator = async (_messages, options) => {
    active++
    maxActive = Math.max(maxActive, active)
    const gate = deferred()
    gates.push(gate)
    for (const c of chunks) options.onText(c)
    options.stopping.onInterrupt = () => gate.resolve()
    try {
      await gate.promise
    } finally {
      active--
    }
  }
  return { generator, gates, maxActive: () => maxActive }
}

const setup = (load: () => Promise<AssistantGenerator>) => {
  const posted: TranslatorWorkerResponse[] = []
  const runner = createAssistantRunner({
    load,
    post: (m) => void posted.push(m),
    classify: (): AssistantErrorCode => 'RUNTIME_ERROR',
  })
  const ofId = (id: string) =>
    posted.filter((m) => 'id' in m && m.id === id && m.type !== 'assistant-status').map((m) => m.type)
  const statusesOf = (id: string) =>
    posted.filter(
      (m): m is Extract<TranslatorWorkerResponse, { type: 'assistant-status' }> =>
        m.type === 'assistant-status' && m.id === id,
    )
  return { runner, posted, ofId, statusesOf }
}

const user = [{ role: 'user' as const, content: 'x' }]

describe('kolejka odpowiedzi asystenta w workerze (ADR-0064 pkt 2)', () => {
  it('Stop w trakcie ładowania modelu nie uruchamia generowania', async () => {
    const loading = deferred<AssistantGenerator>()
    const fake = fakeGenerator(['Ala'])
    const { runner, ofId } = setup(() => loading.promise)
    const run = runner.chat('a', user, 64)
    await tick() // ładowanie już trwa
    runner.stop('a')
    loading.resolve(fake.generator)
    await run
    expect(fake.gates).toHaveLength(0)
    expect(ofId('a')).toEqual(['assistant-done'])
  })

  it('kolejna rozmowa czeka na koniec poprzedniej — nigdy dwie generacje naraz', async () => {
    const fake = fakeGenerator(['x'])
    const { runner, ofId } = setup(async () => fake.generator)
    const first = runner.chat('a', user, 64)
    const second = runner.chat('b', user, 64)
    await tick()
    expect(fake.gates).toHaveLength(1)
    fake.gates[0]!.resolve()
    await first
    await tick()
    fake.gates[1]!.resolve()
    await second
    expect(fake.maxActive()).toBe(1)
    expect(ofId('a').at(-1)).toBe('assistant-done')
    expect(ofId('b').at(-1)).toBe('assistant-done')
  })

  it('Stop w trakcie generowania przerywa i kończy odpowiedź', async () => {
    const fake = fakeGenerator(['Msza ', 'o 9'])
    const { runner, posted, ofId } = setup(async () => fake.generator)
    const run = runner.chat('a', user, 64)
    await tick()
    runner.stop('a')
    await run
    expect(posted.filter((m) => m.type === 'assistant-delta').map((m) => 'text' in m && m.text)).toEqual([
      'Msza ',
      'o 9',
    ])
    expect(ofId('a').at(-1)).toBe('assistant-done')
  })

  it('każdy błąd (ładowanie albo generowanie) kończy się assistant-error z id', async () => {
    const { runner, ofId } = setup(() => Promise.reject(new Error('cache')))
    await runner.chat('a', user, 64)
    expect(ofId('a')).toEqual(['assistant-error'])

    const broken = setup(async () => async () => {
      throw new Error('onnx')
    })
    await broken.runner.chat('b', user, 64)
    expect(broken.ofId('b')).toEqual(['assistant-error'])
  })

  it('ukrywa blok <think> i znaczniki specjalne modelu', async () => {
    const fake = fakeGenerator(['<think>', 'hmm', '</think>', '\n\nOdpowiedź', '<|im_end|>'])
    const { runner, posted } = setup(async () => fake.generator)
    const run = runner.chat('a', user, 64)
    await tick()
    runner.stop('a')
    await run
    const text = posted.map((m) => (m.type === 'assistant-delta' ? m.text : '')).join('')
    expect(text).toBe('Odpowiedź')
  })

  it('wyjątek przy wysyłce wyniku nie blokuje kolejnych rozmów', async () => {
    const fake = fakeGenerator([])
    let failures = 2 // wynik i komunikat błędu — run odrzuca obietnicę
    const posted: TranslatorWorkerResponse[] = []
    const runner = createAssistantRunner({
      load: async () => async (_messages, options) => options.onText('ok'),
      post: (m) => {
        if (failures-- > 0) throw new Error('postMessage')
        posted.push(m)
      },
      classify: () => 'RUNTIME_ERROR',
    })
    await runner.chat('a', user, 64).catch(() => undefined)
    await runner.chat('b', user, 64)
    expect(posted.map((m) => m.type)).toContain('assistant-done')
    expect(fake.gates).toHaveLength(0)
  })
})

describe('wywołania narzędzi w odpowiedzi modelu (ADR-0077)', () => {
  const offer = (...names: string[]) =>
    names.map((name) => ({
      type: 'function' as const,
      function: { name, description: name, parameters: { type: 'object', properties: {} } },
    }))

  it('po Stop tekst zostaje, znacznik i JSON nie, a wywołanie narzędzia nie wychodzi', async () => {
    const fake = fakeGenerator([
      'Sprawdzę. ',
      '<tool_c',
      'all>\n{"name": "find_nearby_points", "arguments": {"category": "toaleta"}}\n</tool_call>',
    ])
    const { runner, posted, statusesOf } = setup(async () => fake.generator)
    const run = runner.chat('a', user, 64, offer('find_nearby_points'))
    await tick()
    runner.stop('a')
    await run
    expect(posted.filter((m) => m.type !== 'assistant-status')).toEqual([
      { type: 'assistant-delta', id: 'a', text: 'Sprawdzę. ' },
      { type: 'assistant-done', id: 'a' },
    ])
    expect(statusesOf('a').map((m) => m.phase)).toEqual(['loading', 'thinking', 'responding'])
  })

  it('wywołanie zaoferowanego narzędzia wychodzi po naturalnym końcu generacji', async () => {
    const generator: AssistantGenerator = async (_messages, options) => {
      options.onText('Sprawdzę. ')
      options.onText(
        '<tool_call>\n{"name": "find_nearby_points", "arguments": {"category": "toaleta"}}\n</tool_call>',
      )
    }
    const { runner, posted, statusesOf } = setup(async () => generator)
    await runner.chat('a', user, 64, offer('find_nearby_points'))
    expect(posted.filter((m) => m.type !== 'assistant-status')).toEqual([
      { type: 'assistant-delta', id: 'a', text: 'Sprawdzę. ' },
      {
        type: 'assistant-tool-call',
        id: 'a',
        toolCallId: 'a-0',
        name: 'find_nearby_points',
        args: { category: 'toaleta' },
      },
      { type: 'assistant-done', id: 'a' },
    ])
    expect(statusesOf('a')).toEqual([
      { type: 'assistant-status', id: 'a', phase: 'loading' },
      { type: 'assistant-status', id: 'a', phase: 'thinking' },
      { type: 'assistant-status', id: 'a', phase: 'responding' },
      { type: 'assistant-status', id: 'a', phase: 'tool-call', toolName: 'find_nearby_points' },
    ])
  })

  it('pusta odpowiedź modelu bez przerwania kończy się assistant-error z komunikatem', async () => {
    const generator: AssistantGenerator = async (_messages, options) => {
      options.onText('<think>nic nie wyszło</think>')
    }
    const { runner, posted, ofId } = setup(async () => generator)
    await runner.chat('a', user, 64)
    expect(ofId('a')).toEqual(['assistant-error'])
    expect(posted.at(-1)).toMatchObject({
      type: 'assistant-error',
      code: 'RUNTIME_ERROR',
      message: expect.stringContaining('Model nie wygenerował odpowiedzi'),
    })
  })

  it('wywołanie spoza listy zaoferowanych narzędzi kończy się błędem, a nie wisi w pending', async () => {
    const generator: AssistantGenerator = async (_messages, options) => {
      options.onText('<tool_call>{"name": "web_search", "arguments": {"query": "msza"}}</tool_call>')
    }
    const { runner, posted, ofId } = setup(async () => generator)
    await runner.chat('a', user, 64, offer('today_plan'))
    expect(ofId('a')).toEqual(['assistant-error'])
    expect(posted.at(-1)).toMatchObject({ type: 'assistant-error', code: 'RUNTIME_ERROR' })
  })

  it('bez listy narzędzi każde wywołanie kończy się błędem', async () => {
    const generator: AssistantGenerator = async (_messages, options) => {
      options.onText('<tool_call>{"name": "today_plan", "arguments": {}}</tool_call>')
    }
    const { runner, posted, ofId } = setup(async () => generator)
    await runner.chat('a', user, 64)
    expect(ofId('a')).toEqual(['assistant-error'])
    expect(posted.at(-1)).toMatchObject({ type: 'assistant-error', code: 'RUNTIME_ERROR' })
  })

  it('niedomknięte wywołanie kończy się błędem, nie pustą odpowiedzią', async () => {
    const fake = fakeGenerator(['<tool_call>{"name": "today_plan"'])
    const { runner, posted, ofId } = setup(async () => fake.generator)
    const run = runner.chat('a', user, 64)
    await tick()
    runner.stop('a')
    await run
    expect(ofId('a')).toEqual(['assistant-error'])
    expect(posted.at(-1)).toMatchObject({ type: 'assistant-error', code: 'RUNTIME_ERROR' })
  })

  it('lista narzędzi z żądania trafia do generatora', async () => {
    const tools = [
      {
        type: 'function' as const,
        function: {
          name: 'today_plan',
          description: 'Plan dnia.',
          parameters: { type: 'object', properties: {} },
        },
      },
    ]
    let received: unknown = 'brak'
    const runner = createAssistantRunner({
      load: async () => async (_messages, options) => {
        received = options.tools
      },
      post: () => {},
      classify: () => 'RUNTIME_ERROR',
    })
    await runner.chat('a', user, 64, tools)
    expect(received).toEqual(tools)
  })
})
