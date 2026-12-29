// #967: grupy z treściami tylko dla niej nie można usunąć (inaczej widzi je każdy).
console.log('HOOKLOAD groupContent.pb.js')

onRecordDeleteRequest((e) => {
  const lib = require(__hooks + '/lib/groupContent.js')
  const total = lib.countContent($app, [String(e.record.id)]).total
  if (total > 0) {
    throw new BadRequestError(
      'Nie można usunąć grupy: są treści tylko dla niej (' +
        total +
        '). Przypisz je najpierw do innej grupy albo je usuń.',
    )
  }
  e.next()
}, 'groups')

// Liczby do okna usuwania w panelu: ?ids=<grupa>[,<grupa>...]
routerAdd('GET', '/api/ordynariat/groups/content-usage', (e) => {
  const lib = require(__hooks + '/lib/groupContent.js')
  const auth = e.auth
  const isSuper = e.hasSuperuserAuth()
  if (!isSuper && (!auth || auth.getString('role') !== 'admin')) return e.noContent(403)

  const ids = String(e.request.url.query().get('ids') || '')
    .split(',')
    .filter((id) => id)
  if (ids.length === 0 || ids.length > 100) return e.json(400, { message: 'Podaj od 1 do 100 grup.' })

  for (let i = 0; i < ids.length; i++) {
    let group = null
    try {
      group = $app.findRecordById('groups', ids[i])
    } catch (err) {
      return e.json(404, { message: 'Nie znaleziono grupy.' })
    }
    // Administrator pielgrzymki A nie dotyka danych pielgrzymki B.
    if (!isSuper && !auth.getBool('is_superadmin')) {
      if (group.getString('pilgrimage') !== auth.getString('assigned_pilgrimage')) return e.noContent(403)
    }
  }

  const usage = lib.countContent($app, ids)
  return e.json(200, {
    counts: usage.counts,
    total: usage.total,
    chatMessages: lib.countChatMessages($app, ids),
  })
})
