import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import {
  QBadge,
  QBanner,
  QBtn,
  QCard,
  QCardActions,
  QCardSection,
  QCheckbox,
  QDialog,
  QIcon,
  QInput,
  QItem,
  QItemSection,
  QSelect,
  QSeparator,
  QTable,
  QTd,
  Quasar,
  Notify,
} from 'quasar'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, ref } from 'vue'
import i18n from '@/i18n'
import BulkActionsBar from '@/components/BulkActionsBar.vue'
import MoveDialog from '@/components/MoveDialog.vue'
import ImportDialog from '@/components/ImportDialog.vue'
import MapPointsView from '../MapPointsView.vue'

/** QDialog teleportuje treść do body — przyciski i teksty dialogów przez body. */
const bodyBtn = (testid: string): HTMLElement => {
  const el = document.body.querySelector(`[data-testid="${testid}"]`)
  if (!el) throw new Error(`brak [data-testid="${testid}"]`)
  return el as HTMLElement
}

const setBodyInput = (testid: string, value: string): void => {
  // Quasar kładzie fallthrough attrs wprost na natywnym input QInput.
  const host = document.body.querySelector(`[data-testid="${testid}"]`) as HTMLInputElement | null
  if (!host) throw new Error(`brak input [data-testid="${testid}"]`)
  const input = host.tagName === 'INPUT' ? host : host.querySelector('input')
  if (!input) throw new Error(`brak input [data-testid="${testid}"]`)
  input.value = value
  input.dispatchEvent(new Event('input', { bubbles: true }))
}

const { repos, contextState, gridState } = vi.hoisted(() => ({
  repos: {
    mapPoints: { list: vi.fn(), listPage: vi.fn(), remove: vi.fn(), update: vi.fn(), create: vi.fn() },
    mapRoutes: { list: vi.fn(), listPage: vi.fn(), remove: vi.fn(), update: vi.fn() },
  },
  contextState: {
    activeId: 'p1',
    hasContext: true,
    available: [
      { id: 'p1', name: 'Pielgrzymka A' },
      { id: 'p2', name: 'Pielgrzymka B' },
    ],
    syncFromRoute: vi.fn(),
    load: vi.fn().mockResolvedValue(undefined),
  },
  gridState: { value: false },
}))

vi.mock('@/stores/adminSession', () => ({
  useAdminSessionStore: () => ({ canEdit: true, isStaff: true, user: null }),
  adminRepos: repos,
}))

vi.mock('@/stores/adminContext', () => ({
  useAdminContextStore: () => contextState,
}))

vi.mock('@/composables/useResponsiveTable', () => ({
  useResponsiveTable: () => ({
    rowsPerPage: ref(10),
    rowsPerPageOptions: [10, 25, 50],
    isGrid: computed(() => gridState.value),
  }),
}))

vi.mock('quasar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('quasar')>()
  return { ...actual, Notify: { create: vi.fn() } }
})

vi.mock('@/utils/csv', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/utils/csv')>()
  return { ...actual, downloadCsv: vi.fn(async () => true) }
})

vi.mock('leaflet', () => {
  const layer = () => ({ clearLayers: vi.fn(), addTo: vi.fn(), addLayer: vi.fn() })
  const mapObject = () => {
    const self = {
      on: vi.fn(),
      remove: vi.fn(),
      invalidateSize: vi.fn(),
      setView: vi.fn(),
      getZoom: () => 16,
      project: () => ({ x: 0, y: 0 }),
      unproject: () => ({ lat: 0, lng: 0 }),
      fitBounds: vi.fn(),
    }
    self.setView.mockReturnValue(self)
    return self
  }
  return {
    default: {
      divIcon: () => ({}),
      marker: () => ({ bindPopup: () => ({ addTo: () => ({}) }), on: vi.fn() }),
      polyline: () => ({ bindPopup: () => ({}) }),
      control: { zoom: () => ({ addTo: vi.fn() }) },
      tileLayer: () => ({ addTo: vi.fn() }),
      layerGroup: () => ({ ...layer(), addTo: () => layer() }),
      latLngBounds: () => ({}),
      point: () => ({}),
      map: mapObject,
    },
  }
})

const point = (id: string, name: string, isPublished = true) => ({
  id,
  pilgrimage: 'p1',
  name,
  lat: 52.23,
  lng: 21.01,
  category: 'sanktuarium',
  isPublished,
})

