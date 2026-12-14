// Wizualne ustawianie kolejności w panelu organizatora (#500):
// hybryda przeciągania + strzałek góra/dół (desktop i telefon 360x640),
// brak pola numerycznego „Kolejność” w formularzach, trwałość po odświeżeniu.
import { expect, test, type APIRequestContext, type Page } from '@playwright/test'
import { apiLogin, type TestSession } from './helpers/auth'

const ADMIN_EMAIL = process.env.E2E_ADMIN_EMAIL ?? ''
const SUFFIX = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
const LINK_A_DESC = `E2E link A ${SUFFIX}`
const LINK_B_DESC = `E2E link B ${SUFFIX}`
const SONG_A_TITLE = `000 E2E Pieśń A ${SUFFIX}`
const SONG_B_TITLE = `000 E2E Pieśń B ${SUFFIX}`

interface Pilgrimage {
  id: string
  name: string
}

let admin: TestSession
let pilgrimage: Pilgrimage
let linkAId = ''
let linkBId = ''
let songAId = ''
let songBId = ''

const createRecord = async (
  request: APIRequestContext,
  headers: Record<string, string>,
  collection: string,
  data: Record<string, unknown>,
): Promise<string> => {
  const response = await request.post(`/api/collections/${collection}/records`, { headers, data })
  if (!response.ok()) throw new Error(`${collection}: ${response.status()} ${await response.text()}`)
  return ((await response.json()) as { id: string }).id
}

const seedAdminSession = async (page: Page): Promise<void> => {
  await page.addInitScript(
    ([token, user, pilgrim]) => {
      localStorage.setItem('ordynariat:admin:token', token)
      localStorage.setItem('ordynariat:admin:user', user)
      localStorage.setItem('ordynariat:admin:pilgrimage', pilgrim)
    },
    [
      admin.token,
      JSON.stringify(admin.user),
      JSON.stringify({ id: pilgrimage.id, name: pilgrimage.name, selectedAt: new Date().toISOString() }),
    ] as const,
  )
}

