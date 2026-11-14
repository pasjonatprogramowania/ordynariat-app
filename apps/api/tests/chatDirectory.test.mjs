import { test } from 'node:test'
import assert from 'node:assert/strict'
import chatDir from '../hooks/lib/chatDirectory.js'

function makeRec(id, data) {
  return {
    id,
    get: (k) => data[k],
    getString: (k) => (typeof data[k] === 'string' ? data[k] : JSON.stringify(data[k] ?? '')),
  }
}

function makeFakeApp() {
  const pilgrims = [
    makeRec('p1', {
      user: 'u1',
      pilgrimage: 'pg1',
      group: 'g1',
      first_name: 'Jan',
      last_name: 'Kowalski',
      status: 'confirmed',
      phone: '+48111222333',
      email: 'jan@example.com',
    }),
    makeRec('p2', {
      user: 'u2',
      pilgrimage: 'pg1',
      group: 'g2',
      first_name: 'Anna',
      last_name: 'Nowak',
      status: 'paid',
      phone: '+48999888777',
      email: 'anna@example.com',
    }),
    makeRec('p3', {
      user: 'uCancelled',
      pilgrimage: 'pg1',
      group: 'g1',
      first_name: 'Ewa',
      last_name: 'Anulowana',
      status: 'cancelled',
      phone: '+48555000111',
    }),
    makeRec('pOther', {
      user: 'uOther',
      pilgrimage: 'pg2',
      group: '',
      first_name: 'Obcy',
      last_name: 'Inna',
      status: 'confirmed',
    }),
  ]
  const users = [
    makeRec('uAdmin', {
      role: 'admin',
      is_superadmin: false,
      assigned_pilgrimage: 'pg1',
      name: 'Ks. Marek W.',
      email: 'marek@example.com',
    }),
    makeRec('uGuardian', {
      role: 'opiekun',
      is_superadmin: false,
      assigned_pilgrimage: 'pg1',
      guardian_group: 'g1',
      name: 'o. Piotr Z.',
      email: 'piotr@example.com',
    }),
    makeRec('uNoNameStaff', {
      role: 'admin',
      is_superadmin: false,
      assigned_pilgrimage: 'pg1',
      name: 'tajny@example.com',
      email: 'tajny@example.com',
    }),
  ]
  const groups = [
    makeRec('g1', { pilgrimage: 'pg1', name: 'Grupa 1', leader_phone: '+48600100200' }),
    makeRec('g2', { pilgrimage: 'pg1', name: 'Grupa 2', leader_phone: '' }),
  ]
  const pg1 = makeRec('pg1', { name: 'Pielgrzymka 2026', contact_phone: '+48222000111' })

  return {
    findRecordById: (col, id) => {
      if (col === 'pilgrimages' && id === 'pg1') return pg1
      const hit = users.find((u) => u.id === id) || groups.find((g) => g.id === id)
      if (!hit) throw new Error('not found')
      return hit
    },
    findRecordsByFilter: (col, filter, _sort, _limit, _offset, params) => {
      if (col === 'groups')
        return groups.filter((g) => g.get('pilgrimage') === (params && params.pg ? params.pg : 'pg1'))
      if (col === 'participants') {
        const uid = params && params.user
        const pg = params && params.pg
        if (uid)
          return pilgrims.filter(
            (p) =>
              p.get('user') === uid && (!pg || p.get('pilgrimage') === pg) && p.get('status') !== 'cancelled',
          )
        return pilgrims.filter(
          (p) => p.get('pilgrimage') === (pg || 'pg1') && p.get('status') !== 'cancelled',
        )
      }
      if (col === 'users') return users
      return []
    },
  }
}

test('buildDirectory zwraca wyłącznie Imię N. oraz oficjalne numery służbowe, nigdy e-mail ani prywatny telefon', () => {
  const app = makeFakeApp()
  const dir = chatDir.buildDirectory(app, 'pg1')
  assert.equal(dir.pilgrimagePhone, '+48222000111')
  assert.deepEqual(dir.groupPhones, { g1: '+48600100200' })

  const serialized = JSON.stringify(dir)
  assert.equal(serialized.includes('jan@example.com'), false)
  assert.equal(serialized.includes('+48111222333'), false)
  assert.equal(serialized.includes('tajny@example.com'), false)
  assert.equal(serialized.includes('Anulowana'), false)

  const jan = dir.items.find((x) => x.userId === 'u1')
  assert.ok(jan)
  assert.equal(jan.displayName, 'Jan K.')
  assert.equal(jan.groupName, 'Grupa 1')
  assert.equal(jan.contactPhone, '')

  const guardian = dir.items.find((x) => x.userId === 'uGuardian')
  assert.ok(guardian)
  assert.equal(guardian.isStaff, true)
  assert.equal(guardian.contactPhone, '+48600100200')

  const noName = dir.items.find((x) => x.userId === 'uNoNameStaff')
  assert.ok(noName)
  assert.equal(noName.displayName, 'Organizator')
})

test('isPilgrimageMember odrzuca użytkownika z innej pielgrzymki', () => {
  const app = makeFakeApp()
  assert.equal(chatDir.isPilgrimageMember(app, 'pg1', 'uOther', null), false)
  assert.equal(
    chatDir.isPilgrimageMember(
      app,
      'pg1',
      'uAdmin',
      makeRec('uAdmin', { role: 'admin', assigned_pilgrimage: 'pg1' }),
    ),
    true,
  )
})

test('buildHistoryShareMeta buduje system_meta zgodne z ChatSystemMeta (recipientName, snippets)', () => {
  assert.equal(typeof chatDir.buildHistoryShareMeta, 'function')
  const meta = chatDir.buildHistoryShareMeta({
    recentRecords: [
      makeRec('m2', { author_name: 'Anna N.', body: 'Druga', type: 'text', created: '2026-08-15T10:02:00Z' }),
      makeRec('m1', {
        author_name: 'Jan K.',
        body: 'Pierwsza',
        type: 'text',
        created: '2026-08-15T10:01:00Z',
      }),
    ],
    targetName: 'Ks. Marek',
    senderName: 'Organizator',
    formatPreview: (s) => String(s),
  })
  assert.equal(meta.sharedBy, 'Organizator')
  assert.equal(meta.recipientName, 'Ks. Marek')
  assert.equal(meta.count, 2)
  assert.equal(Array.isArray(meta.snippets), true)
  assert.equal(meta.snippets[0].id, 'm1')
  assert.equal(meta.snippets[0].authorName, 'Jan K.')
  assert.equal(meta.snippets[1].preview, 'Druga')
})
