import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { createI18n } from 'vue-i18n'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import ChatListPanel from './ChatListPanel.vue'
import ChatRoomPanel from './ChatRoomPanel.vue'
import ChatPinBanner from './ChatPinBanner.vue'
import ChatNewDirectDialog from './ChatNewDirectDialog.vue'
import type { ChatDirectoryEntry, ChatMessage, ChatPin, ChatRoom } from '@ordynariat/shared'

const i18n = createI18n({ legacy: false, locale: 'pl', messages: { pl: {} } })

const sampleRooms: ChatRoom[] = [
  {
    id: 'r-pg',
    pilgrimage: 'pg1',
    roomType: 'pilgrimage',
    dmParticipants: [],
    name: 'Pielgrzymka 2026',
    lastMessageAt: '2026-08-15T09:00:00Z',
  },
  {
    id: 'r-g1',
    pilgrimage: 'pg1',
    group: 'g1',
    roomType: 'group',
    dmParticipants: [],
    name: 'Grupa Biała',
    lastMessageAt: '2026-08-15T10:00:00Z',
  },
  {
    id: 'r-dm',
    pilgrimage: 'pg1',
    roomType: 'direct',
    dmParticipants: ['u-me', 'u-anna'],
    dmLabels: { 'u-me': 'Jan K.', 'u-anna': 'Anna N.' },
    name: 'Jan K. / Anna N.',
    lastMessageAt: '2026-08-15T11:00:00Z',
  },
]

const sampleMessages: ChatMessage[] = [
  {
    id: 'm1',
    room: 'r-g1',
    author: 'u-anna',
    authorName: 'Anna N.',
    body: '@all Zbiórka pod namiotem https://ordynariat.pl',
    type: 'text',
    attachments: [],
    linkUrls: ['https://ordynariat.pl'],
    pilgrimage: 'pg1',
    group: 'g1',
    dmParticipants: [],
    mentions: ['all'],
    created: '2026-08-15T10:00:00Z',
  },
]

const samplePins: ChatPin[] = [
  {
    id: 'pin1',
    room: 'r-g1',
    message: 'm1',
    pilgrimage: 'pg1',
    group: 'g1',
    dmParticipants: [],
    kind: 'announcement',
    title: 'Komunikat poranny',
    body: 'Wyjście punktualnie o 6:30 z placu apelowego oraz dodatkowe ogłoszenie dla wszystkich grup.',
    author: 'u-me',
    authorName: 'Jan K.',
    expiresAt: '2099-01-01T00:00:00Z',
  },
]

const directory: ChatDirectoryEntry[] = [
  {
    userId: 'u-me',
    displayName: 'Jan K.',
    roleLabel: 'Uczestnik',
    groupId: 'g1',
    groupName: 'Grupa Biała',
    isStaff: false,
  },
  {
    userId: 'u-anna',
    displayName: 'Anna N.',
    roleLabel: 'Przewodnik',
    groupId: 'g1',
    groupName: 'Grupa Biała',
    isStaff: true,
    contactPhone: '+48500600700',
  },
]

