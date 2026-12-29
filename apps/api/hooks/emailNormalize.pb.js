// #965: e-mail konta i uczestnika zapisujemy małymi literami — logowanie kodem
// (onRecordRequestOTPRequest) szuka adresu po małych literach.
// Hooki modelu obejmują każdy zapis: panel, superuser, import.
// Przy zmianie rekordu dotykamy adresu tylko wtedy, gdy sam się zmienia:
// zastanych adresów z wielkimi literami nie przepisujemy po cichu.
console.log('HOOKLOAD emailNormalize.pb.js')

onRecordCreate(
  (e) => {
    const email = String(e.record.get('email') || '')
    e.record.set('email', email.trim().toLowerCase())
    e.next()
  },
  'users',
  'participants',
)

onRecordUpdate(
  (e) => {
    const email = String(e.record.get('email') || '')
    if (email !== String(e.record.original().get('email') || '')) {
      e.record.set('email', email.trim().toLowerCase())
    }
    e.next()
  },
  'users',
  'participants',
)
