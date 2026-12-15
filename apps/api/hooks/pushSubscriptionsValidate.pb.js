// S-12 (#290): subskrypcja Web Push przyjmuje tylko adres HTTPS znanej usługi push
// i poprawne klucze — push-worker wysyła POST pod `endpoint` (lib/pushEndpoint.js).
//
// UWAGA JSVM: callbacki nie widzą deklaracji z góry pliku (zob. recordingsScope.pb.js).
const pushSubscriptionGuard = (e) => {
  const lib = require(`${__hooks}/lib/pushEndpoint.js`)
  const invalid = lib.validatePushSubscription({
    endpoint: e.record.getString('endpoint'),
    p256dh: e.record.getString('p256dh'),
    auth: e.record.getString('auth'),
  })
  if (invalid) throw new BadRequestError('Nieprawidłowa subskrypcja powiadomień.', { field: invalid })
  return e.next()
}

onRecordCreateRequest(pushSubscriptionGuard, 'push_subscriptions')
onRecordUpdateRequest(pushSubscriptionGuard, 'push_subscriptions')
