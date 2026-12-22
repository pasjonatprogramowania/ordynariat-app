import { describe, expect, it, vi } from 'vitest'
import {
  PasskeyPrfError,
  derivePrfSalt,
  enrollPasskeyPrf,
  isPasskeyPrfSupported,
  unlockWithPasskeyPrf,
  type PasskeyCredential,
  type PasskeyCredentials,
  type PasskeyPrfEnv,
  type PasskeyPublicKeyCredential,
} from './passkeyPrf'

const bytes = (length: number, fill: number): Uint8Array<ArrayBuffer> =>
  new Uint8Array(new ArrayBuffer(length)).fill(fill)

const hex = (value: Uint8Array): string =>
  [...value].map((byte) => byte.toString(16).padStart(2, '0')).join('')

const namedError = (name: string): Error => {
  const error = new Error(name)
  error.name = name
  return error
}

const credential = (
  options: { first?: Uint8Array<ArrayBuffer>; enabled?: boolean } = {},
): PasskeyCredential => ({
  id: 'AQID',
  rawId: new Uint8Array([1, 2, 3]).buffer,
  getClientExtensionResults: () => ({
    prf: {
      enabled: options.enabled ?? true,
      results: options.first ? { first: options.first } : undefined,
    },
  }),
})

const credentials = (overrides: PasskeyCredentials = {}): PasskeyCredentials => ({
  create: async () => null,
  get: async () => null,
  ...overrides,
})

const envWith = (publicKeyCredential?: PasskeyPublicKeyCredential): PasskeyPrfEnv => ({
  publicKeyCredential,
  credentials: credentials(),
})

describe('isPasskeyPrfSupported', () => {
  it('zwraca true, gdy getClientCapabilities zgłasza prf', async () => {
    await expect(
      isPasskeyPrfSupported(envWith({ getClientCapabilities: async () => ({ prf: true }) })),
    ).resolves.toBe(true)
  })

  it('zwraca true, gdy extensions zawiera prf', async () => {
    await expect(
      isPasskeyPrfSupported(envWith({ getClientCapabilities: async () => ({ extensions: ['prf'] }) })),
    ).resolves.toBe(true)
  })

  it('zwraca false, gdy getClientCapabilities nie zgłasza prf', async () => {
    await expect(
      isPasskeyPrfSupported(
        envWith({ getClientCapabilities: async () => ({ prf: false, extensions: ['largeBlob'] }) }),
      ),
    ).resolves.toBe(false)
  })

  it('bez getClientCapabilities pyta o platformowego authenticatora', async () => {
    await expect(
      isPasskeyPrfSupported(
        envWith({ isUserVerifyingPlatformAuthenticatorAvailable: async () => true }),
      ),
    ).resolves.toBe(true)
  })

  it('zwraca false bez navigator.credentials', async () => {
    await expect(isPasskeyPrfSupported({})).resolves.toBe(false)
  })

  it('zwraca false, gdy sprawdzenie capabilities rzuci błąd', async () => {
    await expect(
      isPasskeyPrfSupported(
        envWith({
          getClientCapabilities: async () => {
            throw new Error('boom')
          },
        }),
      ),
    ).resolves.toBe(false)
  })
})

describe('derivePrfSalt', () => {
  it('liczy sól deterministycznie z userId', async () => {
    const salt = await derivePrfSalt('user-1')

    expect(salt).toHaveLength(32)
    expect(await derivePrfSalt('user-1')).toEqual(salt)
    expect(hex(salt)).toBe('8100cb21829e779b42b16c58b4ff9581c31e66fdee3e2761c032186a4dd180f2')
    expect(await derivePrfSalt('user-2')).not.toEqual(salt)
  })
})

