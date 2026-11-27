// Dokumenty: podgląd PDF w oknie i jasne etykiety w trybie ciemnym.
import { expect, test, type Page } from '@playwright/test'

/**
 * Widok wymaga sesji i dokumentów z API (ADR-0028) - mockujemy je na poziomie
 * tras, żeby scenariusz nie zależał od seeda ani działającego PocketBase.
 * Podgląd i druk działają tylko dla PDF (reszta to linki do pobrania).
 */
const PILGRIMAGE = {
  id: 'p1',
  name: 'Pielgrzymka testowa',
  slug: 'pielgrzymka-testowa',
  edition: 2026,
  start_date: '2026-08-15 06:00:00.000Z',
  end_date: '2026-08-20 18:00:00.000Z',
  status: 'published',
  enrollment_open: true,
  collect_pesel: false,
  retention_months: 12,
}

const DOC = {
  id: 'doc1',
  pilgrimage: 'p1',
  name: 'Nasza służba 12/2025',
  description: 'Numer grudniowy.',
  file_url: '/documents/NASZA_SLUZBA_12_2025.pdf',
  sort_order: 0,
  is_published: true,
}

const json = (data: unknown) => ({
  status: 200,
  contentType: 'application/json',
  body: JSON.stringify(data),
})

const list = (items: unknown[]) =>
  json({ page: 1, perPage: 50, totalItems: items.length, totalPages: 1, items })

const MOCK_USER_RECORD = {
  id: 'u1',
  email: 'test@example.com',
  role: 'user',
  verified: true,
  consent_marketing: false,
}

/** Sesja + API pod widok dokumentów (bez zależności od seeda). */
const mockDocumentsApi = async (page: Page): Promise<void> => {
  const payload = Buffer.from(
    JSON.stringify({ id: 'u1', role: 'user', exp: Math.floor(Date.now() / 1000) + 30 * 86_400 }),
  ).toString('base64')
  const token = `x.${payload}.y`

  await page.addInitScript((authToken: string) => {
    localStorage.setItem('ordynariat:web:token', authToken)
    localStorage.setItem(
      'ordynariat:web:user',
      JSON.stringify({ id: 'u1', email: 'test@example.com', role: 'user', consentMarketing: false }),
    )
  }, token)

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname
    if (path === '/api/collections/users/auth-refresh') {
      return route.fulfill(json({ token, record: MOCK_USER_RECORD }))
    }
    if (path === '/api/collections/users/records/u1') {
      return route.fulfill(json(MOCK_USER_RECORD))
    }
    if (path === '/api/collections/pilgrimages/records') {
      return route.fulfill(list([PILGRIMAGE]))
    }
    if (path === '/api/collections/pilgrimage_documents/records') {
      return route.fulfill(list([DOC]))
    }
    if (path.startsWith('/api/collections/')) {
      return route.fulfill(list([]))
    }
    return route.fulfill(json({}))
  })
}

test.describe('Dokumenty', () => {
  test('PDF może być osadzony w podglądzie (same-origin)', async ({ request }) => {
    const response = await request.head('/documents/NASZA_SLUZBA_12_2025.pdf')
    expect(response.ok()).toBe(true)
    expect(response.headers()['x-frame-options']).toBe('SAMEORIGIN')
    expect(response.headers()['content-security-policy']).toContain("frame-ancestors 'self'")
  })

  test('PDF ma podgląd i link drukowania', async ({ page }) => {
    await mockDocumentsApi(page)
    await page.goto('/dokumenty')

    const preview = page.getByRole('button', { name: /Podgląd: Nasza służba 12\/2025/ })
    await expect(preview).toBeVisible()
    await preview.click()

    const frame = page.locator('iframe[title="Nasza służba 12/2025"]')
    await expect(frame).toBeVisible()
    await expect(frame).toHaveAttribute('src', /documents\/NASZA_SLUZBA_12_2025\.pdf/)

    // Druk otwiera PDF w nowej karcie (href) - weryfikujemy sam link.
    const printLink = page
      .locator('.utd-doc-preview')
      .getByRole('link', { name: /Drukuj: Nasza służba 12\/2025/ })
    await expect(printLink).toHaveAttribute('href', /documents\/NASZA_SLUZBA_12_2025\.pdf/)
  })

  test('przyciski mają jasny napis w trybie ciemnym', async ({ page }) => {
    await mockDocumentsApi(page)
    await page.goto('/dokumenty')

    const preview = page.getByRole('button', { name: /Podgląd: Nasza służba 12\/2025/ })
    await expect(preview).toBeVisible()
    await page.evaluate(() => document.body.classList.add('body--dark'))

    const color = await preview.evaluate((element) => getComputedStyle(element).color)

    expect(color).toBe('rgb(242, 242, 245)')
  })

  test('renderuje pliki wieloformatowe (DOCX, PNG, MP3, MP4) oraz linki zewnętrzne', async ({ page }) => {
    await mockDocumentsApi(page)
    await page.route('**/api/collections/pilgrimage_documents/records**', async (route) => {
      return route.fulfill(
        list([
          DOC,
          {
            id: 'doc-docx',
            pilgrimage: 'p1',
            name: 'Informator DOCX',
            file_url: 'https://example.com/informator.docx',
            sort_order: 1,
            is_published: true,
          },
          {
            id: 'doc-png',
            pilgrimage: 'p1',
            name: 'Plan obozu PNG',
            file_url: 'https://example.com/plan-obozu.png',
            sort_order: 2,
            is_published: true,
          },
          {
            id: 'doc-mp3',
            pilgrimage: 'p1',
            name: 'Nagranie konferencji MP3',
            file_url: 'https://example.com/konferencja.mp3',
            sort_order: 3,
            is_published: true,
          },
          {
            id: 'doc-mp4',
            pilgrimage: 'p1',
            name: 'Nagranie wideo MP4',
            file_url: 'https://example.com/instrukcja.mp4',
            sort_order: 4,
            is_published: true,
          },
          {
            id: 'doc-link',
            pilgrimage: 'p1',
            name: 'Rejestracja online',
            file_url: 'https://example.org/zapisy',
            sort_order: 5,
            is_published: true,
          },
        ]),
      )
    })

    await page.goto('/dokumenty')
    await expect(page.getByTestId('document-image-thumb')).toBeVisible()
    await expect(page.getByTestId('document-audio-player')).toBeVisible()
    await expect(page.getByTestId('document-video-player')).toBeVisible()
    await expect(page.getByTestId('document-open-link')).toHaveAttribute('href', 'https://example.org/zapisy')
    await expect(page.locator('a[href="https://example.com/informator.docx"]')).toBeVisible()
  })
})
