import { describe, expect, it, vi } from 'vitest'
import { PocketBaseClient } from '../client'
import { createQrPairingTransport, encodeQrPairingPayload, parseQrPairingPayload } from './qrPairing'

const EPHEMERAL_PUB = 'A'.repeat(43) + '='
const PAYLOAD = { pairingId: 'abc123def456', ephemeralPub: EPHEMERAL_PUB, verifyCode: '1234' }

describe('QR parowania urządzeń E2E (#723)', () => {
  it('encode/parse round-trip', () => {
    const encoded = encodeQrPairingPayload(PAYLOAD)
    expect(encoded).toBe(`ordynariat-e2ee-pair:v1:${PAYLOAD.pairingId}:${EPHEMERAL_PUB}:1234`)
    expect(parseQrPairingPayload(encoded)).toEqual(PAYLOAD)
  })

  it('parse toleruje otaczające białe znaki ze skanera', () => {
    expect(parseQrPairingPayload(`  ${encodeQrPairingPayload(PAYLOAD)}\n`)).toEqual(PAYLOAD)
  })

  it.each([
    ['pusty', ''],
    ['brak segmentów', 'ordynariat-e2ee-pair:v1:abc123'],
    ['zły prefiks', `ordynariat-pair:v1:abc123:${EPHEMERAL_PUB}:1234`],
    ['zła wersja', `ordynariat-e2ee-pair:v2:abc123:${EPHEMERAL_PUB}:1234`],
    ['puste id', `ordynariat-e2ee-pair:v1::${EPHEMERAL_PUB}:1234`],
    ['id z niedozwolonym znakiem', `ordynariat-e2ee-pair:v1:ab c:${EPHEMERAL_PUB}:1234`],
    ['za krótki klucz', 'ordynariat-e2ee-pair:v1:abc123:short:1234'],
    ['klucz spoza base64', `ordynariat-e2ee-pair:v1:abc123:${'!'.repeat(44)}:1234`],
    ['3-cyfrowy kod', `ordynariat-e2ee-pair:v1:abc123:${EPHEMERAL_PUB}:123`],
    ['kod z literą', `ordynariat-e2ee-pair:v1:abc123:${EPHEMERAL_PUB}:12a4`],
    ['nadmiarowy segment', `ordynariat-e2ee-pair:v1:abc123:${EPHEMERAL_PUB}:1234:evil`],
    ['wstrzyknięcie po kodzie', `ordynariat-e2ee-pair:v1:abc123:${EPHEMERAL_PUB}:1234\nevil`],
  ])('odrzuca niepoprawny QR: %s', (_name, raw) => {
    expect(parseQrPairingPayload(raw)).toBeNull()
  })

  it('encode odrzuca dane, których parse nie zaakceptuje', () => {
    expect(() => encodeQrPairingPayload({ ...PAYLOAD, verifyCode: '12' })).toThrow()
    expect(() => encodeQrPairingPayload({ ...PAYLOAD, ephemeralPub: 'short' })).toThrow()
  })

  it('transport woła właściwe endpointy z ciałem żądania', async () => {
    const client = new PocketBaseClient('http://127.0.0.1:8090', { token: 'jwt-user' })
    const postSpy = vi.spyOn(client, 'post')
    const created = { id: 'pair-1', verifyCode: '1234', expiresAt: '2026-12-22 10:03:00.000Z' }
    postSpy.mockResolvedValueOnce(created)
    postSpy.mockResolvedValueOnce({ ok: true })
    postSpy.mockResolvedValueOnce({ status: 'pending' })
    const transport = createQrPairingTransport(client)

    expect(await transport.createPairing(EPHEMERAL_PUB)).toEqual(created)
    expect(postSpy).toHaveBeenNthCalledWith(1, '/api/ordynariat/chat/e2ee/pairings', {
      ephemeralPub: EPHEMERAL_PUB,
    })

    expect(
      await transport.approvePairing({ pairingId: 'pair-1', verifyCode: '1234', wrappedPayload: 'wp' }),
    ).toEqual({ ok: true })
    expect(postSpy).toHaveBeenNthCalledWith(2, '/api/ordynariat/chat/e2ee/pairings/pair-1/approve', {
      verifyCode: '1234',
      wrappedPayload: 'wp',
    })

    expect(await transport.consumePairing('pair/1')).toEqual({ status: 'pending' })
    expect(postSpy).toHaveBeenNthCalledWith(3, '/api/ordynariat/chat/e2ee/pairings/pair%2F1/consume', {})
  })
})
