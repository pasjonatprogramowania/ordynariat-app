/**
 * Odblokowanie klucza czatu E2E passkeyem (WebAuthn Level 3, rozszerzenie PRF) - #726.
 * PRF daje deterministyczny sekret 32 bajtów: ten sam passkey i ta sama sól dają ten sam
 * wynik, więc można nim opakować klucz czatu i odtworzyć go po zalogowaniu.
 * Zero zależności - `@simplewebauthn/browser` świadomie nie opakowuje PRF.
 */

const PRF_SALT_PREFIX = 'ordynariat-chat-prf-salt-v1|'
const PRF_SECRET_BYTES = 32
const CHALLENGE_BYTES = 32
const DEFAULT_RP_NAME = 'Ordynariat'
const CREDENTIAL_TIMEOUT_MS = 60_000

export type PasskeyPrfErrorCode = 'unsupported' | 'cancelled' | 'prf_unavailable' | 'failed'

/** Błąd operacji passkey z kodem rozpoznawalnym przez UI. */
export class PasskeyPrfError extends Error {
  readonly code: PasskeyPrfErrorCode

  constructor(code: PasskeyPrfErrorCode, message: string, options?: ErrorOptions) {
    super(message, options)
    this.name = 'PasskeyPrfError'
    this.code = code
  }
}

/** Minimum z `Credential`, które czyta PRF. */
export interface PasskeyCredential {
  id?: string
  rawId?: ArrayBuffer
  getClientExtensionResults?: () => unknown
}

/** Minimum z `CredentialsContainer`, wstrzykiwane w testach. */
export interface PasskeyCredentials {
  create?: (options: CredentialCreationOptions) => Promise<PasskeyCredential | null>
  get?: (options: CredentialRequestOptions) => Promise<PasskeyCredential | null>
}

/** Minimum z `PublicKeyCredential`, wstrzykiwane w testach. */
export interface PasskeyPublicKeyCredential {
  getClientCapabilities?: () => Promise<Record<string, unknown>>
  isUserVerifyingPlatformAuthenticatorAvailable?: () => Promise<boolean>
}

/** Wstrzykiwalne środowisko WebAuthn; podane `env` zastępuje środowisko globalne. */
export interface PasskeyPrfEnv {
  publicKeyCredential?: PasskeyPublicKeyCredential | undefined
  credentials?: PasskeyCredentials | undefined
}

const globalEnv = (): PasskeyPrfEnv => ({
  publicKeyCredential: typeof PublicKeyCredential === 'undefined' ? undefined : PublicKeyCredential,
  credentials: typeof navigator === 'undefined' ? undefined : navigator.credentials,
})

const resolveEnv = (env?: PasskeyPrfEnv): PasskeyPrfEnv => env ?? globalEnv()

const toBase64Url = (bytes: Uint8Array): string => {
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** Dekoduje base64url do bajtów - bez zależności. */
const fromBase64Url = (value: string): Uint8Array<ArrayBuffer> => {
  const normalized = value.replace(/-/g, '+').replace(/_/g, '/')
  const padded = normalized.padEnd(normalized.length + ((4 - (normalized.length % 4)) % 4), '=')
  const binary = atob(padded)
  const bytes = new Uint8Array(new ArrayBuffer(binary.length))
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i)
  return bytes
}

const randomBytes = (length: number): Uint8Array<ArrayBuffer> => {
  const bytes = new Uint8Array(new ArrayBuffer(length))
  globalThis.crypto.getRandomValues(bytes)
  return bytes
}

/** Deterministyczna sól PRF użytkownika: SHA-256(prefiks + userId), 32 bajty. */
export const derivePrfSalt = async (userId: string): Promise<Uint8Array<ArrayBuffer>> => {
  const data = new TextEncoder().encode(`${PRF_SALT_PREFIX}${userId}`)
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data)
  return new Uint8Array(digest)
}

/** lib.dom nie deklaruje jeszcze `prf` (WebAuthn Level 3) - dokładamy je bez `any`. */
const prfExtensions = (salt: Uint8Array): AuthenticationExtensionsClientInputs => {
  const extensions: AuthenticationExtensionsClientInputs = {}
  Object.assign(extensions, { prf: { eval: { first: salt } } })
  return extensions
}

const mapCredentialError = (error: unknown): PasskeyPrfError => {
  if (error instanceof PasskeyPrfError) return error
  const name = error instanceof Error ? error.name : ''
  if (name === 'NotAllowedError' || name === 'AbortError') {
    return new PasskeyPrfError('cancelled', 'Passkey anulowany przez użytkownika.', { cause: error })
  }
  return new PasskeyPrfError('failed', 'Operacja passkey nie powiodła się.', { cause: error })
}

const toPrfSecret = (value: unknown): Uint8Array<ArrayBuffer> | null => {
  if (value instanceof Uint8Array) {
    return value.byteLength === PRF_SECRET_BYTES ? new Uint8Array(value) : null
  }
  if (value instanceof ArrayBuffer) {
    return value.byteLength === PRF_SECRET_BYTES ? new Uint8Array(value) : null
  }
  return null
}

/** Czyta `prf` z wyników rozszerzeń bez rzutowania typów z lib.dom. */
const readPrf = (
  credential: PasskeyCredential,
): { enabled: boolean; secret: Uint8Array<ArrayBuffer> | null } => {
  const extensions = credential.getClientExtensionResults?.()
  const prf = extensions && typeof extensions === 'object' ? Reflect.get(extensions, 'prf') : undefined
  if (!prf || typeof prf !== 'object') return { enabled: false, secret: null }
  const results = Reflect.get(prf, 'results')
  const first = results && typeof results === 'object' ? Reflect.get(results, 'first') : undefined
  return { enabled: Reflect.get(prf, 'enabled') === true, secret: toPrfSecret(first) }
}

