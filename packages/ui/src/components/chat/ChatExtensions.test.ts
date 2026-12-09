import type { ChatPin, ChatRoom, ChatRoomPref } from '@ordynariat/shared'
import { flushPromises, mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import ChatAttendanceDialog from './ChatAttendanceDialog.vue'
import ChatAttendanceQrDialog from './ChatAttendanceQrDialog.vue'
import ChatListPanel from './ChatListPanel.vue'
import ChatPinsManageDialog from './ChatPinsManageDialog.vue'
import ChatRoomPrefsDialog from './ChatRoomPrefsDialog.vue'

const mountOpts = { global: { plugins: [Quasar] }, attachTo: document.body }

describe('ChatAttendanceQrDialog / ChatAttendanceDialog', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  afterEach(() => {
    document.body.innerHTML = ''
  })

  it('ChatAttendanceQrDialog pokazuje kropkę "." jako wartość kodu QR', async () => {
    const wrapper = mount(ChatAttendanceQrDialog, {
      ...mountOpts,
      props: { modelValue: true, title: 'Autobus 1', token: 'secret-token' },
    })
    await flushPromises()
    expect(document.body.querySelector('[data-testid="attendance-qr-value"]')?.textContent?.trim()).toBe('.')
    wrapper.unmount()
  })

  it('wydruk QR: do okna wydruku trafia wartość tokenu tylko jako liczba w rem/px, inaczej wartość zapasowa', async () => {
    const written: string[] = []
    let printed = false
    const originalOpen = window.open
    window.open = (() => ({
      document: { write: (html: string) => written.push(html), close: () => {} },
      focus: () => {},
      print: () => {
        printed = true
      },
    })) as unknown as typeof window.open
    const printWith = async (fsMd: string): Promise<string> => {
      document.documentElement.style.setProperty('--fs-md', fsMd)
      written.length = 0
      printed = false
      const wrapper = mount(ChatAttendanceQrDialog, {
        ...mountOpts,
        props: { modelValue: true, title: 'Autobus 1', token: 'secret-token' },
      })
      try {
        await flushPromises()
        ;(document.body.querySelector('[data-testid="attendance-qr-print"]') as HTMLElement).click()
        await flushPromises()
        expect(printed).toBe(true)
        return written[0] ?? ''
      } finally {
        wrapper.unmount()
        document.body.innerHTML = ''
      }
    }
    try {
      expect(await printWith('1.125rem')).toContain(':root{--fs-md:1.125rem;--fs-lg:1.5rem}')
      const injected = await printWith('1rem</style><script>alert(1)</script>')
      expect(injected).toContain(':root{--fs-md:1rem;--fs-lg:1.5rem}')
      expect(injected).not.toContain('<script>')
    } finally {
      window.open = originalOpen
      document.documentElement.style.removeProperty('--fs-md')
    }
  })

  it('ChatAttendanceDialog ustawia dzisiejszą datę i otwiera picker godziny z przyciskami Anuluj/Zatwierdź', async () => {
    const wrapper = mount(ChatAttendanceDialog, {
      ...mountOpts,
      props: {
        modelValue: true,
        currentUserId: 'staff1',
        directoryItems: [
          { userId: 'u1', displayName: 'Jan K.', roleLabel: 'Uczestnik', isStaff: false, contactPhone: '' },
        ],
      },
    })
    await flushPromises()

    const dateEl = document.body.querySelector('[data-testid="attendance-date-input"]')
    const dateInput = (
      dateEl instanceof HTMLInputElement ? dateEl : dateEl?.querySelector('input')
    ) as HTMLInputElement | null
    expect(dateInput?.value).toMatch(/^\d{4}-\d{2}-\d{2}$/)

    const timeBtn = document.body.querySelector('[data-testid="attendance-time-btn"]') as HTMLElement | null
    timeBtn?.click()
    await flushPromises()

    expect(document.body.querySelector('[data-testid="attendance-time-cancel"]')).not.toBeNull()
    expect(document.body.querySelector('[data-testid="attendance-time-confirm"]')).not.toBeNull()
    wrapper.unmount()
  })
})

