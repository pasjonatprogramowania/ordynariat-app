/**
 * E2E trybu „Msza” (issue #409) z prawdziwym workerem, modelem Whisper i m2m100.
 *
 * Test jest opcjonalny: wymaga pobrania ~600 MB modeli i uruchomienia z
 * `LIVE_TRANSLATION_E2E=1`, więc CI go pomija. Fake mikrofon Chromium czyta
 * 8-sekundowy fragment francuskiego czytania (syntetyczny głos, fikcyjna treść).
 */
import path from 'node:path'
import { expect, test } from '@playwright/test'

const wavPath = path.resolve(process.env.LIVE_TRANSLATION_WAV ?? 'tests/fixtures/live-mass/fr-lecture.wav')

test.describe('msza na żywo — offline', () => {
  test.use({
    launchOptions: {
      args: [
        '--use-fake-ui-for-media-stream',
        '--use-fake-device-for-media-stream',
        `--use-file-for-fake-audio-capture=${wavPath}`,
        '--autoplay-policy=no-user-gesture-required',
      ],
    },
  })

  test('tłumaczy francuskie czytanie na polskie napisy bez sieci', async ({ page, context }) => {
    test.skip(
      process.env.LIVE_TRANSLATION_E2E !== '1',
      'Uruchom z LIVE_TRANSLATION_E2E=1 po pobraniu modeli (test pobiera ~600 MB).',
    )
    test.setTimeout(30 * 60 * 1000)

    await page.goto('/msza')
    const download = page.getByTestId('live-mass-download-btn')
    if (await download.isVisible()) {
      await download.click()
      await expect(page.getByTestId('live-mass-start-btn')).toBeVisible({ timeout: 20 * 60 * 1000 })
    }

    // Samolot: od tego momentu żaden request nie może wyjść z przeglądarki.
    await context.setOffline(true)
    await page.getByTestId('live-mass-start-btn').click()
    await expect(page.getByTestId('live-mass-state')).toContainText('Nasłuchuję', {
      timeout: 2 * 60 * 1000,
    })

    const subtitle = page.getByTestId('live-mass-subtitle').first()
    await expect(subtitle).toBeVisible({ timeout: 5 * 60 * 1000 })
    await expect(subtitle).toContainText(/Jesz?e|Pan|duch|różdżk/i)
    await expect(page.getByTestId('live-mass-latency')).toBeVisible({ timeout: 60 * 1000 })
  })
})
