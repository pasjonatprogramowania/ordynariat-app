import { mount } from '@vue/test-utils'
import type { ToolCallPart, UIMessage } from 'vue-llm'
import { describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import AssistantMessages from './AssistantMessages.vue'

vi.mock('vue-router', () => ({ useRouter: () => ({ push: vi.fn() }) }))

const toolPart = (toolName: string, toolCallId: string): ToolCallPart => ({
  type: 'tool-call',
  toolCallId,
  toolName,
  args: {},
  state: 'result',
  result: { error: 'test' },
})

const reply = (parts: UIMessage['parts']): UIMessage => ({ id: 'm1', role: 'assistant', parts })

describe('AssistantMessages (ADR-0077)', () => {
  it('w trybie lokalnym narzędzia na urządzeniu idą do karty urządzenia, a wyszukiwanie do swojej karty', () => {
    const wrapper = mount(AssistantMessages, {
      props: { messages: [reply([toolPart('today_plan', 'a'), toolPart('web_search', 'b')])], local: true },
      global: { plugins: [i18n] },
    })
    expect(wrapper.find('[data-testid="assistant-tool-device"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="assistant-tool-web-search"]').exists()).toBe(true)
  })

  it('poza trybem lokalnym karta urządzenia się nie pokazuje (#447)', () => {
    const wrapper = mount(AssistantMessages, {
      props: { messages: [reply([toolPart('today_plan', 'a')])], local: false },
      global: { plugins: [i18n] },
    })
    expect(wrapper.find('[data-testid="assistant-tool-device"]').exists()).toBe(false)
    expect(wrapper.findComponent({ name: 'AssistantToolCall' }).exists()).toBe(true)
  })
})
