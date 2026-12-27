// Issue #187: testy czystej funkcji limitera anonimowych zapisów (bez Dockera).
import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const limiter = require('../hooks/lib/anonymousRegistrationLimit.js')

const NOW = Date.parse('2027-08-10T12:00:00.000Z')
const allow = limiter.allowAnonymousRegistration
const bucketOf = (ms) => Math.floor(ms / limiter.WINDOW_MS)
const keyFor = (prefix, ms, name) => `${prefix}${bucketOf(ms)}:${name}`

beforeEach(() => {
  limiter.resetAnonymousRegistrationLimit()
})

test('5 zapisów z jednego IP przechodzi, szósty jest odrzucany', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) {
    assert.equal(allow('ip-a', `osoba${i}@example.com`, NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-a', 'osoba6@example.com', NOW), false)
})

test('3 zapisy na ten sam e-mail przechodzą, czwarty jest odrzucany', () => {
  for (let i = 0; i < limiter.MAX_PER_EMAIL; i++) {
    assert.equal(allow(`ip-${i}`, 'powracajacy@example.com', NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-inne', 'powracajacy@example.com', NOW), false)
})

test('różne IP i e-maile nie dzielą licznika', () => {
  assert.equal(allow('ip-1', 'a@example.com', NOW), true)
  assert.equal(allow('ip-2', 'b@example.com', NOW), true)
  assert.equal(allow('ip-2', 'a@example.com', NOW), true)
})

test('po upływie godziny limit znów pozwala', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) allow('ip-a', `x${i}@example.com`, NOW)
  assert.equal(allow('ip-a', 'nowy@example.com', NOW + limiter.WINDOW_MS - 1), false)
  assert.equal(allow('ip-a', 'nowy@example.com', NOW + limiter.WINDOW_MS + 1), true)
})

test('pusty e-mail pomija limit e-mail, ale liczy IP', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) {
    assert.equal(allow('ip-a', '', NOW), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-a', '', NOW), false)
  assert.equal(allow('ip-b', '', NOW), true)
})

test('reset czyści licznik (testy i reload)', () => {
  for (let i = 0; i < limiter.MAX_PER_IP; i++) allow('ip-a', `y${i}@example.com`, NOW)
  assert.equal(allow('ip-a', 'z@example.com', NOW), false)
  limiter.resetAnonymousRegistrationLimit()
  assert.equal(allow('ip-a', 'z@example.com', NOW), true)
})

// Magazyn udający `$app.store()` PocketBase: wartości string, getAll zwraca kopię,
// setFunc aktualizuje atomowo na podstawie starej wartości.
function createFakeStore(overrides = {}) {
  const data = new Map()
  const stats = { getAllCalls: 0 }
  const store = {
    data,
    stats,
    get(key) {
      return data.has(key) ? data.get(key) : undefined
    },
    set(key, value) {
      data.set(key, value)
    },
    remove(key) {
      data.delete(key)
    },
    has(key) {
      return data.has(key)
    },
    getAll() {
      stats.getAllCalls++
      const copy = {}
      for (const [key, value] of data) copy[key] = value
      return copy
    },
    setFunc(key, fn) {
      const oldValue = data.has(key) ? data.get(key) : undefined
      data.set(key, fn(oldValue))
    },
    ...overrides,
  }
  return store
}

test('wygasłe klucze jednorazowe są usuwane po 5 minutach', () => {
  const store = createFakeStore()
  const oldStamp = NOW - limiter.WINDOW_MS - 1000
  const oldIpKey = keyFor('anonRegLimit:ip:', oldStamp, 'stare-ip')
  const oldEmailKey = keyFor('anonRegLimit:email:', oldStamp, 'stary@example.com')
  store.set(oldIpKey, JSON.stringify([oldStamp]))
  store.set(oldEmailKey, JSON.stringify([oldStamp]))

  assert.equal(allow('nowe-ip', 'nowy@example.com', NOW, store), true)
  // Pierwszy sweep w NOW usuwa wpisy z koszyka starszego niż poprzedni.
  assert.equal(store.has(oldIpKey), false)
  assert.equal(store.has(oldEmailKey), false)

  // Nowy wpis ze starego koszyka pojawia się w trakcie okna — sweep ruszy dopiero po 5 min.
  const laterOldKey = keyFor('anonRegLimit:ip:', oldStamp, 'wygasle-pozniej')
  store.set(laterOldKey, JSON.stringify([oldStamp]))
  assert.equal(allow('inne-ip', 'inny@example.com', NOW + limiter.SWEEP_INTERVAL_MS - 1, store), true)
  assert.equal(store.has(laterOldKey), true)
  assert.equal(allow('inne-ip', 'inny@example.com', NOW + limiter.SWEEP_INTERVAL_MS, store), true)
  assert.equal(store.has(laterOldKey), false)
})

test('żywe klucze zostają i nadal egzekwują limit', () => {
  const store = createFakeStore()
  const stamps = []
  for (let i = 0; i < limiter.MAX_PER_IP; i++) stamps.push(NOW)
  const liveKey = keyFor('anonRegLimit:ip:', NOW, 'zywe-ip')
  store.set(liveKey, JSON.stringify(stamps))

  assert.equal(allow('inne-ip', 'inny@example.com', NOW + limiter.SWEEP_INTERVAL_MS, store), true)
  assert.equal(store.has(liveKey), true)
  assert.equal(allow('zywe-ip', 'ktos@example.com', NOW + limiter.SWEEP_INTERVAL_MS, store), false)
})

test('sweep usuwa uszkodzone wartości z dawnych koszyków, ale zostawia klucz z żywym znacznikiem', () => {
  const store = createFakeStore()
  const oldBucket = bucketOf(NOW) - 2
  const oldIpKey = `anonRegLimit:ip:${oldBucket}:uszkodzony`
  store.set(oldIpKey, '{nie-json')
  store.set('anonRegLimit:ip:uszkodzony', '{nie-json')
  const mixedEmailKey = keyFor('anonRegLimit:email:', NOW - 1, 'mieszany@example.com')
  store.set(mixedEmailKey, JSON.stringify([NOW - limiter.WINDOW_MS - 1000, NOW - 1]))
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(store.has(oldIpKey), false)
  assert.equal(store.has('anonRegLimit:ip:uszkodzony'), false)
  assert.equal(store.has(mixedEmailKey), true)
})

test('sweep nie rusza obcych kluczy magazynu', () => {
  const store = createFakeStore()
  store.set('obcy:klucz', 'wartosc')
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(store.has('obcy:klucz'), true)
  assert.equal(store.get('obcy:klucz'), 'wartosc')
  assert.equal(store.has('anonRegLimit:lastSweep'), true)
})

test('drugie wywołanie w ciągu 5 minut nie woła getAll ponownie', () => {
  const store = createFakeStore()
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(store.stats.getAllCalls, 1)
  assert.equal(allow('ip-b', 'b@example.com', NOW + limiter.SWEEP_INTERVAL_MS - 1, store), true)
  assert.equal(store.stats.getAllCalls, 1)
  assert.equal(allow('ip-c', 'c@example.com', NOW + limiter.SWEEP_INTERVAL_MS, store), true)
  assert.equal(store.stats.getAllCalls, 2)
})

test('magazyn bez getAll nadal działa', () => {
  const store = createFakeStore({ getAll: undefined })
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(limitCount(store, keyFor('anonRegLimit:ip:', NOW, 'ip-a')), 2)
})

test('getAll rzucające błąd nie blokuje rejestracji', () => {
  const store = createFakeStore({
    getAll() {
      throw new Error('store error')
    },
  })
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(limitCount(store, keyFor('anonRegLimit:ip:', NOW, 'ip-a')), 2)
})

test('regresja wyścigu: sweep ze snapshotu nie gubi równoległego zapisu', () => {
  const store = createFakeStore()
  const ip = 'ip-wyscig'
  store.set(`anonRegLimit:ip:${ip}`, JSON.stringify([NOW - limiter.WINDOW_MS - 1000]))
  const originalGetAll = store.getAll.bind(store)
  let nestedDone = false
  let allowedTotal = 0
  store.getAll = () => {
    const snapshot = originalGetAll()
    if (!nestedDone) {
      nestedDone = true
      if (allow(ip, 'rownolegly@example.com', NOW, store)) allowedTotal++
    }
    return snapshot
  }

  for (let i = 0; i < limiter.MAX_PER_IP + 3; i++) {
    if (allow(ip, `prob${i}@example.com`, NOW, store)) allowedTotal++
  }
  assert.equal(allowedTotal, limiter.MAX_PER_IP)
})

test('okno przesuwne działa przez granicę koszyków godzinowych', () => {
  const start = NOW - 10 * 60 * 1000
  for (let i = 0; i < limiter.MAX_PER_IP; i++) {
    assert.equal(allow('ip-slide', `s${i}@example.com`, start), true, `próba ${i + 1}`)
  }
  assert.equal(allow('ip-slide', 'szosty@example.com', NOW + 10 * 60 * 1000), false)
  assert.equal(allow('ip-slide', 'po-godzinie@example.com', start + 61 * 60 * 1000), true)
})

test('sweep usuwa stare koszyki, zostawia bieżący i poprzedni', () => {
  const store = createFakeStore()
  const current = bucketOf(NOW)
  const oldIpKey = `anonRegLimit:ip:${current - 2}:stare-ip`
  const oldEmailKey = `anonRegLimit:email:${current - 2}:stary@example.com`
  const prevIpKey = `anonRegLimit:ip:${current - 1}:poprzednie-ip`
  const prevEmailKey = `anonRegLimit:email:${current - 1}:poprzedni@example.com`
  const currentIpKey = `anonRegLimit:ip:${current}:biezace-ip`
  const currentEmailKey = `anonRegLimit:email:${current}:biezacy@example.com`
  store.set(oldIpKey, JSON.stringify([NOW - limiter.WINDOW_MS]))
  store.set(oldEmailKey, JSON.stringify([NOW - limiter.WINDOW_MS]))
  store.set(prevIpKey, JSON.stringify([NOW - 1]))
  store.set(prevEmailKey, JSON.stringify([NOW - 1]))
  store.set(currentIpKey, JSON.stringify([NOW]))
  store.set(currentEmailKey, JSON.stringify([NOW]))

  assert.equal(allow('nowe-ip', 'nowy@example.com', NOW, store), true)
  assert.equal(store.has(oldIpKey), false)
  assert.equal(store.has(oldEmailKey), false)
  assert.equal(store.has(prevIpKey), true)
  assert.equal(store.has(prevEmailKey), true)
  assert.equal(store.has(currentIpKey), true)
  assert.equal(store.has(currentEmailKey), true)
})

// Magazyn, który przed wykonaniem setFunc na wskazanym kluczu uruchamia raz
// inne żądanie — wyścig dwóch rejestracji po dwóch stronach granicy godziny.
function createRacingStore() {
  const store = createFakeStore()
  const originalSetFunc = store.setFunc.bind(store)
  let hook = null
  store.setFunc = (key, fn) => {
    if (hook && hook.key === key) {
      const run = hook.run
      hook = null
      run()
    }
    return originalSetFunc(key, fn)
  }
  store.raceBefore = (key, run) => {
    hook = { key, run }
  }
  return store
}

// NOW wypada dokładnie na granicy godziny, więc BEFORE_HOUR i AFTER_HOUR leżą
// w sąsiednich koszykach.
const BOUNDARY = (bucketOf(NOW) + 1) * limiter.WINDOW_MS
const BEFORE_HOUR = BOUNDARY - 1
const AFTER_HOUR = BOUNDARY + 1

test('wyścig na granicy godziny nie przekracza limitu IP', () => {
  const store = createRacingStore()
  const ip = 'ip-wyscig'
  const previous = Array.from({ length: limiter.MAX_PER_IP - 1 }, (_, i) => BEFORE_HOUR - (i + 1) * 1000)
  store.set(keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip), JSON.stringify(previous))

  let nestedResult
  store.raceBefore(keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip), () => {
    nestedResult = allow(ip, '', AFTER_HOUR, store)
  })
  const outerResult = allow(ip, '', BEFORE_HOUR, store)

  assert.equal(nestedResult, true)
  assert.equal(outerResult, false)
  const total =
    limitCount(store, keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip)) +
    limitCount(store, keyFor('anonRegLimit:ip:', AFTER_HOUR, ip))
  assert.equal(total, limiter.MAX_PER_IP)
})