const hasPrfCapability = (capabilities: Record<string, unknown>): boolean => {
  const extensions = capabilities.extensions
  if (Array.isArray(extensions) && extensions.includes('prf')) return true
  if (extensions !== null && typeof extensions === 'object' && Reflect.get(extensions, 'prf') === true) {
    return true
  }
  return capabilities.prf === true
}

/** Czy przeglądarka i authenticator mogą w ogóle użyć PRF. */
export const isPasskeyPrfSupported = async (env?: PasskeyPrfEnv): Promise<boolean> => {
  const { publicKeyCredential, credentials } = resolveEnv(env)
  if (!publicKeyCredential || !credentials?.create || !credentials.get) return false
  try {
    if (typeof publicKeyCredential.getClientCapabilities === 'function') {
      const capabilities = await publicKeyCredential.getClientCapabilities()
      return hasPrfCapability(capabilities)
    }
    if (typeof publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable === 'function') {
      return await publicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()
    }
    return false
  } catch {
    return false
  }
}

export interface EnrollPasskeyPrfInput {
  userId: string
  displayName: string
  rpId?: string
  rpName?: string
}

export interface EnrollPasskeyPrfResult {
  credentialId: string
  prfSecret: Uint8Array<ArrayBuffer>
}

export interface UnlockPasskeyPrfInput {
  userId: string
  credentialId: string
  rpId?: string
}

/** Tworzy passkey z PRF i zwraca jego identyfikator oraz sekret do opakowania klucza. */
export const enrollPasskeyPrf = async (
  input: EnrollPasskeyPrfInput,
  env?: PasskeyPrfEnv,
): Promise<EnrollPasskeyPrfResult> => {
  const { credentials } = resolveEnv(env)
  if (!credentials?.create) throw new PasskeyPrfError('unsupported', 'WebAuthn nie jest dostępne.')

  const salt = await derivePrfSalt(input.userId)
  const rp: PublicKeyCredentialRpEntity = {
    name: input.rpName ?? DEFAULT_RP_NAME,
    id: input.rpId,
  }
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge: randomBytes(CHALLENGE_BYTES),
    rp,
    user: {
      id: new TextEncoder().encode(input.userId),
      name: input.userId,
      displayName: input.displayName,
    },
    pubKeyCredParams: [
      { type: 'public-key', alg: -7 }, // ES256
      { type: 'public-key', alg: -257 }, // RS256
    ],
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'required' },
    timeout: CREDENTIAL_TIMEOUT_MS,
  }

  let credential: PasskeyCredential | null
  try {
    credential = await credentials.create({
      publicKey: { ...publicKey, extensions: prfExtensions(salt) },
    })
  } catch (error) {
    throw mapCredentialError(error)
  }
  if (!credential) throw new PasskeyPrfError('failed', 'Brak odpowiedzi authenticatora.')

  const credentialId = credential.rawId
    ? toBase64Url(new Uint8Array(credential.rawId))
    : credential.id
  if (!credentialId) throw new PasskeyPrfError('failed', 'Brak identyfikatora passkeya.')

  const prf = readPrf(credential)
  if (prf.secret) return { credentialId, prfSecret: prf.secret }

  // Część przeglądarek zwraca wynik PRF dopiero przy `get()` - jedna próba odblokowania.
  if (prf.enabled) {
    try {
      const prfSecret = await unlockWithPasskeyPrf(
        { userId: input.userId, credentialId, rpId: input.rpId },
        env,
      )
      return { credentialId, prfSecret }
    } catch (error) {
      if (error instanceof PasskeyPrfError && error.code === 'cancelled') throw error
      throw new PasskeyPrfError('prf_unavailable', 'Authenticator nie zwrócił wyniku PRF.', {
        cause: error,
      })
    }
  }
  throw new PasskeyPrfError('prf_unavailable', 'Authenticator nie obsługuje PRF.')
}

/** Odtwarza sekret PRF dla istniejącego passkeya (ten sam co przy zapisie). */
export const unlockWithPasskeyPrf = async (
  input: UnlockPasskeyPrfInput,
  env?: PasskeyPrfEnv,
): Promise<Uint8Array<ArrayBuffer>> => {
  const { credentials } = resolveEnv(env)
  if (!credentials?.get) throw new PasskeyPrfError('unsupported', 'WebAuthn nie jest dostępne.')

  const salt = await derivePrfSalt(input.userId)
  const publicKey: PublicKeyCredentialRequestOptions = {
    challenge: randomBytes(CHALLENGE_BYTES),
    allowCredentials: [{ type: 'public-key', id: fromBase64Url(input.credentialId) }],
    userVerification: 'required',
    timeout: CREDENTIAL_TIMEOUT_MS,
  }

  let credential: PasskeyCredential | null
  try {
    credential = await credentials.get({ publicKey: { ...publicKey, extensions: prfExtensions(salt) } })
  } catch (error) {
    throw mapCredentialError(error)
  }
  if (!credential) throw new PasskeyPrfError('failed', 'Brak odpowiedzi authenticatora.')

  const prf = readPrf(credential)
  if (!prf.secret) throw new PasskeyPrfError('prf_unavailable', 'Authenticator nie zwrócił wyniku PRF.')
  return prf.secret
}
