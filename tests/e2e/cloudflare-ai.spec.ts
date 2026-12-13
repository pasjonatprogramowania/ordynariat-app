/**
 * Cloudflare Workers AI (ADR-0080, #481, #482, #486) — deterministyczne E2E z makietowanymi endpointami proxy:
 * 1) Asystent: domyślnie lokalny -> zgoda ZDR -> odpowiedź -> 429 fallback.
 * 2) Msza na żywo: Cloudflare domyślny dla zalogowanego online, wybór rozmiaru Whispera bez auto-pobierania.
 * 3) Tłumacz dokumentów: Cloudflare domyślny -> zgoda ZDR -> tłumaczenie tekstu -> 429 fallback na tryb lokalny.
 * 4) Brak surowego tokena lub api.cloudflare.com w żądaniach z przeglądarki.
 */
import { expect, test } from '@playwright/test'
import { loginAs, uniqueEmail } from './helpers/auth'

// Blokujemy Service Workera, aby page.route() deterministycznie przechwytywał /api/* w buildzie produkcyjnym.
test.use({ serviceWorkers: 'block' })

const STATUS_URL = '**/api/ordynariat/ai/cloudflare/status'
const CHAT_URL = '**/api/ordynariat/ai/cloudflare/chat'
const OCR_URL = '**/api/ordynariat/ai/cloudflare/ocr'

test('Cloudflare AI: asystent, msza na żywo i tłumacz z fallbackiem oraz bez wycieku klucza', async ({
  page,
}) => {
  const directCloudflareRequests: string[] = []
  page.on('request', (req) => {
    if (req.url().includes('api.cloudflare.com')) {
      directCloudflareRequests.push(req.url())
    }
  })

  await page.route(STATUS_URL, async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        configured: true,
        enabled: true,
        chatModel: '@cf/google/gemma-4-26b-a4b-it',
        sttModel: '@cf/openai/whisper-large-v3-turbo',
        ocrModel: '@cf/google/gemma-4-26b-a4b-it',
      }),
    })
  })

  let chatCalls = 0
  await page.route(CHAT_URL, async (route) => {
    chatCalls += 1
    if (chatCalls === 1) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          text: 'Apel jasnogórski jest o 21:00.',
          model: '@cf/google/gemma-4-26b-a4b-it',
        }),
      })
      return
    }
    await route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'cloudflare.rateLimited' }),
    })
  })

  let ocrCalls = 0
  await page.route(OCR_URL, async (route) => {
    ocrCalls += 1
    if (ocrCalls === 1) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          extractedText: 'Bonjour pèlerin',
          translatedText: 'Dzień dobry pielgrzymie',
          model: '@cf/meta/llama-3.1-8b-instruct-fp8-fast',
        }),
      })
      return
    }
    await route.fulfill({
      status: 429,
      contentType: 'application/json',
      body: JSON.stringify({ error: 'cloudflare.rateLimited' }),
    })
  })

  await loginAs(page, uniqueEmail('e2e-cf'))

  // 1. Asystent: zgoda ZDR -> odpowiedź -> 429 fallback
  await page.goto('/asystent')
  await page.getByTestId('assistant-provider').click()
  await page.getByTestId('assistant-use-cloudflare').click()
  await expect(page.getByTestId('assistant-cf-consent-warning')).toContainText('Zero Data Retention')
  await page.getByTestId('assistant-cf-consent-checkbox').click()
  await page.getByTestId('assistant-cf-enable-btn').click()
  await expect(page.getByTestId('assistant-provider')).toContainText('Cloudflare AI')

  await page.getByTestId('assistant-input').fill('O której jest apel?')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-msg-reply')).toContainText('Apel jasnogórski jest o 21:00.')

  await page.getByTestId('assistant-input').fill('Test limitu 429')
  await page.getByTestId('assistant-send').click()
  await expect(page.getByTestId('assistant-cf-fallback-banner')).toBeVisible()
  await page.getByTestId('assistant-fallback-local-btn').click()

  // 2. Msza na żywo: domyślnie Cloudflare dla zalogowanego + wybór rozmiaru lokalnego Whispera
  await page.goto('/msza')
  await expect(page.getByTestId('live-provider-badge')).toContainText('Cloudflare')
  await expect(page.getByTestId('live-cf-zdr-notice')).toContainText('Zero Data Retention')
  await page.getByTestId('live-mass-models-toggle').click()
  await expect(page.getByTestId('live-stt-size-select')).toBeVisible()

  // 3. Tłumacz dokumentów: domyślnie Cloudflare -> zgoda -> tłumaczenie -> 429 fallback
  await page.goto('/tlumacz')
  await expect(page.getByTestId('translator-provider-badge')).toContainText('Cloudflare')
  await page.getByTestId('translator-cf-consent-checkbox').click()
  await page.getByTestId('translator-text-input').fill('Bonjour pèlerin')
  await page.getByTestId('translator-run-btn').click()
  await expect(page.getByTestId('translator-output')).toContainText('Dzień dobry pielgrzymie')

  await page.getByTestId('translator-text-input').fill('Merci beaucoup')
  await page.getByTestId('translator-run-btn').click()
  await expect(page.getByTestId('translator-fallback-banner')).toBeVisible()
  await expect(page.getByTestId('translator-provider-badge')).toContainText('Lokalnie')

  expect(directCloudflareRequests).toEqual([])
})