test('wyścig na granicy godziny nie przekracza limitu e-mail', () => {
  const store = createRacingStore()
  const email = 'wyscig@example.com'
  const previous = [2000, 1000].map((ms) => BEFORE_HOUR - ms)
  store.set(keyFor('anonRegLimit:email:', BEFORE_HOUR, email), JSON.stringify(previous))

  let nestedResult
  store.raceBefore(keyFor('anonRegLimit:email:', BEFORE_HOUR, email), () => {
    nestedResult = allow('ip-b', email, AFTER_HOUR, store)
  })
  const outerResult = allow('ip-a', email, BEFORE_HOUR, store)

  assert.equal(nestedResult, true)
  assert.equal(outerResult, false)
  const total =
    limitCount(store, keyFor('anonRegLimit:email:', BEFORE_HOUR, email)) +
    limitCount(store, keyFor('anonRegLimit:email:', AFTER_HOUR, email))
  assert.equal(total, limiter.MAX_PER_EMAIL)
})

test('cofnięcie zegara przez granicę godziny nie przekracza limitu IP', () => {
  const store = createRacingStore()
  const ip = 'ip-zegar'
  const previous = Array.from({ length: limiter.MAX_PER_IP - 1 }, (_, i) => BEFORE_HOUR - (i + 1) * 1000)
  store.set(keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip), JSON.stringify(previous))

  let nestedResult
  store.raceBefore(keyFor('anonRegLimit:ip:', AFTER_HOUR, ip), () => {
    nestedResult = allow(ip, '', BEFORE_HOUR, store)
  })
  const outerResult = allow(ip, '', AFTER_HOUR, store)

  assert.equal(nestedResult, true)
  assert.equal(outerResult, false)
  const total =
    limitCount(store, keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip)) +
    limitCount(store, keyFor('anonRegLimit:ip:', AFTER_HOUR, ip))
  assert.equal(total, limiter.MAX_PER_IP)
})