describe('enrollPasskeyPrf', () => {
  it('tworzy passkey i zwraca 32-bajtowy sekret PRF', async () => {
    const first = bytes(32, 7)
    const create = vi.fn(async (_options: CredentialCreationOptions) => credential({ first }))

    const result = await enrollPasskeyPrf(
      { userId: 'user-1', displayName: 'Jan Przykład', rpId: 'example.org', rpName: 'Ordynariat' },
      { credentials: credentials({ create }) },
    )

    expect(result.credentialId).toBe('AQID')
    expect(result.prfSecret).toEqual(first)
    const options = create.mock.calls[0]?.[0]
    expect(options?.publicKey?.pubKeyCredParams.map((param) => param.alg)).toEqual([-7, -257])
    expect(options?.publicKey?.authenticatorSelection).toMatchObject({
      residentKey: 'preferred',
      userVerification: 'required',
    })
    expect(options?.publicKey?.rp).toMatchObject({ id: 'example.org', name: 'Ordynariat' })
    expect(options?.publicKey?.extensions).toMatchObject({
      prf: { eval: { first: await derivePrfSalt('user-1') } },
    })
  })

  it('gdy create daje tylko prf.enabled, dobiera sekret przez get()', async () => {
    const first = bytes(32, 9)
    const get = vi.fn(async (_options: CredentialRequestOptions) => credential({ first }))
    const create = vi.fn(async () => credential({ enabled: true }))

    const result = await enrollPasskeyPrf(
      { userId: 'user-1', displayName: 'Jan' },
      { credentials: credentials({ create, get }) },
    )

    expect(get).toHaveBeenCalledOnce()
    expect(result.prfSecret).toEqual(first)
    const options = get.mock.calls[0]?.[0]
    expect(options?.publicKey?.allowCredentials?.[0]?.id).toEqual(new Uint8Array([1, 2, 3]))
  })

  it('rzuca prf_unavailable, gdy authenticator nie daje PRF', async () => {
    const create = vi.fn(async () => credential({ enabled: false }))

    await expect(
      enrollPasskeyPrf(
        { userId: 'user-1', displayName: 'Jan' },
        { credentials: credentials({ create }) },
      ),
    ).rejects.toMatchObject({ code: 'prf_unavailable' })
  })

  it('mapuje NotAllowedError na cancelled', async () => {
    const create = vi.fn(async () => {
      throw namedError('NotAllowedError')
    })

    const error = await enrollPasskeyPrf(
      { userId: 'user-1', displayName: 'Jan' },
      { credentials: credentials({ create }) },
    ).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(PasskeyPrfError)
    expect(error).toMatchObject({ code: 'cancelled' })
  })
})

describe('unlockWithPasskeyPrf', () => {
  it('zwraca deterministyczny 32-bajtowy sekret i przekazuje credentialId', async () => {
    const first = bytes(32, 5)
    const get = vi.fn(async (_options: CredentialRequestOptions) => credential({ first }))
    const env: PasskeyPrfEnv = { credentials: credentials({ get }) }

    const unlocked = await unlockWithPasskeyPrf({ userId: 'user-1', credentialId: 'AQID' }, env)
    const again = await unlockWithPasskeyPrf({ userId: 'user-1', credentialId: 'AQID' }, env)

    expect(unlocked).toEqual(first)
    expect(unlocked).toEqual(again)
    expect(unlocked).toHaveLength(32)
    const options = get.mock.calls[0]?.[0]
    expect(options?.publicKey?.allowCredentials).toEqual([
      { type: 'public-key', id: new Uint8Array([1, 2, 3]) },
    ])
    expect(options?.publicKey?.userVerification).toBe('required')
    expect(options?.publicKey?.extensions).toMatchObject({
      prf: { eval: { first: await derivePrfSalt('user-1') } },
    })
  })

  it('mapuje NotAllowedError na cancelled', async () => {
    const get = vi.fn(async () => {
      throw namedError('NotAllowedError')
    })

    const error = await unlockWithPasskeyPrf(
      { userId: 'user-1', credentialId: 'AQID' },
      { credentials: credentials({ get }) },
    ).catch((reason: unknown) => reason)

    expect(error).toBeInstanceOf(PasskeyPrfError)
    expect(error).toMatchObject({ code: 'cancelled' })
  })

  it('mapuje brak wyniku PRF na prf_unavailable', async () => {
    const get = vi.fn(async () => credential({ enabled: true }))

    await expect(
      unlockWithPasskeyPrf(
        { userId: 'user-1', credentialId: 'AQID' },
        { credentials: credentials({ get }) },
      ),
    ).rejects.toMatchObject({ code: 'prf_unavailable' })
  })

  it('rzuca unsupported bez credentials.get', async () => {
    await expect(
      unlockWithPasskeyPrf({ userId: 'user-1', credentialId: 'AQID' }, { credentials: {} }),
    ).rejects.toMatchObject({ code: 'unsupported' })
  })
})
