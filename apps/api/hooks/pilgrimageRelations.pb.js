// Relacje rekordu wskazują tylko dane tej samej pielgrzymki.
//
// Poza listą, bo mają własne sprawdzenie: `map_routes` (mapRoutesValidate.pb.js),
// `participants` (participantsValidate.pb.js), `recordings` i `recording_sources`
// (recordingsScope.pb.js), `users` (users-guard.pb.js) oraz kolekcje czatu.
// Kolekcji z polem `pilgrimage` pilnuje tests/integration/pilgrimage-relation-scope.test.mjs.
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js).

const relationScopeGuard = (e) => {
  // Superadmin przenosi rekordy między pielgrzymkami (pilgrimageImmutable.pb.js).
  if (e.hasSuperuserAuth() || (e.auth && e.auth.getBool('is_superadmin'))) return e.next()

  const relations = {
    events: { day: 'plan_days', groups: 'groups' },
    plan_days: { groups: 'groups' },
    news: { groups: 'groups' },
    drive_links: { groups: 'groups' },
    recording_categories: { groups: 'groups' },
    groups: { leader_participant: 'participants' },
  }[String(e.record.collection().name)]
  const pilgrimage = e.record.getString('pilgrimage')
  const original = e.record.original()

  for (const field in relations) {
    // Tylko nowe wartości: starego, błędnego powiązania nie wolno zostawić bez możliwości edycji.
    const before = original.getStringSlice(field)
    const added = e.record.getStringSlice(field).filter((id) => id && before.indexOf(id) === -1)
    for (const id of added) {
      let target = ''
      try {
        target = e.app.findRecordById(relations[field], id).getString('pilgrimage')
      } catch (err) {
        throw new BadRequestError('Wybrany powiązany wpis nie istnieje.')
      }
      if (target !== pilgrimage) {
        throw new BadRequestError('Powiązany wpis należy do innej pielgrzymki.')
      }
    }
  }
  e.next()
}

onRecordCreateRequest(
  relationScopeGuard,
  'events',
  'plan_days',
  'news',
  'drive_links',
  'recording_categories',
  'groups',
)
onRecordUpdateRequest(
  relationScopeGuard,
  'events',
  'plan_days',
  'news',
  'drive_links',
  'recording_categories',
  'groups',
)
