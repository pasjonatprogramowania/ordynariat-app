import { expect, type APIRequestContext, type Page } from '@playwright/test'

export interface Auth {
  token: string
  record: { id: string; email: string; role: string; is_superadmin?: boolean }
}

/** Konto demo jak w chat-v2.spec.ts; bez demo-loginu (np. w CI) scenariusz jest pomijany. */
export const resolveAuth = async (
  request: APIRequestContext,
  kind: 'user' | 'admin',
): Promise<Auth | null> => {
  const demo = await request.post('/api/ordynariat/demo-login', {
    data: { email: ['demo', `${kind}.pl`].join('@'), code: '12345' },
  })
  return demo.ok() ? ((await demo.json()) as Auth) : null
}

/** Sesja pielgrzyma (web) albo organizatora (panel) w localStorage - wzorzec z chat-v2.spec.ts. */
export const seedSession = async (page: Page, auth: Auth, pilgrimageId: string, mode: 'web' | 'admin') => {
  const user = JSON.stringify({
    ...auth.record,
    name: 'Uczestnik E2E',
    isSuperadmin: Boolean(auth.record.is_superadmin),
  })
  const pilgrimage =
    mode === 'web'
      ? pilgrimageId
      : JSON.stringify({ id: pilgrimageId, name: 'Pielgrzymka E2E', selectedAt: new Date().toISOString() })
  const pilgrimageKey = mode === 'web' ? 'ordynariat:pilgrimage' : 'ordynariat:admin:pilgrimage'
  await page.addInitScript(
    ([prefix, token, userJson, pgKey, pgValue]) => {
      localStorage.setItem(`${prefix}:token`, token)
      localStorage.setItem(`${prefix}:user`, userJson)
      localStorage.setItem(pgKey, pgValue)
    },
    [`ordynariat:${mode}`, auth.token, user, pilgrimageKey, pilgrimage] as const,
  )
}

/**
 * Pokój tylko na ten przebieg (nowa grupa). Wspólne pokoje demo dostałyby klucz z tej przeglądarki,
 * a następne scenariusze na tym samym koncie czekałyby na niego bez końca.
 */
export const createIsolatedRoom = async (request: APIRequestContext, auth: Auth, pilgrimageId: string) => {
  const admin = await resolveAuth(request, 'admin')
  if (!admin) throw new Error('brak konta demo organizatora')
  const headers = { Authorization: admin.token }
  const created = await request.post('/api/collections/groups/records', {
    headers,
    data: {
      pilgrimage: pilgrimageId,
      name: `Grupa testowa ${Date.now().toString(36)}`,
      color: '#2E7D32',
      sort_order: 99,
    },
  })
  expect(created.ok(), 'nowa grupa').toBe(true)
  const group = (await created.json()) as { id: string }
  // Organizator widzi każdy pokój swojej pielgrzymki; pielgrzyma trzeba przenieść do grupy.
  const list = async <T>(collection: string, filter: string): Promise<T[]> => {
    const res = await request.get(
      `/api/collections/${collection}/records?filter=${encodeURIComponent(filter)}`,
      { headers },
    )
    return ((await res.json()) as { items: T[] }).items
  }
  const [participant] = await list<{ id: string; group: string }>(
    'participants',
    `user = "${auth.record.id}" && pilgrimage = "${pilgrimageId}"`,
  )
  const moveTo = async (groupId: string): Promise<void> => {
    if (!participant) return
    const res = await request.patch(`/api/collections/participants/records/${participant.id}`, {
      headers,
      data: { group: groupId },
    })
    expect(res.ok(), 'zmiana grupy uczestnika').toBe(true)
  }
  const cleanup = async (): Promise<void> => {
    try {
      await moveTo(participant?.group ?? '')
    } finally {
      const removed = await request.delete(`/api/collections/groups/records/${group.id}`, { headers })
      expect(removed.ok(), 'usunięcie grupy testowej').toBe(true)
    }
  }
  let roomId = ''
  try {
    await moveTo(group.id)
    await expect
      .poll(
        async () =>
          (roomId = (await list<{ id: string }>('chat_rooms', `group = "${group.id}"`))[0]?.id ?? ''),
        { message: 'pokój czatu nowej grupy' },
      )
      .not.toBe('')
  } catch (error) {
    await cleanup()
    throw error
  }
  return { roomId, cleanup }
}
