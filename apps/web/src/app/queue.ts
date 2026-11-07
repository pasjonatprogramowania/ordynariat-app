/**
 * Kolejka zapisów offline aplikacji pielgrzyma - jedno miejsce, w którym
 * operacje z kolejki trafiają do repozytoriów z nagłówkiem idempotencji.
 */
import { createWriteQueue, fail, ok, toAppError, type QueuedWrite } from '@ordynariat/api-client'
import {
  participantEditSchema,
  registrationFormSchema,
  toRawParticipant,
  toRawParticipantEdit,
  type Result,
} from '@ordynariat/shared'
import { sessionClient, useSessionStore } from '@/stores/session'

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

const invalid = (message: string): Result<never> => fail({ kind: 'validation', message, retryable: false })

const send = async (write: QueuedWrite): Promise<Result<unknown>> => {
  const { userId } = useSessionStore()
  const client = sessionClient
  const headers = { 'X-Idempotency-Key': write.idempotencyKey }

  try {
    if (write.kind === 'participant.update') {
      if (!isRecord(write.payload) || typeof write.payload.id !== 'string') {
        return invalid('Nieprawidłowe dane operacji w kolejce.')
      }
      const patch = participantEditSchema.safeParse(write.payload.patch ?? {})
      if (!patch.success) return invalid('Nieprawidłowe dane do zapisu.')
      return ok(
        await client.update('participants', write.payload.id, toRawParticipantEdit(patch.data), { headers }),
      )
    }

    const registration = registrationFormSchema.safeParse(write.payload)
    if (!registration.success) return invalid('Nieprawidłowe dane zapisu na pielgrzymkę.')
    // Wersja zgód nie jest częścią formularza, ale musi przetrwać kolejkę.
    const consentVersion =
      isRecord(write.payload) && typeof write.payload.consentVersion === 'string'
        ? write.payload.consentVersion
        : undefined
    return ok(
      await client.create(
        'participants',
        toRawParticipant({ ...registration.data, consentVersion, userId: userId ?? undefined }),
        {
          headers,
        },
      ),
    )
  } catch (error) {
    return fail(toAppError(error))
  }
}

export const writeQueue = createWriteQueue(send)

/**
 * Bramka startu (A-04): kolejka nie może wysłać zapisu przed
 * `session.restore()`, bo request poleciałby bez `Authorization`.
 * `initAppData` woła `markSessionReady()` zaraz po odtworzeniu sesji.
 */
let sessionReady = false

export const markSessionReady = (): void => {
  sessionReady = true
}

export const isSessionReady = (): boolean => sessionReady