describe('ChatListPanel', () => {
  it('filtruje grupy, prywatne i wzmianki oraz pokazuje licznik wzmianek', async () => {
    const wrapper = mount(ChatListPanel, {
      props: {
        rooms: sampleRooms,
        currentUserId: 'u-me',
        unreadCounts: { 'r-g1': 2 },
        mentionRoomIds: { 'r-g1': 1 },
        mutedRoomIds: { 'r-dm': true },
        realtimeConnected: true,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(3)
    expect(wrapper.text()).toContain('Anna N.')

    await wrapper.get('[data-testid="chat-filter-menu"]').trigger('click')
    await wrapper.get('[data-testid="chat-filter-direct"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('Anna N.')

    await wrapper.get('[data-testid="chat-filter-menu"]').trigger('click')
    await wrapper.get('[data-testid="chat-filter-mentions"]').trigger('click')
    expect(wrapper.findAll('[data-testid^="chat-room-"]')).toHaveLength(1)
    expect(wrapper.text()).toContain('Grupa Biała')

    await wrapper.get('[data-testid="chat-search-input"]').setValue('Anna')
    await wrapper.get('[data-testid="chat-new-direct-btn"]').trigger('click')
    expect(wrapper.emitted('openNewDirect')).toHaveLength(1)
  })

  it('błąd wczytywania pokoi pokazuje komunikat i retry zamiast pustki', async () => {
    const wrapper = mount(ChatListPanel, {
      props: {
        rooms: [],
        currentUserId: 'u-me',
        error: 'Nie udało się wczytać czatu.',
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    expect(wrapper.get('[data-testid="chat-list-error"]').text()).toContain('Nie udało się wczytać czatu.')
    await wrapper.get('[data-testid="chat-list-error"] .q-btn').trigger('click')
    expect(wrapper.emitted('retry')).toHaveLength(1)
  })
})

describe('ChatPinBanner', () => {
  it('renderuje aktywne przypięcie z rozwijaniem Czytaj więcej i przyciskiem odpięcia', async () => {
    const wrapper = mount(ChatPinBanner, {
      props: {
        pins: samplePins,
        canUnpin: () => true,
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()
    expect(wrapper.text()).toContain('Komunikat poranny')
    expect(wrapper.text()).toContain('Czytaj więcej')
    await wrapper.get('[data-testid="chat-pin-expand"]').trigger('click')
    expect(wrapper.text()).toContain('Zwiń')
    await wrapper.get('[data-testid="chat-pin-unpin"]').trigger('click')
    expect(wrapper.emitted('unpin')).toEqual([['pin1']])
  })

  it('pozwala trwale zamknąć ogłoszenie (dismiss) bez uprawnień odpięcia', async () => {
    const wrapper = mount(ChatPinBanner, {
      props: { pins: samplePins, canUnpin: () => false },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()
    await wrapper.get('[data-testid="chat-pin-dismiss"]').trigger('click')
    expect(wrapper.emitted('dismiss')).toEqual([['pin1']])
  })
})

describe('ChatRoomPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('otwiera reakcje po kliknięciu oraz po touchstart 450ms, obsługuje odpowiedź i telefon GSM', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: sampleMessages,
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: samplePins,
        currentUserId: 'u-me',
        isStaff: true,
        directoryItems: directory,
        officialPhone: '+48500600700',
        fileUrlResolver: () => '',
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-call-btn"]').exists()).toBe(false)
    expect(wrapper.html()).not.toContain('bg-white')

    const bubble = wrapper.get('[data-testid="chat-msg-m1"]')
    await bubble.trigger('touchstart', { touches: [{ clientX: 40, clientY: 80 }] })
    vi.advanceTimersByTime(460)
    await flushPromises()
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(true)

    await wrapper.get('[data-testid="reaction-reply-btn"]').trigger('click')
    expect(wrapper.find('[data-testid="chat-reply-bar"]').exists()).toBe(true)

    const input = wrapper.get('[data-testid="chat-composer-input"]')
    await input.setValue('Odpowiadam @all')
    await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
    const emitted = wrapper.emitted('sendText')
    expect(emitted).toBeTruthy()
    expect(emitted?.[0]?.[0]).toEqual({
      body: 'Odpowiadam @all',
      replyTo: 'm1',
      mentions: ['all'],
    })

    await wrapper.get('[data-testid="chat-room-info-trigger"]').trigger('click')
    await flushPromises()
    const muteToggle = document.body.querySelector('[data-testid="chat-mute-toggle"]')
    expect(muteToggle).not.toBeNull()
    wrapper.unmount()
  })

  it('zaznaczenie załącznika (sama karta PDF) znika po kliknięciu poza wiadomością', async () => {
    const msg: ChatMessage = {
      id: 'm-pdf',
      room: 'r-g1',
      author: 'u-anna',
      authorName: 'Anna N.',
      body: '',
      type: 'file',
      attachments: ['regulamin_a1b2c3d4e5.pdf'],
      linkUrls: [],
      pilgrimage: 'pg1',
      group: 'g1',
      dmParticipants: [],
      mentions: [],
      created: '2026-08-15T10:05:00Z',
    }
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: [msg],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
      attachTo: document.body,
    })
    await flushPromises()

    await wrapper.get('.chat-att-pdf .q-card__section').trigger('click')
    expect(wrapper.find('.chat-msg-row--active').exists()).toBe(true)

    await wrapper.get('.chat-room-page').trigger('click')
    expect(wrapper.find('.chat-msg-row--active').exists()).toBe(false)

    // 3 kropki otwierają też pasek akcji: kliknięcie poza wiadomością zamyka oba.
    await wrapper.get('.chat-msg-more-btn').trigger('click')
    expect(wrapper.find('.chat-msg-row--active').exists()).toBe(true)
    await wrapper.get('.chat-room-page').trigger('click')
    expect(wrapper.find('.chat-msg-row--active').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renderuje wizualne podglądy PDF, zdjęć (QImg+lightbox), wideo, audio i plików dowolnego typu oraz wspiera etapowe załączanie', async () => {
    const mediaMsgs: ChatMessage[] = [
      {
        id: 'm-mix',
        room: 'r-g1',
        author: 'u-anna',
        authorName: 'Anna N.',
        body: 'Materiały do pobrania',
        type: 'file',
        attachments: [
          'regulamin_a1b2c3d4e5.pdf',
          'trasa_b1c2d3e4f5.png',
          'apel_c1d2e3f4g5.mp4',
          'hymn_d1e2f3g4h5.mp3',
          'szlak_e1f2g3h4i5.gpx',
        ],
        linkUrls: [],
        pilgrimage: 'pg1',
        group: 'g1',
        dmParticipants: [],
        mentions: [],
        created: '2026-08-15T10:05:00Z',
      },
    ]

    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: mediaMsgs,
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        sendError: 'Błąd testowy wysyłki',
        fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    // Błąd wysyłki widoczny w banerze
    expect(wrapper.find('[data-testid="chat-composer-error"]').text()).toContain('Błąd testowy wysyłki')

    // Wizualne karty per typ załącznika w jednej mieszanej wiadomości
    expect(wrapper.find('[data-testid="chat-att-pdf"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-att-image"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-att-video"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-att-audio"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-att-file"]').exists()).toBe(true)
    expect(wrapper.text()).toContain('regulamin.pdf')
    expect(wrapper.text()).toContain('szlak.gpx')

    // Podgląd PDF w menu akcji
    await wrapper.get('[data-testid="chat-pdf-actions-btn"]').trigger('click')
    await wrapper.get('[data-testid="chat-pdf-preview-btn"]').trigger('click')
    await flushPromises()
    const pdfDialog = document.body.querySelector('[data-testid="chat-pdf-dialog"]')
    expect(pdfDialog).not.toBeNull()
    expect(pdfDialog?.querySelector('iframe')?.getAttribute('src')).toContain('regulamin_a1b2c3d4e5.pdf')

    // Lightbox zdjęcia w QDialog
    await wrapper.get('[data-testid="chat-att-image"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="chat-image-dialog"]')).not.toBeNull()

    // Etapowe załączanie z opisem (bez natychmiastowej utraty możliwości dopisania lub usunięcia)
    const f1 = new File([new Uint8Array([1, 2, 3])], 'notatki.docx', {
      type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    })
    const f2 = new File(['abc'], 'plan.pdf', { type: 'application/pdf' })
    const fileInputEl = wrapper.get('input[type="file"]').element as HTMLInputElement
    Object.defineProperty(fileInputEl, 'files', {
      configurable: true,
      value: [f1, f2],
    })
    await wrapper.get('input[type="file"]').trigger('change')
    await flushPromises()

    const pendingStrip = wrapper.get('[data-testid="chat-pending-attachments"]')
    expect(pendingStrip.text()).toContain('notatki.docx')
    expect(pendingStrip.text()).toContain('plan.pdf')
    expect(wrapper.get('[data-testid="chat-send-btn"]').attributes('disabled')).toBeUndefined()

    // Usunięcie pierwszego załącznika z kolejki
    await wrapper.findAll('[data-testid="chat-pending-remove"]')[0]!.trigger('click')
    expect(wrapper.get('[data-testid="chat-pending-attachments"]').text()).not.toContain('notatki.docx')

    await wrapper.get('[data-testid="chat-composer-input"]').setValue('Załączam PDF @all')
    await wrapper.get('[data-testid="chat-send-btn"]').trigger('click')
    await flushPromises()

    const emittedFiles = wrapper.emitted('sendFiles')
    expect(emittedFiles).toBeTruthy()
    expect(emittedFiles?.[0]?.[0]).toMatchObject({
      body: 'Załączam PDF @all',
      kind: 'file',
      mentions: ['all'],
    })
    expect((emittedFiles?.[0]?.[0] as { files: File[] }).files).toHaveLength(1)
    expect((emittedFiles?.[0]?.[0] as { files: File[] }).files[0]?.name).toBe('plan.pdf')
    wrapper.unmount()
  })

  it('kompozytor w jednej linii, wysyłanie Enter (desktop i klawiatura ekranowa mobile) oraz odpowiadanie (swipe w prawo, przytrzymanie, 3 kropki)', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        roomId: 'r-g1',
        room: sampleRooms[1],
        messages: sampleMessages,
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: (_msg: ChatMessage, fileName: string) => `https://example.com/${fileName}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    // 1. Kompozytor w jednym wierszu: [Załącz][Ankieta][Pole][Wyślij]
    const composerForm = wrapper.get('[data-testid="chat-composer-form"]')
    expect(composerForm.classes()).toContain('row')
    expect(composerForm.classes()).toContain('items-center')
    expect(composerForm.classes()).toContain('no-wrap')

    const inputEl = wrapper.get('[data-testid="chat-composer-input"]')
    expect(inputEl.attributes('enterkeyhint')).toBe('send')

    // 2. Desktop Enter wysyła wiadomość, a Shift+Enter nie wysyła
    await inputEl.setValue('Nie wysyłaj przez Shift+Enter')
    await inputEl.trigger('keydown', { key: 'Enter', shiftKey: true })
    expect(wrapper.emitted('sendText')).toBeFalsy()

    await inputEl.setValue('Wysłano przez Enter na komputerze')
    await inputEl.trigger('keydown', { key: 'Enter', shiftKey: false })
    expect(wrapper.emitted('sendText')?.[0]?.[0]).toMatchObject({
      body: 'Wysłano przez Enter na komputerze',
    })

    // 3. Mobile klawiatura ekranowa: beforeinput insertLineBreak oraz submit formularza
    await inputEl.setValue('Wysłano przez Enter na telefonie')
    const beforeInputEv = new Event('beforeinput', { bubbles: true, cancelable: true })
    Object.defineProperty(beforeInputEv, 'inputType', { value: 'insertLineBreak' })
    inputEl.element.dispatchEvent(beforeInputEv)
    await flushPromises()
    expect(wrapper.emitted('sendText')?.[1]?.[0]).toMatchObject({
      body: 'Wysłano przez Enter na telefonie',
    })

    // 4. Desktop: przycisk 3 kropek (mdi-dots-vertical) otwiera opcje i pozwala odpowiedzieć
    const moreBtns = wrapper.findAll('[data-testid="chat-msg-more-btn"]')
    expect(moreBtns.length).toBeGreaterThanOrEqual(1)
    await moreBtns[0]!.trigger('click')
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(true)
    await wrapper.get('[data-testid="reaction-reply-btn"]').trigger('click')
    expect(wrapper.get('[data-testid="chat-reply-bar"]').text()).toContain('Anna N.')
    await wrapper.get('[data-testid="chat-reply-cancel"]').trigger('click')
    expect(wrapper.find('[data-testid="chat-reply-bar"]').exists()).toBe(false)

    // 5. Mobile: negatywny przypadek — przewijanie pionowe (deltaY > 36) nie włącza odpowiedzi
    const bubble = wrapper.get('[data-testid="chat-msg-m1"]')
    await bubble.trigger('touchstart', { touches: [{ clientX: 20, clientY: 100 }] })
    await bubble.trigger('touchmove', { touches: [{ clientX: 80, clientY: 160 }] })
    await bubble.trigger('touchend')
    expect(wrapper.find('[data-testid="chat-reply-bar"]').exists()).toBe(false)

    // 6. Mobile: przesunięcie wiadomości w prawo (deltaX >= 48, mały deltaY) włącza odpowiadanie
    await bubble.trigger('touchstart', { touches: [{ clientX: 20, clientY: 100 }] })
    await bubble.trigger('touchmove', { touches: [{ clientX: 85, clientY: 104 }] })
    await bubble.trigger('touchend')
    expect(wrapper.get('[data-testid="chat-reply-bar"]').text()).toContain('Anna N.')
    wrapper.unmount()
  })

  it('pokazuje znacznik nowych wiadomości od ostatniej wizyty w pokoju', async () => {
    const key = 'ordynariat:chat:last-seen:r-g1'
    localStorage.setItem(key, String(Date.parse('2026-08-15T09:00:00Z')))
    const wrapper = mount(ChatRoomPanel, {
      props: {
        roomId: 'r-g1',
        room: sampleRooms[1],
        messages: sampleMessages,
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: (_msg: ChatMessage, fileName: string) => `https://example.com/${fileName}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()
    expect(wrapper.get('[data-testid="chat-new-messages-divider"]').text()).toContain('Nowe wiadomości')
    wrapper.unmount()
    localStorage.removeItem(key)
  })

  it('sprawdzenie obecności pokazuje tylko uczestników grupy pokoju (bez sztabu i obcych grup)', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        roomId: 'r-g1',
        room: sampleRooms[1],
        messages: [],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: true,
        directoryItems: [
          ...directory,
          {
            userId: 'u-pielgrzym',
            displayName: 'Pielgrzym Jan',
            roleLabel: 'Uczestnik',
            groupId: 'g1',
            groupName: 'Grupa Biała',
            isStaff: false,
          },
          {
            userId: 'u-obcy',
            displayName: 'Obcy Uczestnik',
            roleLabel: 'Uczestnik',
            groupId: 'g2',
            groupName: 'Grupa Zielona',
            isStaff: false,
          },
        ],
        fileUrlResolver: () => '',
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    await wrapper.get('[data-testid="chat-composer-add"]').trigger('click')
    await flushPromises()
    const openAttendance = document.body.querySelector('[data-testid="chat-attendance-open"]')
    expect(openAttendance).not.toBeNull()
    ;(openAttendance as HTMLElement).click()
    await flushPromises()

    const dialog = document.body.querySelector('.chat-attendance-dialog')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Pielgrzym Jan')
    // Anna (sztab) i u-obcy (inna grupa) nie mają prawa do wpisu obecności.
    expect(dialog?.textContent).not.toContain('Anna N.')
    expect(dialog?.textContent).not.toContain('Obcy Uczestnik')
    wrapper.unmount()
  })

  it('sztab dopisuje osoby z całej pielgrzymki do grupy pokoju (ADR-0053)', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        roomId: 'r-g1',
        room: sampleRooms[1],
        messages: [],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: true,
        canManageGroup: true,
        directoryItems: [
          ...directory,
          {
            userId: 'u-obcy',
            displayName: 'Obcy Uczestnik',
            roleLabel: 'Uczestnik',
            groupId: 'g2',
            groupName: 'Grupa Zielona',
            isStaff: false,
          },
        ],
        fileUrlResolver: () => '',
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    await wrapper.get('[data-testid="chat-room-info-trigger"]').trigger('click')
    await flushPromises()
    const manage = document.body.querySelector('[data-testid="chat-manage-group"]')
    expect(manage).not.toBeNull()
    ;(manage as HTMLElement).click()
    await flushPromises()

    const dialog = document.body.querySelector('[data-testid="chat-group-members-dialog"]')
    expect(dialog).not.toBeNull()
    expect(dialog?.textContent).toContain('Obcy Uczestnik')
    expect(dialog?.textContent).not.toContain('Anna N.')

    const checkbox = document.body.querySelector('[data-testid="chat-group-member-u-obcy"]')
    expect(checkbox).not.toBeNull()
    ;(checkbox as HTMLElement).click()
    await flushPromises()

    const add = document.body.querySelector('[data-testid="chat-group-members-add"]')
    expect(add).not.toBeNull()
    ;(add as HTMLElement).click()
    await flushPromises()

    expect(wrapper.emitted('addGroupMembers')?.[0]?.[0]).toEqual(['u-obcy'])
    wrapper.unmount()
  })

  it('zakładka Media renderuje kwadratowe kafelki z lazy loadingiem', async () => {
    const mediaMessage: ChatMessage = {
      id: 'm-media',
      room: 'r-g1',
      author: 'u-anna',
      authorName: 'Anna N.',
      body: '',
      type: 'image',
      attachments: ['foto_a1b2c3d4e5.webp', 'drugie_b1c2d3e4f5.jpg'],
      linkUrls: [],
      pilgrimage: 'pg1',
      group: 'g1',
      dmParticipants: [],
      mentions: [],
      created: '2026-08-15T10:05:00Z',
    }
    const wrapper = mount(ChatRoomPanel, {
      props: {
        roomId: 'r-g1',
        room: sampleRooms[1],
        messages: [mediaMessage],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: (m, f) => `/api/files/chat_messages/${m.id}/${f}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    const mediaTab = wrapper.findAll('.q-tab').find((tab) => tab.text().includes('Media'))
    expect(mediaTab).toBeTruthy()
    await mediaTab!.trigger('click')
    await flushPromises()

    const grid = wrapper.get('[data-testid="chat-media-grid"]')
    const tiles = grid.findAll('[data-testid="chat-media-tile-image"]')
    expect(tiles).toHaveLength(2)
    const imgs = grid.findAll('img')
    expect(imgs).toHaveLength(2)
    expect(imgs[0]?.attributes('loading')).toBe('lazy')
    expect(imgs[0]?.attributes('decoding')).toBe('async')
    wrapper.unmount()
  })

  it('tryb readOnly ukrywa composer i akcje oraz ignoruje reakcje i kliknięcia bąbelka', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: sampleMessages,
        reactionsByMessage: {
          m1: [{ id: 'rx1', message: 'm1', user: 'u-anna', emoji: '👍' }],
        },
        polls: {},
        votesByPoll: {},
        pins: samplePins,
        currentUserId: 'u-me',
        isStaff: false,
        canPublishNews: false,
        canManageGroup: false,
        readOnly: true,
        fileUrlResolver: () => '',
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="chat-composer-form"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-send-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-msg-more-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-attendance-open"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chat-announcement-open"]').exists()).toBe(false)

    await wrapper.get('[data-testid="reaction-pill"]').trigger('click')
    await wrapper.get('[data-testid="chat-msg-m1"]').trigger('click')
    expect(wrapper.emitted('toggleReaction')).toBeUndefined()
    expect(wrapper.find('[data-testid="reaction-picker"]').exists()).toBe(false)
    wrapper.unmount()
  })
})

describe('ChatNewDirectDialog', () => {
  it('ukrywa siebie i pokazuje katalog RODO bez e-maili', async () => {
    const wrapper = mount(ChatNewDirectDialog, {
      props: {
        modelValue: true,
        items: directory,
        currentUserId: 'u-me',
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()
    expect(document.body.textContent).toContain('Anna N.')
    expect(document.body.textContent).not.toContain('@example.com')
    const item = document.body.querySelector('[data-testid="chat-directory-u-anna"]') as HTMLElement | null
    item?.click()
    await flushPromises()
    expect(wrapper.emitted('select')).toEqual([['u-anna']])
    wrapper.unmount()
  })

  it('w Cordovie ukrywa iframe PDF i nie blokuje bąbelkowania kliknięcia linku pobierania', async () => {
    ;(window as { cordova?: unknown }).cordova = {}
    const outerClicks = vi.fn()
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: [
          {
            id: 'm-cordova',
            room: 'r-g1',
            author: 'u-anna',
            authorName: 'Anna N.',
            body: '',
            type: 'file',
            attachments: ['regulamin_a1b2c3d4e5.pdf', 'trasa_b1c2d3e4f5.gpx'],
            linkUrls: [],
            pilgrimage: 'pg1',
            group: 'g1',
            dmParticipants: [],
            mentions: [],
            created: '2026-08-15T10:05:00Z',
          },
        ],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: (m, f) => `https://api.example.org/api/files/chat_messages/${m.id}/${f}`,
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    wrapper.element.addEventListener('click', outerClicks)
    const fileBtn = wrapper.get('[data-testid="chat-file-download-btn"]')
    fileBtn.element.addEventListener('click', (e) => e.preventDefault())
    await fileBtn.trigger('click')
    expect(outerClicks).toHaveBeenCalledTimes(1)

    await wrapper.get('[data-testid="chat-pdf-actions-btn"]').trigger('click')
    await wrapper.get('[data-testid="chat-pdf-preview-btn"]').trigger('click')
    await flushPromises()
    const pdfDialog = document.body.querySelector('[data-testid="chat-pdf-dialog"]')
    expect(pdfDialog).not.toBeNull()
    expect(pdfDialog?.querySelector('iframe')).toBeNull()

    delete (window as { cordova?: unknown }).cordova
    wrapper.unmount()
  })

  it('w WebKit nie osadza blob: w iframe PDF (CSP frame-ancestors), pokazuje przyciski otwarcia i pobrania', async () => {
    const ua = vi
      .spyOn(navigator, 'userAgent', 'get')
      .mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
      )
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[1],
        roomId: 'r-g1',
        messages: [
          {
            id: 'm-safari',
            room: 'r-g1',
            author: 'u-anna',
            authorName: 'Anna N.',
            body: '',
            type: 'file',
            attachments: ['regulamin_a1b2c3d4e5.pdf'],
            linkUrls: [],
            pilgrimage: 'pg1',
            group: 'g1',
            dmParticipants: [],
            mentions: [],
            created: '2026-08-15T10:05:00Z',
          },
        ],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: () => 'blob:http://localhost:8080/0d6f4a3e-pdf',
      },
      global: {
        plugins: [Quasar, i18n],
        stubs: { QPage: { template: '<div class="q-page"><slot /></div>' } },
      },
    })
    await flushPromises()

    await wrapper.get('[data-testid="chat-pdf-actions-btn"]').trigger('click')
    await wrapper.get('[data-testid="chat-pdf-preview-btn"]').trigger('click')
    await flushPromises()
    const pdfDialog = document.body.querySelector('[data-testid="chat-pdf-dialog"]')
    expect(pdfDialog).not.toBeNull()
    expect(pdfDialog?.querySelector('iframe')).toBeNull()
    expect(pdfDialog?.textContent).toContain('Otwórz')

    ua.mockRestore()
    wrapper.unmount()
  })
})

describe('czat: a11y i mobilne cele dotykowe >= 44px', () => {
  it('ChatListPanel nie używa zagnieżdżonego QPage, daje aria-label i >= 44px dla Nowy czat grupy', async () => {
    const wrapper = mount(ChatListPanel, {
      props: {
        rooms: sampleRooms,
        currentUserId: 'u-me',
        canCreateGroupChat: true,
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    expect(wrapper.find('main, .q-page').exists()).toBe(false)
    expect(wrapper.find('.chat-list-page').exists()).toBe(true)
    const searchInput = wrapper.get('[data-testid="chat-search-input"]')
    expect(searchInput.attributes('aria-label')).toBeTruthy()

    const groupBtn = wrapper.get('[data-testid="chat-new-group-btn"]')
    const style = groupBtn.attributes('style') || ''
    expect(style).toContain('44px')
    wrapper.unmount()
  })

  it('ChatRoomPanel nie używa QPage, composer ma >= 16px, aria-label i przyciski >= 44px', async () => {
    const wrapper = mount(ChatRoomPanel, {
      props: {
        room: sampleRooms[0]!,
        roomId: 'r-pg',
        messages: [],
        reactionsByMessage: {},
        polls: {},
        votesByPoll: {},
        pins: [],
        currentUserId: 'u-me',
        isStaff: false,
        fileUrlResolver: () => '',
      },
      global: { plugins: [Quasar, i18n] },
    })
    await flushPromises()

    expect(wrapper.find('main, .q-page').exists()).toBe(false)
    expect(wrapper.find('.chat-room-page').exists()).toBe(true)
    const input = wrapper.get('[data-testid="chat-composer-input"]')
    expect(input.attributes('aria-label')).toBeTruthy()
    expect(input.attributes('style') || '').not.toContain('13px')

    for (const sel of ['chat-composer-add', 'chat-send-btn']) {
      expect(wrapper.get(`[data-testid="${sel}"]`).attributes('style') || '').toContain('44px')
    }
    wrapper.unmount()
  })
})