const routeRow = (id: string, name: string, isPublished = true) => ({
  id,
  pilgrimage: 'p1',
  name,
  from: 'm1',
  to: 'm2',
  isPublished,
})

async function mountPoints() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [{ path: '/mapa/:id', name: 'admin-mappoints', component: MapPointsView }],
  })
  await router.push('/mapa/p1')
  await router.isReady()
  const wrapper = mount(MapPointsView, {
    attachTo: document.body,
    global: {
      plugins: [Quasar, i18n, router],
      components: {
        QBadge,
        QBanner,
        QBtn,
        QCard,
        QCardActions,
        QCardSection,
        QCheckbox,
        QDialog,
        QIcon,
        QInput,
        QItem,
        QItemSection,
        QSelect,
        QSeparator,
        QTable,
        QTd,
        BulkActionsBar,
        MoveDialog,
      },
      stubs: { MapPointFormDialog: true, MapRouteFormDialog: true },
    },
  })
  await flushPromises()
  liveWrappers.push(wrapper)
  return wrapper
}

const liveWrappers: { unmount: () => void }[] = []

/** Dwie tabele QTable w widoku: [0] punkty, [1] trasy. */
function pointsTableOf(wrapper: VueWrapper) {
  return wrapper.findAllComponents(QTable)[0]!
}

function routesTableOf(wrapper: VueWrapper) {
  return wrapper.findAllComponents(QTable)[1]!
}

afterEach(() => {
  while (liveWrappers.length) liveWrappers.pop()?.unmount()
  document.body.innerHTML = ''
})

