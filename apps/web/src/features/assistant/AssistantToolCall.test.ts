import { mount } from '@vue/test-utils'
import type { ToolCallPart } from 'vue-llm'
import { describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import AssistantToolCall from './AssistantToolCall.vue'

const part = (patch: Partial<ToolCallPart> = {}): ToolCallPart => ({
  type: 'tool-call',
  toolCallId: 't1',
  toolName: 'web_search',
  args: { query: 'msza w polu' },
  state: 'running',
  ...patch,
})

const mountPart = (patch: Partial<ToolCallPart>) =>
  mount(AssistantToolCall, { props: { part: part(patch) }, global: { plugins: [i18n] } })

describe('AssistantToolCall (web_search)', () => {
  it('w trakcie szukania pokazuje zapytanie', () => {
    expect(mountPart({}).text()).toContain('msza w polu')
  })

  it('po wyniku pokazuje źródła jako bezpieczne linki', () => {
    const wrapper = mountPart({
      state: 'result',
      result: {
        results: [
          { title: 'Ordynariat', url: 'https://ordynariat.wp.mil.pl/', snippet: 'Strona' },
          { title: 'Plan', url: 'https://example.org/plan', snippet: '' },
        ],
      },
    })
    const links = wrapper.findAll('a')
    expect(links).toHaveLength(2)
    expect(links[0]?.attributes('href')).toBe('https://ordynariat.wp.mil.pl/')
    expect(links[0]?.attributes('rel')).toBe('noopener noreferrer')
    expect(links[0]?.text()).toContain('ordynariat.wp.mil.pl')
    expect(wrapper.text()).toContain('Źródła')
  })

  it('błąd narzędzia i pusty wynik mają komunikat zamiast pustej listy', () => {
    expect(mountPart({ state: 'error' }).text()).toContain('nie powiodło się')
    expect(mountPart({ state: 'result', result: { results: [] } }).text()).toContain('Brak wyników')
  })
})
