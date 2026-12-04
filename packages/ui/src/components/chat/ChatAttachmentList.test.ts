/**
 * Załączniki E2E w wiadomości (ADR-0062): odszyfrowane pokazują nazwę z koperty, duże czekają na
 * „Odszyfruj", szyfrogram bez klucza daje jawny komunikat zamiast nazwy `.bin`.
 */
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { decryptAttachment, encryptAttachment } from '@ordynariat/api-client'
import type { ChatMessage, EncryptedFileMeta } from '@ordynariat/shared'
import { AUTO_DECRYPT_MAX_BYTES, createChatFileDecryptor } from '../../composables/useChatFileDecryptor.js'
import ChatAttachmentList from './ChatAttachmentList.vue'

const settle = async () => {
  for (let i = 0; i < 20; i++) {
    await flushPromises()
    await new Promise((r) => setTimeout(r, 0))
  }
}

const message = (attachments: string[], encryptedFiles?: EncryptedFileMeta[]): ChatMessage => ({
  id: 'm1',
  room: 'r1',
  author: 'a',
  authorName: 'A',
  body: '',
  type: 'file',
  attachments,
  encryptedFiles,
  linkUrls: [],
  dmParticipants: [],
  mentions: [],
  pilgrimage: 'p',
})

beforeEach(() => {
  let n = 0
  vi.spyOn(URL, 'createObjectURL').mockImplementation(() => `blob:test/${++n}`)
  vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined)
})
afterEach(() => vi.restoreAllMocks())

const encrypted = async (content: string, type: string, name: string) => {
  const { meta, blobs } = await encryptAttachment(new Blob([content], { type }), { index: 0, name })
  const stored = 'file0_abcdefghij.bin'
  const fetchImpl = vi.fn(async () => new Response(blobs[0]!.blob))
  const fileDecryptor = createChatFileDecryptor({
    fileUrl: (_m, filename) => `https://api.example.org/files/m1/${filename}`,
    decrypt: decryptAttachment,
    fetchImpl,
  })
  return { meta, stored, fetchImpl, fileDecryptor }
}

describe('ChatAttachmentList — załączniki E2E', () => {
  it('mały plik odszyfrowuje się sam i pokazuje nazwę z koperty, nie nazwę .bin', async () => {
    const { meta, stored, fileDecryptor } = await encrypted('%PDF-plan', 'application/pdf', 'Plan dnia.pdf')
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message([stored], [meta]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(wrapper.text()).toContain('Plan dnia')
    expect(wrapper.text()).not.toContain('.bin')
    expect(wrapper.find('[data-testid="chat-att-pending"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('duży plik czeka na „Odszyfruj" i nie pobiera się sam', async () => {
    const { meta, stored, fetchImpl, fileDecryptor } = await encrypted('V', 'video/mp4', 'film.mp4')
    const big = { ...meta, size: AUTO_DECRYPT_MAX_BYTES + 1 }
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message([stored], [big]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(fetchImpl).not.toHaveBeenCalled()
    const pending = wrapper.find('[data-testid="chat-att-pending"]')
    expect(pending.text()).toContain('film.mp4')
    expect(pending.text()).toContain('MB')

    await wrapper.find('[data-testid="chat-att-decrypt"]').trigger('click')
    await settle()
    expect(fetchImpl).toHaveBeenCalledTimes(1)
    expect(wrapper.find('[data-testid="chat-att-pending"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('szyfrogram bez klucza (koperta nieodszyfrowana) → komunikat o braku klucza', () => {
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message(['file0_abcdefghij.bin']) },
      global: { plugins: [Quasar] },
    })
    expect(wrapper.find('[data-testid="chat-att-locked"]').exists()).toBe(true)
    expect(wrapper.text()).not.toContain('.bin')
    wrapper.unmount()
  })

  it('jawny załącznik sprzed ADR-0062 działa jak dotąd', () => {
    const wrapper = mount(ChatAttachmentList, {
      props: {
        message: message(['plan_abcdefghij.pdf']),
        fileUrlResolver: (_m: ChatMessage, f: string) => `https://api.example.org/files/m1/${f}`,
      },
      global: { plugins: [Quasar] },
    })
    expect(wrapper.find('[data-testid="chat-att-locked"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('plan')
    wrapper.unmount()
  })
})