test('cofnięcie zegara przez granicę godziny nie przekracza limitu e-mail', () => {
  const store = createRacingStore()
  const email = 'zegar@example.com'
  const previous = [2000, 1000].map((ms) => BEFORE_HOUR - ms)
  store.set(keyFor('anonRegLimit:email:', BEFORE_HOUR, email), JSON.stringify(previous))

  let nestedResult
  store.raceBefore(keyFor('anonRegLimit:email:', AFTER_HOUR, email), () => {
    nestedResult = allow('ip-b', email, BEFORE_HOUR, store)
  })
  const outerResult = allow('ip-a', email, AFTER_HOUR, store)

  assert.equal(nestedResult, true)
  assert.equal(outerResult, false)
  const total =
    limitCount(store, keyFor('anonRegLimit:email:', BEFORE_HOUR, email)) +
    limitCount(store, keyFor('anonRegLimit:email:', AFTER_HOUR, email))
  assert.equal(total, limiter.MAX_PER_EMAIL)
})

test('po cofnięciu zegara licznik widzi następny koszyk', () => {
  const store = createFakeStore()
  const ip = 'ip-zegar-prosty'
  const previous = Array.from({ length: limiter.MAX_PER_IP - 1 }, (_, i) => BEFORE_HOUR - (i + 1) * 1000)
  store.set(keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip), JSON.stringify(previous))

  assert.equal(allow(ip, '', AFTER_HOUR, store), true)
  assert.equal(allow(ip, '', BEFORE_HOUR, store), false)
  assert.equal(limitCount(store, keyFor('anonRegLimit:ip:', BEFORE_HOUR, ip)), limiter.MAX_PER_IP - 1)
  assert.equal(limitCount(store, keyFor('anonRegLimit:ip:', AFTER_HOUR, ip)), 1)
})