describe('MapPointsView - multi-select jak w Uczestnikach', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    gridState.value = false
    repos.mapPoints.list.mockReset()
    repos.mapPoints.listPage.mockReset()
    repos.mapPoints.remove.mockReset()
    repos.mapPoints.update.mockReset()
    repos.mapRoutes.list.mockReset()
    repos.mapRoutes.listPage.mockReset()
    repos.mapRoutes.remove.mockReset()
    repos.mapRoutes.update.mockReset()
    vi.mocked(Notify.create).mockClear()
    repos.mapPoints.listPage.mockResolvedValue({
      ok: true,
      data: { items: [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')], totalItems: 2, page: 1 },
    })
    repos.mapPoints.list.mockResolvedValue({
      ok: true,
      data: [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')],
    })
    repos.mapRoutes.listPage.mockResolvedValue({
      ok: true,
      data: { items: [routeRow('r1', 'Trasa A')], totalItems: 1, page: 1 },
    })
    repos.mapRoutes.list.mockResolvedValue({
      ok: true,
      data: [routeRow('r1', 'Trasa A')],
    })
    repos.mapPoints.remove.mockResolvedValue({ ok: true })
    repos.mapRoutes.remove.mockResolvedValue({ ok: true })
    repos.mapPoints.update.mockResolvedValue({ ok: true })
    repos.mapRoutes.update.mockResolvedValue({ ok: true })
  })

  it('tabela punktów ma selection multiple z v-model:selected', async () => {
    const wrapper = await mountPoints()
    const table = pointsTableOf(wrapper)
    expect(table.exists()).toBe(true)
    expect(table.props('selection')).toBe('multiple')
  })

  it('tabela tras ma osobne selection multiple', async () => {
    const wrapper = await mountPoints()
    const table = routesTableOf(wrapper)
    expect(table.exists()).toBe(true)
    expect(table.props('selection')).toBe('multiple')
  })

  it('select-all punktów zaznacza załadowane wiersze', async () => {
    gridState.value = true
    const wrapper = await mountPoints()
    const selectAll = wrapper.findComponent('[data-testid="admin-mappoints-select-all"]')
    expect(selectAll.exists()).toBe(true)
    expect(selectAll.text()).toContain(i18n.global.t('common.selectAll'))
    await selectAll.findComponent(QCheckbox).setValue(true)
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(2)
  })

  it('select-all tras zaznacza tylko trasy, nie punkty', async () => {
    gridState.value = true
    const wrapper = await mountPoints()
    const selectAll = wrapper.findComponent('[data-testid="admin-maproutes-select-all"]')
    expect(selectAll.exists()).toBe(true)
    await selectAll.findComponent(QCheckbox).setValue(true)
    expect(routesTableOf(wrapper).props('selected')).toHaveLength(1)
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(0)
  })

  it('przeładowanie po usunięciu czyści zaznaczenie punktów', async () => {
    const wrapper = await mountPoints()
    const pointsTable = () => pointsTableOf(wrapper)
    pointsTable().vm.$emit('update:selected', [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')])
    await flushPromises()
    expect(pointsTable().props('selected')).toHaveLength(2)

    await wrapper.find('[data-testid="admin-mappoint-delete-m1"]').trigger('click')
    await flushPromises()
    setBodyInput('admin-mappoint-delete-confirm', 'Kaplica')
    await flushPromises()
    bodyBtn('admin-mappoint-delete-submit').click()
    await flushPromises()

    expect(repos.mapPoints.remove).toHaveBeenCalledWith('m1')
    expect(pointsTable().props('selected')).toHaveLength(0)
  })

  it('desktop: akcje punktów mają podpisy tekstowe, nie same ikony', async () => {
    const wrapper = await mountPoints()
    const tableText = wrapper.find('[data-testid="admin-mappoints-table"]').text()
    expect(tableText).toContain(i18n.global.t('common.edit'))
    expect(tableText).toContain(i18n.global.t('common.delete'))
  })

  it('desktop: akcje tras mają podpisy tekstowe', async () => {
    const wrapper = await mountPoints()
    const tableText = wrapper.find('[data-testid="admin-maproutes-table"]').text()
    expect(tableText).toContain(i18n.global.t('common.edit'))
    expect(tableText).toContain(i18n.global.t('common.delete'))
  })

  it('karty: checkbox 44x44 i akcje z podpisami pod treścią', async () => {
    gridState.value = true
    const wrapper = await mountPoints()
    const card = wrapper.find('[data-testid="admin-row-m1"]')
    expect(card.exists()).toBe(true)
    const selectBox = card.find('[data-testid="admin-row-m1-select"]')
    expect(selectBox.exists()).toBe(true)
    const style = selectBox.attributes('style') ?? ''
    expect(style).toMatch(/44px/)
    expect(card.text()).toContain(i18n.global.t('common.edit'))
    expect(card.text()).toContain(i18n.global.t('common.delete'))
  })

  it('negatywny: błędna nazwa w potwierdzeniu blokuje usunięcie', async () => {
    const wrapper = await mountPoints()
    await wrapper.find('[data-testid="admin-mappoint-delete-m1"]').trigger('click')
    await flushPromises()
    setBodyInput('admin-mappoint-delete-confirm', 'Zła nazwa')
    await flushPromises()
    expect(bodyBtn('admin-mappoint-delete-submit').getAttribute('disabled')).not.toBeNull()
    expect(repos.mapPoints.remove).not.toHaveBeenCalled()
  })
})

describe('MapPointsView - akcje zbiorcze (BulkActionsBar)', () => {
  it('paski akcji są w DOM powyżej własnych tabel (desktop)', async () => {
    const wrapper = await mountPoints()
    await selectPoints(wrapper)
    routesTableOf(wrapper).vm.$emit('update:selected', [routeRow('r1', 'Trasa A')])
    await flushPromises()
    const pointsTable = wrapper.find('[data-testid="admin-mappoints-table"]')
    const routesTable = wrapper.find('[data-testid="admin-maproutes-table"]')
    const bar = wrapper.find('.utd-admin-bar')
    expect(pointsTable.exists()).toBe(true)
    expect(routesTable.exists()).toBe(true)
    expect(bar.exists()).toBe(true)
    expect(bar.element.compareDocumentPosition(pointsTable.element)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
    const pointsBulk = wrapper.find('[data-testid="admin-mappoints-bulk"]')
    expect(pointsBulk.exists()).toBe(true)
    expect(pointsBulk.element.compareDocumentPosition(pointsTable.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(pointsBulk.find('[data-testid="bulk-bar"]').exists()).toBe(true)
    const routesBulk = wrapper.find('[data-testid="admin-maproutes-bulk"]')
    expect(routesBulk.exists()).toBe(true)
    expect(routesBulk.element.compareDocumentPosition(routesTable.element)).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(routesBulk.find('[data-testid="bulk-bar"]').exists()).toBe(true)
    wrapper.unmount()
  })
  beforeEach(() => {
    setActivePinia(createPinia())
    gridState.value = false
    repos.mapPoints.list.mockReset()
    repos.mapPoints.listPage.mockReset()
    repos.mapPoints.remove.mockReset()
    repos.mapPoints.update.mockReset()
    repos.mapRoutes.list.mockReset()
    repos.mapRoutes.listPage.mockReset()
    repos.mapRoutes.remove.mockReset()
    repos.mapRoutes.update.mockReset()
    vi.mocked(Notify.create).mockClear()
    repos.mapPoints.listPage.mockResolvedValue({
      ok: true,
      data: { items: [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')], totalItems: 2, page: 1 },
    })
    repos.mapPoints.list.mockResolvedValue({
      ok: true,
      data: [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')],
    })
    repos.mapRoutes.listPage.mockResolvedValue({
      ok: true,
      data: { items: [routeRow('r1', 'Trasa A')], totalItems: 1, page: 1 },
    })
    repos.mapRoutes.list.mockResolvedValue({
      ok: true,
      data: [routeRow('r1', 'Trasa A')],
    })
    repos.mapPoints.remove.mockResolvedValue({ ok: true })
    repos.mapRoutes.remove.mockResolvedValue({ ok: true })
    repos.mapPoints.update.mockResolvedValue({ ok: true })
    repos.mapRoutes.update.mockResolvedValue({ ok: true })
  })

  async function selectPoints(wrapper: Awaited<ReturnType<typeof mountPoints>>, n = 2) {
    const rows = [point('m1', 'Kaplica'), point('m2', 'Sanktuarium')].slice(0, n)
    pointsTableOf(wrapper).vm.$emit('update:selected', rows)
    await flushPromises()
  }

  it('bar punktów pokazuje liczbę i usuwa po dialogu z liczbą', async () => {
    const wrapper = await mountPoints()
    await selectPoints(wrapper)
    const bar = wrapper.find('[data-testid="admin-mappoints-bulk"] [data-testid="bulk-bar"]')
    expect(bar.exists()).toBe(true)
    expect(bar.text()).toContain('2')

    await wrapper.find('[data-testid="admin-mappoints-bulk"] [data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="admin-mappoints-bulk-delete"]')?.textContent).toContain(
      '2',
    )

    bodyBtn('admin-mappoints-bulk-delete-confirm').click()
    await flushPromises()

    expect(repos.mapPoints.remove).toHaveBeenCalledTimes(2)
    expect(repos.mapPoints.remove).toHaveBeenCalledWith('m1')
    expect(repos.mapPoints.remove).toHaveBeenCalledWith('m2')
    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'positive' }))
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(0)
  })

  it('publikacja zbiorcza punktów nie przekazuje expectedUpdatedAt', async () => {
    const wrapper = await mountPoints()
    await selectPoints(wrapper)
    await wrapper.find('[data-testid="admin-mappoints-bulk"] [data-testid="bulk-publish"]').trigger('click')
    await flushPromises()
    expect(
      document.body.querySelector('[data-testid="admin-mappoints-bulk-publish"]')?.textContent,
    ).toContain('2')
    bodyBtn('admin-mappoints-bulk-publish-confirm').click()
    await flushPromises()

    expect(repos.mapPoints.update).toHaveBeenCalledTimes(2)
    // Oba załadowane punkty są opublikowane -> zbiorczo wycofujemy.
    expect(repos.mapPoints.update).toHaveBeenCalledWith('m1', { isPublished: false })
    expect(repos.mapPoints.update).toHaveBeenCalledWith('m2', { isPublished: false })
    for (const call of repos.mapPoints.update.mock.calls) expect(call).toHaveLength(2)
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(0)
  })

  it('przypisanie zbiorcze punktów przenosi przez MoveDialog', async () => {
    const wrapper = await mountPoints()
    await selectPoints(wrapper, 1)
    await wrapper.find('[data-testid="admin-mappoints-bulk"] [data-testid="bulk-assign"]').trigger('click')
    await flushPromises()
    expect(document.body.querySelector('[data-testid="move-dialog"]')?.textContent).toContain('1')

    await wrapper.findComponent(MoveDialog).findComponent(QSelect).setValue('p2')
    bodyBtn('move-save').click()
    await flushPromises()

    expect(repos.mapPoints.update).toHaveBeenCalledWith('m1', { pilgrimage: 'p2' })
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(0)
  })

  it('bar tras ma delete i publish, ale nie ma assign', async () => {
    const wrapper = await mountPoints()
    routesTableOf(wrapper).vm.$emit('update:selected', [routeRow('r1', 'Trasa A')])
    await flushPromises()

    const scope = wrapper.find('[data-testid="admin-maproutes-bulk"]')
    expect(scope.find('[data-testid="bulk-bar"]').exists()).toBe(true)
    expect(scope.find('[data-testid="bulk-delete"]').exists()).toBe(true)
    expect(scope.find('[data-testid="bulk-publish"]').exists()).toBe(true)
    expect(scope.find('[data-testid="bulk-assign"]').exists()).toBe(false)

    await scope.find('[data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-maproutes-bulk-delete-confirm').click()
    await flushPromises()
    expect(repos.mapRoutes.remove).toHaveBeenCalledWith('r1')
  })

  it('negatywny: błąd częściowy zgłasza Notify i czyści zaznaczenie', async () => {
    const wrapper = await mountPoints()
    await selectPoints(wrapper)
    repos.mapPoints.remove.mockResolvedValueOnce({ ok: false, error: { message: 'Bum' } })

    await wrapper.find('[data-testid="admin-mappoints-bulk"] [data-testid="bulk-delete"]').trigger('click')
    await flushPromises()
    bodyBtn('admin-mappoints-bulk-delete-confirm').click()
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(pointsTableOf(wrapper).props('selected')).toHaveLength(0)
    // Lista przeładowana mimo błędu cząstkowego.
    expect(repos.mapPoints.listPage).toHaveBeenCalledTimes(2)
  })
})

describe('MapPointsView - import CSV', () => {
  const goodRow = {
    name: 'Postój',
    category: 'parking',
    lat: '52.23',
    lng: '21.01',
    description: 'Miejsce odpoczynku',
  }

  beforeEach(() => {
    setActivePinia(createPinia())
    repos.mapPoints.list.mockReset()
    repos.mapPoints.listPage.mockReset()
    repos.mapPoints.create.mockReset()
    repos.mapPoints.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    repos.mapPoints.list.mockResolvedValue({ ok: true, data: [] })
    repos.mapRoutes.list.mockResolvedValue({ ok: true, data: [] })
    repos.mapRoutes.listPage.mockResolvedValue({ ok: true, data: { items: [], totalItems: 0, page: 1 } })
    repos.mapPoints.create.mockResolvedValue({ ok: true, data: {} })
  })

  it('przycisk Importuj otwiera dialog z kolumnami formularza', async () => {
    const wrapper = await mountPoints()
    await wrapper.find('[data-testid="admin-mappoints-import-open"]').trigger('click')
    const dialog = wrapper.findComponent(ImportDialog)
    expect(dialog.exists()).toBe(true)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    expect(columns.map((c) => c.key)).toEqual(['name', 'category', 'lat', 'lng', 'description'])
    expect(dialog.props('templateFilename')).toMatch(/\.csv$/)
    wrapper.unmount()
  })

  it('dry-run pokazuje podpowiedzi formatów kolumn', async () => {
    const wrapper = await mountPoints()
    const dialog = wrapper.findComponent(ImportDialog)
    const columns = dialog.props('columns') as Array<{ key: string; format?: string }>
    const byKey = Object.fromEntries(columns.map((c) => [c.key, c.format]))
    expect(byKey.lat).toBe('szerokość geograficzna (liczba, przecinek dozwolony)')
    expect(byKey.lng).toBe('długość geograficzna (liczba, przecinek dozwolony)')
    wrapper.unmount()
  })

  it('zły wiersz blokuje confirm (validateRow zwraca komunikat)', async () => {
    const wrapper = await mountPoints()
    const validateRow = wrapper.findComponent(ImportDialog).props('validateRow') as (
      row: Record<string, string>,
    ) => string | null
    expect(validateRow({ name: '', category: '', lat: 'nie-liczba', lng: '', description: '' })).toBeTruthy()
    expect(validateRow(goodRow)).toBeNull()
    wrapper.unmount()
  })

  it('poprawny import woła create i przeładowuje listę', async () => {
    const wrapper = await mountPoints()
    const dialog = wrapper.findComponent(ImportDialog)
    const callsBefore = repos.mapPoints.listPage.mock.calls.length
    const importRow = dialog.props('importRow') as (row: Record<string, string>) => Promise<{ ok: boolean }>
    const result = await importRow(goodRow)
    expect(result.ok).toBe(true)
    expect(repos.mapPoints.create).toHaveBeenCalledWith(
      expect.objectContaining({
        pilgrimage: 'p1',
        name: 'Postój',
        lat: 52.23,
        lng: 21.01,
        isPublished: false,
      }),
    )
    await dialog.vm.$emit('imported', 1)
    await flushPromises()
    expect(repos.mapPoints.listPage.mock.calls.length).toBeGreaterThan(callsBefore)
    wrapper.unmount()
  })
})

describe('MapPointsView - eksport CSV (tylko punkty, trasy pominięte)', () => {
  beforeEach(() => {
    setActivePinia(createPinia())
    gridState.value = false
    vi.mocked(Notify.create).mockClear()
    repos.mapPoints.list.mockReset()
    repos.mapPoints.listPage.mockReset()
    repos.mapRoutes.list.mockReset()
    repos.mapRoutes.listPage.mockReset()
    repos.mapPoints.listPage.mockResolvedValue({
      ok: true,
      data: { items: [point('m1', 'Kaplica')], totalItems: 1, page: 1 },
    })
    repos.mapPoints.list.mockResolvedValue({ ok: true, data: [point('m1', 'Kaplica')] })
    repos.mapRoutes.listPage.mockResolvedValue({
      ok: true,
      data: { items: [routeRow('r1', 'Trasa A')], totalItems: 1, page: 1 },
    })
    repos.mapRoutes.list.mockResolvedValue({ ok: true, data: [routeRow('r1', 'Trasa A')] })
  })

  it('klik eksportu pobiera listę (perPage 500) i zapisuje CSV po średnikach', async () => {
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()
    const wrapper = await mountPoints()

    await wrapper.find('[data-testid="admin-mappoints-export"]').trigger('click')
    await flushPromises()

    expect(repos.mapPoints.list).toHaveBeenCalledWith(
      'p1',
      expect.objectContaining({ page: 1, perPage: 500 }),
    )
    expect(downloadCsv).toHaveBeenCalledTimes(1)
    const [filename, csv] = vi.mocked(downloadCsv).mock.calls[0] as [string, string]
    expect(filename).toMatch(/^punkty-mapy-.*\.csv$/)
    expect(csv).toContain(';')
    expect(csv.split('\r\n')[0]?.split(';')).toHaveLength(5)
    expect(csv).toContain('Kaplica')
    // Trasy nie są eksportowane - w CSV nie ma nazwy trasy ani jej punktów końcowych.
    expect(csv).not.toContain('Trasa A')
    wrapper.unmount()
  })

  it('negatywny: błąd API → Notify, brak pliku', async () => {
    const wrapper = await mountPoints()
    repos.mapPoints.list.mockResolvedValueOnce({
      ok: false,
      error: { kind: 'server', message: 'Błąd', retryable: false },
    })
    const { downloadCsv } = await import('@/utils/csv')
    vi.mocked(downloadCsv).mockClear()

    await wrapper.find('[data-testid="admin-mappoints-export"]').trigger('click')
    await flushPromises()

    expect(Notify.create).toHaveBeenCalledWith(expect.objectContaining({ type: 'negative' }))
    expect(downloadCsv).not.toHaveBeenCalled()
    wrapper.unmount()
  })

  it('zmiana kolejności tras przez ReorderDialog zapisuje spójne sortOrder', async () => {
    repos.mapRoutes.listPage.mockResolvedValue({
      ok: true,
      data: {
        items: [
          { ...routeRow('r1', 'Trasa A'), sortOrder: 0, updatedAt: '2026-12-01T00:00:00Z' },
          { ...routeRow('r2', 'Trasa B'), sortOrder: 1, updatedAt: '2026-12-01T00:00:00Z' },
        ],
        totalItems: 2,
        page: 1,
      },
    })
    repos.mapRoutes.update.mockResolvedValue({ ok: true, data: routeRow('r1', 'Trasa A') })
    const wrapper = await mountPoints()

    await wrapper.find('[data-testid="admin-maproutes-reorder-open"]').trigger('click')
    await flushPromises()
    bodyBtn('reorder-dialog-up-r2').click()
    await flushPromises()
    bodyBtn('reorder-dialog-save').click()
    await flushPromises()

    expect(repos.mapRoutes.update).toHaveBeenCalledWith(
      'r2',
      { sortOrder: 0 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    expect(repos.mapRoutes.update).toHaveBeenCalledWith(
      'r1',
      { sortOrder: 1 },
      { expectedUpdatedAt: '2026-12-01T00:00:00Z' },
    )
    wrapper.unmount()
  })
})
