// Pomocnik testów integracyjnych czatu po ADR-0060: serwer przyjmuje wyłącznie szyfrogram,
// więc testy niezwiązane z kryptografią wysyłają atrapę szyfrogramu. Serwer jej nie weryfikuje
// (nie zna kluczy) — pilnuje tylko, że autor ma kopię klucza danej wersji.
const filler = (tag) => Buffer.from(`ct-${tag}-${Math.random()}-${'z'.repeat(40)}`).toString('base64')

/** Pola szyfrogramu do dołączenia do POST /chat_messages (body zawsze puste). */
export const cipherFields = (tag = 'msg') => ({
  body: '',
  ciphertext: filler(tag),
  iv: Buffer.from('123456789012').toString('base64'),
  key_version: 1,
})

/** Nadaje użytkownikowi kopię klucza pokoju v1 (jako superuser; duplikat jest ignorowany). */
export async function grantRoomKey(base, su, room, user) {
  await fetch(`${base}/api/collections/chat_room_keys/records`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: su },
    body: JSON.stringify({ room, user, key_version: 1, wrapped_key: filler('wrap'), epoch_root: false }),
  })
}

/** Klucz + pola szyfrogramu w jednym kroku. */
export async function enc(base, su, room, user, tag) {
  await grantRoomKey(base, su, room, user)
  return cipherFields(tag)
}