describe('ChatListPanel & ChatRoomPrefsDialog (foldery i kolory)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('filtruje pokoje po wybranym folderze i nakłada klasę koloru', async () => {
    const rooms: ChatRoom[] = [
      { id: 'r1', pilgrimage: 'p1', roomType: 'group', name: 'Grupa A', dmParticipants: [], dmLabels: {} },
      {
        id: 'r2',
        pilgrimage: 'p1',
        roomType: 'pilgrimage',
        name: 'Kanał ogólny',
        dmParticipants: [],
        dmLabels: {},
      },
    ]
    const prefs: Record<string, ChatRoomPref> = {
      r1: { id: 'pr1', room: 'r1', user: 'u1', muted: false, folder: 'Grupa X', color: 'amber' },
    }
    const wrapper = mount(ChatListPanel, {
      props: { rooms, currentUserId: 'u1', roomPrefs: prefs },
      global: { plugins: [Quasar] },
    })
    await flushPromises()

    expect(wrapper.find('.chat-room-row--color-amber').exists()).toBe(true)
    await wrapper.find('[data-testid="chat-folder-chip-Grupa X"]').trigger('click')
    expect(wrapper.find('[data-testid="chat-room-r1"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chat-room-r2"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('ChatRoomPrefsDialog emituje wybrany folder i kolor po kliknięciu Zapisz', async () => {
    const wrapper = mount(ChatRoomPrefsDialog, {
      ...mountOpts,
      props: { modelValue: true, roomName: 'Grupa A', initialFolder: '', initialColor: '' },
    })
    await flushPromises()

    const el = document.body.querySelector('[data-testid="room-prefs-folder-input"]')
    const input = (
      el instanceof HTMLInputElement ? el : el?.querySelector('input')
    ) as HTMLInputElement | null
    if (input) {
      input.value = 'Autobus 2'
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    ;(document.body.querySelector('[data-testid="room-prefs-color-teal"]') as HTMLElement | null)?.click()
    await flushPromises()
    ;(document.body.querySelector('[data-testid="room-prefs-save"]') as HTMLElement | null)?.click()
    await flushPromises()

    expect(wrapper.emitted('save')?.[0]?.[0]).toEqual({ folder: 'Autobus 2', color: 'teal' })
    wrapper.unmount()
  })
})

describe('ChatPinsManageDialog (zarządzanie przypięciami)', () => {
  beforeEach(() => {
    document.body.innerHTML = ''
  })

  it('wyświetla przypięcia, pozwala wywołać edycję i wymaga potwierdzenia przy usunięciu', async () => {
    const pins: ChatPin[] = [
      {
        id: 'pin1',
        room: 'r1',
        pilgrimage: 'p1',
        dmParticipants: [],
        kind: 'announcement',
        title: 'Zbiórka',
        body: 'O 8:00 pod bazyliką',
        author: 'u1',
        authorName: 'Jan',
      },
    ]
    const wrapper = mount(ChatPinsManageDialog, {
      ...mountOpts,
      props: { modelValue: true, pins, canManage: () => true, canCreate: true },
    })
    await flushPromises()

    ;(document.body.querySelector('[data-testid="pin-edit-pin1"]') as HTMLElement | null)?.click()
    await flushPromises()
    expect(wrapper.emitted('edit')?.[0]?.[0]).toEqual(pins[0])

    ;(document.body.querySelector('[data-testid="pin-delete-pin1"]') as HTMLElement | null)?.click()
    await flushPromises()
    expect(wrapper.emitted('delete')).toBeUndefined()

    ;(document.body.querySelector('[data-testid="pin-delete-confirm-btn"]') as HTMLElement | null)?.click()
    await flushPromises()
    expect(wrapper.emitted('delete')?.[0]?.[0]).toBe('pin1')
    wrapper.unmount()
  })
})
