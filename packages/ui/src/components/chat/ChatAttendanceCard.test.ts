import { mount } from '@vue/test-utils'
import { Quasar } from 'quasar'
import { describe, expect, it } from 'vitest'
import type { ChatAttendanceCheck } from '@ordynariat/shared'
import ChatAttendanceCard from './ChatAttendanceCard.vue'

const check: ChatAttendanceCheck = {
  id: 'c1',
  room: 'r1',
  pilgrimage: 'p1',
  createdBy: 'u1',
  title: 'Msza polowa',
  deadline: '2099-01-01 10:00:00.000Z',
  status: 'open',
  qrToken: 'token-abc-123',
  entries: [{ id: 'e1', check: 'c1', user: 'u-me', userName: 'Jan Testowy', status: 'pending' }],
}

const mountCard = (isStaff: boolean) =>
  mount(ChatAttendanceCard, {
    props: { check, currentUserId: 'u-me', isStaff },
    global: { plugins: [Quasar] },
  })

describe('ChatAttendanceCard', () => {
  it('sztab widzi przycisk kodu QR do wydruku', () => {
    const wrapper = mountCard(true)
    expect(wrapper.find('[data-testid="attendance-qr-btn"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('uczestnik nie widzi kodu QR sztabu, widzi jawny status i przycisk Zaznacz obecność', () => {
    const wrapper = mountCard(false)
    expect(wrapper.find('[data-testid="attendance-qr-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="attendance-confirm-btn"]').text()).toContain('Zaznacz obecność')
    expect(wrapper.find('[data-testid="attendance-my-status"]').text()).toContain('Nie odhaczono')
    wrapper.unmount()
  })

  it('po potwierdzeniu pokazuje jawny podpis Obecny i status w autobusie', () => {
    const confirmed: ChatAttendanceCheck = {
      ...check,
      entries: [{ id: 'e1', check: 'c1', user: 'u-me', userName: 'Jan Testowy', status: 'present' }],
    }
    const wrapper = mount(ChatAttendanceCard, {
      props: { check: confirmed, currentUserId: 'u-me', isStaff: false },
      global: { plugins: [Quasar] },
    })
    expect(wrapper.find('[data-testid="attendance-my-status"]').text()).toContain('Obecny')
    expect(wrapper.find('[data-testid="attendance-entry-status"]').text()).toBe('Obecny')
    expect(wrapper.find('[data-testid="attendance-confirm-btn"]').exists()).toBe(false)
    wrapper.unmount()
  })
})
