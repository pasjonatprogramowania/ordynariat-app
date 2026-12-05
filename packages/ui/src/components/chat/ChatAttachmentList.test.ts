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

const encrypted = async (content: string, type: string, name: string, thumb?: Blob) => {
  const { meta, blobs } = await encryptAttachment(new Blob([content], { type }), { index: 0, name, thumb })
  const stored = blobs.map((b) => `${b.name.replace('.bin', '')}_abcdefghij.bin`)
  const byName = new Map(stored.map((n, i) => [n, blobs[i]!.blob]))
  const fetchImpl = vi.fn(async (url: string) => new Response(byName.get(url.split('/').at(-1)!)!))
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
      props: { message: message(stored, [meta]), fileDecryptor },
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
      props: { message: message(stored, [big]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(fetchImpl).not.toHaveBeenCalled()
    const pending = wrapper.find('[data-testid="chat-att-pending"]')
    expect(pending.text()).toContain('film.mp4')
    expect(pending.text()).toContain('MB')

    await wrapper.find('[data-testid="chat-att-decrypt"]').trigger('click')
    await settle()
    // Pobranie rusza dopiero po kliknięciu (rozmiar zmyślony w teście, więc kończy się błędem rozmiaru).
    expect(fetchImpl).toHaveBeenCalledTimes(1)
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

  it('typ z koperty spoza listy bezpiecznych: „plan.pdf” z text/html to zwykły plik, nie podgląd PDF', async () => {
    const { meta, stored, fileDecryptor } = await encrypted('<script>x</script>', 'text/html', 'plan.pdf')
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message(stored, [meta]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(wrapper.find('[data-testid="chat-att-pdf"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-att-file"]').text()).toContain('plan.pdf')
    wrapper.unmount()
  })

  it('Cordova: „Pobierz” zapisuje odszyfrowany plik arkuszem udostępniania (blob: w WebView nic nie robi)', async () => {
    const share = vi.fn(async (_data: { files: File[] }) => undefined)
    Object.assign(navigator, { share, canShare: () => true })
    Reflect.set(window, 'cordova', {})
    try {
      const { meta, stored, fileDecryptor } = await encrypted('notatka', 'text/plain', 'Notatka.txt')
      const wrapper = mount(ChatAttachmentList, {
        props: { message: message(stored, [meta]), fileDecryptor },
        global: { plugins: [Quasar] },
      })
      await settle()
      await wrapper.find('[data-testid="chat-file-download-btn"]').trigger('click')
      await settle()
      expect(share).toHaveBeenCalledTimes(1)
      const file = share.mock.calls[0]![0].files[0]!
      expect(file.name).toBe('Notatka.txt')
      expect(await file.text()).toBe('notatka')
      wrapper.unmount()
    } finally {
      Reflect.deleteProperty(window, 'cordova')
      Reflect.deleteProperty(navigator, 'share')
      Reflect.deleteProperty(navigator, 'canShare')
    }
  })

  it('zdjęcie w wiadomości: kafelek z miniatury, otwarcie pobiera pełny plik', async () => {
    const thumb = new Blob(['TH'], { type: 'image/webp' })
    const { meta, stored, fetchImpl, fileDecryptor } = await encrypted('IMG', 'image/png', 'foto.png', thumb)
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message(stored, [meta]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))).toEqual(['thumb0_abcdefghij.bin'])
    await wrapper.find('[data-testid="chat-att-image"]').trigger('click')
    await settle()
    expect(fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))).toContain('file0_abcdefghij.bin')
    wrapper.unmount()
  })

  it('zakładka Media (items): otwarcie zdjęcia E2E pobiera pełny plik, nie zostaje przy miniaturze', async () => {
    const thumb = new Blob(['TH'], { type: 'image/webp' })
    const { meta, stored, fetchImpl, fileDecryptor } = await encrypted('IMG', 'image/png', 'foto.png', thumb)
    const msg = message(stored, [meta])
    fileDecryptor.thumbUrl(msg, meta)
    await settle()
    const wrapper = mount(ChatAttachmentList, {
      props: {
        layout: 'grid',
        fileDecryptor,
        items: [
          { message: msg, file: meta.name, url: fileDecryptor.thumbUrl(msg, meta), kind: 'image', meta },
        ],
      },
      global: { plugins: [Quasar] },
    })
    await wrapper.find('[data-testid="chat-media-tile-image"]').trigger('click')
    await settle()
    expect(fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))).toContain('file0_abcdefghij.bin')
    wrapper.unmount()
  })

  it('HEIC z miniaturą: karta pliku nie pobiera miniatury jako oryginału', async () => {
    const thumb = new Blob(['TH'], { type: 'image/webp' })
    const { meta, stored, fetchImpl, fileDecryptor } = await encrypted(
      'HEIC',
      'image/heic',
      'IMG_1234.HEIC',
      thumb,
    )
    const wrapper = mount(ChatAttachmentList, {
      props: { message: message(stored, [meta]), fileDecryptor },
      global: { plugins: [Quasar] },
    })
    await settle()
    expect(fetchImpl.mock.calls.map((c) => String(c[0]).split('/').at(-1))).toEqual(['file0_abcdefghij.bin'])
    expect(wrapper.find('[data-testid="chat-att-file"]').text()).toContain('IMG_1234.HEIC')
    wrapper.unmount()
  })
})