test('sweep przejmuje kontrolę, gdy zapisany czas jest w przyszłości', () => {
  const store = createFakeStore()
  const oldKey = `anonRegLimit:ip:${bucketOf(NOW) - 2}:stare-ip`
  store.set(oldKey, JSON.stringify([NOW - limiter.WINDOW_MS - 1000]))
  store.set('anonRegLimit:lastSweep', String(NOW + limiter.WINDOW_MS))

  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(store.has(oldKey), false)
  assert.equal(store.get('anonRegLimit:lastSweep'), String(NOW))
})

test('sweep bez setFunc też przejmuje kontrolę po cofnięciu zegara', () => {
  const store = createFakeStore({ setFunc: undefined })
  const oldKey = `anonRegLimit:ip:${bucketOf(NOW) - 2}:stare-ip`
  store.set(oldKey, JSON.stringify([NOW - limiter.WINDOW_MS - 1000]))
  store.set('anonRegLimit:lastSweep', String(NOW + limiter.WINDOW_MS))

  assert.equal(allow('ip-a', 'a@example.com', NOW, store), true)
  assert.equal(store.has(oldKey), false)
})

test('domyślny limit na IP wynosi 30, a resolveMaxPerIp waliduje wartość z env', () => {
  assert.equal(limiter.MAX_PER_IP, 30)
  assert.equal(limiter.resolveMaxPerIp(undefined), 30)
  assert.equal(limiter.resolveMaxPerIp(''), 30)
  assert.equal(limiter.resolveMaxPerIp('0'), 30)
  assert.equal(limiter.resolveMaxPerIp('-5'), 30)
  assert.equal(limiter.resolveMaxPerIp('abc'), 30)
  assert.equal(limiter.resolveMaxPerIp('999999'), 30)
  assert.equal(limiter.resolveMaxPerIp('12'), 12)
  assert.equal(limiter.resolveMaxPerIp(' 25 '), 25)
})

test('przekazany maxPerIp nadpisuje próg dla danego wywołania', () => {
  for (let i = 0; i < 2; i++) {
    assert.equal(allow('ip-custom', `c${i}@example.com`, NOW, undefined, 2), true)
  }
  assert.equal(allow('ip-custom', 'c3@example.com', NOW, undefined, 2), false)
  assert.equal(allow('ip-inny', 'c4@example.com', NOW, undefined, 2), true)
})

function limitCount(store, key) {
  return JSON.parse(store.get(key)).length
}