test.describe.serial('Panel organizatora: wizualna kolejność (#500)', () => {
  test.beforeAll(async ({ request }) => {
    test.skip(!ADMIN_EMAIL, 'ustaw E2E_ADMIN_EMAIL (konto z rolą admin)')
    test.setTimeout(180_000)

    admin = await apiLogin(request, ADMIN_EMAIL)
    const headers = { Authorization: admin.token }
    const list = await request.get('/api/collections/pilgrimages/records?perPage=1', { headers })
    const first = ((await list.json()) as { items: Pilgrimage[] }).items[0]
    if (!first) throw new Error('stos E2E nie ma pielgrzymki (seed)')
    pilgrimage = { id: first.id, name: first.name }

    linkAId = await createRecord(request, headers, 'drive_links', {
      pilgrimage: pilgrimage.id,
      description: LINK_A_DESC,
      url: `https://drive.google.com/drive/folders/a-${SUFFIX}`,
      groups: [],
      sort_order: 9001,
    })
    linkBId = await createRecord(request, headers, 'drive_links', {
      pilgrimage: pilgrimage.id,
      description: LINK_B_DESC,
      url: `https://drive.google.com/drive/folders/b-${SUFFIX}`,
      groups: [],
      sort_order: 9002,
    })

    songAId = await createRecord(request, headers, 'songs', {
      pilgrimage: pilgrimage.id,
      slug: `e2e-song-a-${SUFFIX}`,
      title: SONG_A_TITLE,
      category: 'Pielgrzymkowe',
      tags: [],
      lines: [{ text: 'Zwrotka A', chords: '' }],
      is_published: false,
      sort_order: -100,
      license_status: 'unknown',
    })
    songBId = await createRecord(request, headers, 'songs', {
      pilgrimage: pilgrimage.id,
      slug: `e2e-song-b-${SUFFIX}`,
      title: SONG_B_TITLE,
      category: 'Pielgrzymkowe',
      tags: [],
      lines: [{ text: 'Zwrotka B', chords: '' }],
      is_published: false,
      sort_order: -99,
      license_status: 'unknown',
    })
  })

  test.afterAll(async ({ request }) => {
    if (!admin) return
    const headers = { Authorization: admin.token }
    for (const [collection, id] of [
      ['drive_links', linkAId],
      ['drive_links', linkBId],
      ['songs', songAId],
      ['songs', songBId],
    ] as const) {
      if (id)
        await request
          .delete(`/api/collections/${collection}/records/${id}`, { headers })
          .catch(() => undefined)
    }
  })

  test.skip(({ browserName }) => browserName !== 'chromium', 'dane stosu przygotowane tylko dla Chromium')

  test('formularz nie ma inputu numerycznego Kolejność, a lista inline zapamiętuje przesunięcie strzałką', async ({
    page,
  }) => {
    await seedAdminSession(page)
    await page.goto('/admin/dysk')

    await page.getByTestId('drive-admin-add').click()
    await expect(page.getByTestId('drive-form')).toBeVisible()
    await expect(page.getByLabel(/Kolejność/)).toHaveCount(0)
    await page.getByRole('button', { name: 'Anuluj' }).click()

    const handleBox = await page.getByTestId(`drive-admin-reorder-handle-${linkAId}`).boundingBox()
    const upBtn = page.getByTestId(`drive-admin-reorder-up-${linkBId}`)
    const upBox = await upBtn.boundingBox()
    expect(handleBox && handleBox.width >= 44 && handleBox.height >= 44).toBe(true)
    expect(upBox && upBox.width >= 44 && upBox.height >= 44).toBe(true)

    const orderOfLinks = async () =>
      page.getByTestId('drive-admin-row').evaluateAll(
        (els, [a, b]) => {
          const texts = els.map((el) => el.textContent ?? '')
          return {
            idxA: texts.findIndex((text) => text.includes(a)),
            idxB: texts.findIndex((text) => text.includes(b)),
          }
        },
        [LINK_A_DESC, LINK_B_DESC] as const,
      )

    const before = await orderOfLinks()
    expect(before.idxA).toBeGreaterThanOrEqual(0)
    expect(before.idxB).toBeGreaterThan(before.idxA)

    const handleA = page.getByTestId(`drive-admin-reorder-handle-${linkAId}`)
    for (let step = 0; step < 5; step += 1) {
      await upBtn.scrollIntoViewIfNeeded()
      await upBtn.click()
      await expect(page.getByText('Kolejność zapisana.').first()).toBeVisible({ timeout: 15_000 })
      await expect(handleA).toBeEnabled({ timeout: 15_000 })
      const current = await orderOfLinks()
      if (current.idxB >= 0 && current.idxB < current.idxA) break
    }

    await page.reload()
    await expect(page.getByTestId('drive-admin-row').first()).toBeVisible()
    const afterReload = await orderOfLinks()
    expect(afterReload.idxB).toBeGreaterThanOrEqual(0)
    expect(afterReload.idxA).toBeGreaterThan(afterReload.idxB)
  })

  test('mobile 360x640: przeciągnięcie na liście inline + dialog kolejności w pieśniach bez poziomego scrolla', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 640 })
    await seedAdminSession(page)
    await page.goto('/admin/dysk')

    const handleA = page.getByTestId(`drive-admin-reorder-handle-${linkAId}`)
    const handleB = page.getByTestId(`drive-admin-reorder-handle-${linkBId}`)
    await expect(handleA).toBeVisible()
    await expect(handleB).toBeVisible()

    const noHorizontalOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    )
    expect(noHorizontalOverflow).toBe(true)

    await handleA.scrollIntoViewIfNeeded()
    await handleB.scrollIntoViewIfNeeded()
    const boxA = await handleA.boundingBox()
    const boxB = await handleB.boundingBox()
    if (!boxA || !boxB) throw new Error('brak uchwytów przeciągania')

    const startY = boxB.y + boxB.height / 2
    const targetY = boxB.y < boxA.y ? boxA.y + boxA.height / 2 + 16 : boxA.y + boxA.height / 2 - 16
    await page.mouse.move(boxB.x + boxB.width / 2, startY)
    await page.mouse.down()
    await page.mouse.move(boxA.x + boxA.width / 2, targetY, { steps: 10 })
    await page.mouse.up()
    await expect(page.getByText('Kolejność zapisana.').first()).toBeVisible({ timeout: 15_000 })
    await expect(handleA).toBeEnabled({ timeout: 15_000 })

    await page.goto('/admin/piesni')
    await expect(page.getByText(SONG_A_TITLE)).toBeVisible()

    await page.getByTestId('admin-songs-reorder-open').click()
    await expect(page.getByTestId('reorder-dialog')).toBeVisible()

    const dialogUpBtn = page.getByTestId(`reorder-dialog-up-${songBId}`)
    await expect(dialogUpBtn).toBeVisible({ timeout: 15_000 })

    const dialogOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    )
    expect(dialogOverflow).toBe(true)

    await dialogUpBtn.scrollIntoViewIfNeeded()
    const dialogUpBox = await dialogUpBtn.boundingBox()
    expect(dialogUpBox && dialogUpBox.width >= 44 && dialogUpBox.height >= 44).toBe(true)

    await dialogUpBtn.click()
    await page.getByTestId('reorder-dialog-save').click()
    await expect(page.getByTestId('reorder-dialog')).toBeHidden({ timeout: 20_000 })
    await expect(page.getByText('Kolejność zapisana.').first()).toBeVisible({ timeout: 20_000 })

    await page.reload()
    await expect(page.getByText(SONG_B_TITLE)).toBeVisible()
    const bodyText = await page.getByTestId('admin-songs-list').innerText()
    expect(bodyText.indexOf(SONG_B_TITLE)).toBeGreaterThanOrEqual(0)
    expect(bodyText.indexOf(SONG_A_TITLE)).toBeGreaterThan(bodyText.indexOf(SONG_B_TITLE))
  })
})
