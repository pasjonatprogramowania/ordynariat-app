import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { runChatOnce } from '../src/index.mjs'

function makeSender(behaviour = null) {
  const calls = []
  return {
    calls,
    async sendNotification(subscription, payload, options) {
      calls.push({ subscription, payload, options })
      if (behaviour) await behaviour(subscription)
    },
  }
}

const logs = () => ({ info: () => {}, error: () => {} })

describe('runChatOnce', () => {
  it('wysyła wiadomość czatu do subskrypcji użytkownika i usuwa wpis', async () => {
    const deleted = []
    const client = {
      async listChatOutbox() {
        return [
          {
            id: 'c1',
            user: 'u1',
            room: 'r1',
            title: 'Pokój',
            body: 'Jan: hej',
            url: '/chat/r1',
            attempts: 0,
          },
        ]
      },
      async listSubscriptionsByUser(userId) {
        assert.equal(userId, 'u1')
        return [{ id: 's1', endpoint: 'https://push.example.org/sub/s1', p256dh: 'k', auth: 'a' }]
      },
      async deleteChatOutbox(id) {
        deleted.push(id)
      },
      async deleteSubscription() {
        throw new Error('nie powinno usuwać')
      },
    }
    const sender = makeSender()
    const res = await runChatOnce({ client, sender, logger: logs(), now: Date.now() })
    assert.equal(sender.calls.length, 1)
    assert.equal(res.chatSent, 1)
    assert.deepEqual(deleted, ['c1'])
    const payload = JSON.parse(sender.calls[0].payload)
    assert.equal(payload.url, '/chat/r1')
    assert.match(payload.tag, /^chat-/)
  })

  it('usuwa wpis gdy użytkownik nie ma subskrypcji', async () => {
    const deleted = []
    const client = {
      async listChatOutbox() {
        return [
          { id: 'c1', user: 'u1', room: 'r1', title: 'Pokój', body: 'hej', url: '/chat/r1', attempts: 0 },
        ]
      },
      async listSubscriptionsByUser() {
        return []
      },
      async deleteChatOutbox(id) {
        deleted.push(id)
      },
    }
    const sender = makeSender()
    const res = await runChatOnce({ client, sender, logger: logs(), now: Date.now() })
    assert.equal(sender.calls.length, 0)
    assert.equal(res.chatSent, 0)
    assert.deepEqual(deleted, ['c1'])
  })

  it('nie kasuje wpisu, gdy pobranie subskrypcji zawiedzie', async () => {
    const deleted = []
    const updates = []
    const client = {
      async listChatOutbox() {
        return [
          { id: 'c1', user: 'u1', room: 'r1', title: 'Pokój', body: 'hej', url: '/chat/r1', attempts: 0 },
        ]
      },
      async listSubscriptionsByUser() {
        throw new Error('network')
      },
      async deleteChatOutbox(id) {
        deleted.push(id)
      },
      async updateChatFailure(id, attempts, lastError) {
        updates.push({ id, attempts, lastError })
      },
    }
    const sender = makeSender()
    const res = await runChatOnce({ client, sender, logger: logs(), now: Date.now() })
    assert.equal(res.chatFailed, 1)
    assert.deepEqual(deleted, [])
    assert.equal(updates.length, 1)
    assert.equal(updates[0].attempts, 1)
    assert.match(updates[0].lastError, /network/)
  })

  it('inkrementuje attempts przy błędzie przejściowym', async () => {
    const updates = []
    const client = {
      async listChatOutbox() {
        return [
          { id: 'c1', user: 'u1', room: 'r1', title: 'Pokój', body: 'hej', url: '/chat/r1', attempts: 1 },
        ]
      },
      async listSubscriptionsByUser() {
        return [{ id: 's1', endpoint: 'https://push.example.org/sub/s1', p256dh: 'k', auth: 'a' }]
      },
      async updateChatFailure(id, attempts, lastError) {
        updates.push({ id, attempts, lastError })
      },
      async deleteSubscription() {},
    }
    const sender = makeSender(async () => {
      throw new Error('boom')
    })
    const res = await runChatOnce({ client, sender, logger: logs(), now: Date.now() })
    assert.equal(res.chatSent, 0)
    assert.equal(updates.length, 1)
    assert.equal(updates[0].attempts, 2)
  })

  it('zwraca puste wynik gdy brak metod czatu w kliencie', async () => {
    const sender = makeSender()
    const res = await runChatOnce({ client: {}, sender, logger: logs(), now: Date.now() })
    assert.deepEqual(res, { chat: 0, chatSent: 0, chatFailed: 0 })
  })

  it('wzmianka: ładunek niesie szyfrogram podglądu i odbiorcę (ADR-0063 pkt 4), duży szyfrogram jest pomijany', async () => {
    const preview = { ciphertext: 'Y3Q=', iv: 'aXY=', version: 2, author: 'u-autor' }
    const entries = [
      {
        id: 'c1',
        user: 'u1',
        room: 'r1',
        title: 'Wzmianka',
        body: 'Nowa wzmianka w P',
        url: '/chat/r1',
        attempts: 0,
        cipher_preview: preview,
      },
      {
        id: 'c2',
        user: 'u1',
        room: 'r1',
        title: 'Wzmianka',
        body: 'Nowa wzmianka w P',
        url: '/chat/r1',
        attempts: 0,
        cipher_preview: { ...preview, ciphertext: 'A'.repeat(5000) },
      },
    ]
    const client = {
      async listChatOutbox() {
        return entries
      },
      async listSubscriptionsByUser() {
        return [{ id: 's1', endpoint: 'https://push.example.org/sub/s1', p256dh: 'k', auth: 'a' }]
      },
      async deleteChatOutbox() {},
      async deleteSubscription() {},
    }
    const sender = makeSender()
    await runChatOnce({ client, sender, logger: logs(), now: Date.now() })
    const small = JSON.parse(sender.calls[0].payload)
    assert.deepEqual(small.e2ee, { user: 'u1', room: 'r1', ...preview })
    const big = JSON.parse(sender.calls[1].payload)
    assert.equal(big.e2ee, undefined)
    assert.equal(big.body, 'Nowa wzmianka w P')
    assert.ok(sender.calls[1].payload.length <= 3072)
  })
})
