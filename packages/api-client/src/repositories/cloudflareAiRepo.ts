/**
 * Repozytorium serwerowego proxy Cloudflare Workers AI (ADR-0080, #481, #482).
 * Klucz API nigdy nie trafia do klienta — repozytorium wywołuje wyłącznie endpointy PocketBase.
 */
import {
  cloudflareAdminConfigSchema,
  cloudflareAiStatusSchema,
  cloudflareChatResponseSchema,
  cloudflareOcrResponseSchema,
  cloudflareTranscribeResponseSchema,
  type CloudflareAdminConfig,
  type CloudflareAdminConfigUpdate,
  type CloudflareAiStatus,
  type CloudflareChatResponse,
  type CloudflareOcrResponse,
  type CloudflareTranscribeResponse,
  type Result,
} from '@ordynariat/shared'
import type { PocketBaseClient } from '../client.js'
import { fail, ok, toAppError } from '../result.js'

const AI_TIMEOUT_MS = 25_000

const invalidResponse = (message: string) => fail({ kind: 'unknown', message, retryable: false })

export interface CloudflareChatRequest {
  messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>
  maxTokens?: number
}

export interface CloudflareTranscribeRequest {
  audioBase64: string
  sourceLang: string
  targetLang: string
}

export interface CloudflareOcrRequest {
  imageBase64?: string
  mimeType?: string
  text?: string
  sourceLang: string
  targetLang: string
}

export class CloudflareAiRepository {
  constructor(private readonly client: PocketBaseClient) {}

  async getStatus(): Promise<Result<CloudflareAiStatus>> {
    try {
      const raw = await this.client.get<unknown>('/api/ordynariat/ai/cloudflare/status')
      const parsed = cloudflareAiStatusSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa odpowiedź statusu Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async getAdminConfig(): Promise<Result<CloudflareAdminConfig>> {
    try {
      const raw = await this.client.get<unknown>('/api/ordynariat/admin/cloudflare-ai')
      const parsed = cloudflareAdminConfigSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa konfiguracja Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async updateAdminConfig(input: CloudflareAdminConfigUpdate): Promise<Result<CloudflareAdminConfig>> {
    try {
      const raw = await this.client.put<unknown>('/api/ordynariat/admin/cloudflare-ai', input)
      const parsed = cloudflareAdminConfigSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa odpowiedź zapisu Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async chat(input: CloudflareChatRequest, signal?: AbortSignal): Promise<Result<CloudflareChatResponse>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/ai/cloudflare/chat', input, {
        timeout: AI_TIMEOUT_MS,
        signal,
      })
      const parsed = cloudflareChatResponseSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa odpowiedź modelu Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async transcribe(
    input: CloudflareTranscribeRequest,
    signal?: AbortSignal,
  ): Promise<Result<CloudflareTranscribeResponse>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/ai/cloudflare/transcribe', input, {
        timeout: AI_TIMEOUT_MS,
        signal,
      })
      const parsed = cloudflareTranscribeResponseSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa odpowiedź transkrypcji Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }

  async ocr(input: CloudflareOcrRequest, signal?: AbortSignal): Promise<Result<CloudflareOcrResponse>> {
    try {
      const raw = await this.client.post<unknown>('/api/ordynariat/ai/cloudflare/ocr', input, {
        timeout: AI_TIMEOUT_MS,
        signal,
      })
      const parsed = cloudflareOcrResponseSchema.safeParse(raw)
      if (!parsed.success) return invalidResponse('Nieprawidłowa odpowiedź OCR Cloudflare.')
      return ok(parsed.data)
    } catch (error) {
      return fail(toAppError(error))
    }
  }
}
