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

  it('uczestnik nie widzi kodu QR sztabu', () => {
    const wrapper = mountCard(false)
    expect(wrapper.find('[data-testid="attendance-qr-btn"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="attendance-confirm-btn"]').exists()).toBe(true)
    wrapper.unmount()
  })
})
