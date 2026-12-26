import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const SCRIPT = fileURLToPath(new URL('../../scripts/content-import.mjs', import.meta.url))
const VALID = fileURLToPath(new URL('./content/fixtures/valid.json', import.meta.url))
const INVALID = fileURLToPath(new URL('./content/fixtures/invalid.json', import.meta.url))

const ENV = {
  PB_ADMIN_EMAIL: 'ci@example.com',
  PB_ADMIN_PASSWORD: 'ci-not-a-secret',
}

const OLD_SONG = {
  id: 'song-1',
  pilgrimage: 'pil-1',
  slug: 'testowa-piesn-poranna',
  title: 'Stary tytuł',
  category: 'Stara kategoria',
  sort_order: 1,
  is_published: true,
  author_text: 'Stary autor',
  author_music: '',
  translator: '',
  arrangement: '',
  death_dates: 'Stary autor (zm. 1800)',
  source_name: 'Stare źródło',
  source_url: 'https://example.org/stare',
  source_page: 's. 9',
  source_accessed_at: '2026-01-01',
  second_source_name: '',
  second_source_url: '',
  license_status: 'public_domain',
  license_code: '',
  license_url: '',
  attribution: 'Stary autor',
  verified_at: '2026-01-01',
  verified_by: 'stary@example.org',
  verification_note: 'Stara notatka.',
  author: 'Stary autor',
  tags: ['stare'],
  lines: [{ text: 'Stara linia', chords: 'D' }],
}

/** Wartość pola z filtra czytana jak w PocketBase: `\` osłania następny znak. */
function filterValue(filter, field) {
  const match = new RegExp(`\\b${field} = (["'])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`).exec(filter || '')
  return match?.[2].replace(/\\(.)/g, '$1')
}

async function startFakePb() {
  const state = {
    pilgrimages: new Map([['test', { id: 'pil-1', slug: 'test' }]]),
    records: { songs: new Map(), prayers: new Map() },
    requests: [],
    writes: [],
    seq: 0,
    fail: null,
    dropReply: null,
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1')
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const raw = Buffer.concat(chunks).toString('utf8')
    const body = raw ? JSON.parse(raw) : undefined
    const info = {
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams),
      body,
    }
    state.requests.push(info)

    const send = (status, payload) => {
      // Zapis już się udał, ale odpowiedź nie dociera do klienta.
      if (state.dropReply?.(info)) return req.socket.destroy()
      if (payload === undefined) {
        res.writeHead(status)
        res.end()
        return
      }
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(payload))
    }

    if (info.path === '/api/collections/_superusers/auth-with-password' && info.method === 'POST') {
      if (body?.identity === ENV.PB_ADMIN_EMAIL && body?.password === ENV.PB_ADMIN_PASSWORD) {
        return send(200, { token: 'test-token' })
      }
      return send(400, { message: 'Błędne dane logowania' })
    }

    const failed = state.fail ? state.fail(info) : null
    if (failed) return send(failed, { message: 'Błąd testowy' })

    if (info.path === '/api/collections/pilgrimages/records' && info.method === 'GET') {
      const slug = filterValue(info.query.filter, 'slug')
      const record = state.pilgrimages.get(slug)
      return send(200, { items: record ? [record] : [] })
    }

    const match = /^\/api\/collections\/(songs|prayers)\/records(?:\/([^/]+))?$/.exec(info.path)
    if (match) {
      const collection = match[1]
      const id = match[2]
      const bucket = state.records[collection]
      if (info.method === 'GET' && !id) {
        const pilgrimage = filterValue(info.query.filter, 'pilgrimage')
        const slug = filterValue(info.query.filter, 'slug')
        const items = [...bucket.values()].filter(
          (record) => (!pilgrimage || record.pilgrimage === pilgrimage) && (!slug || record.slug === slug),
        )
        return send(200, { items: items.slice(0, 1) })
      }
      if (info.method === 'POST' && !id) {
        state.seq += 1
        // Jak w bazie: para (pielgrzymka, slug) jest unikalna, a id można podać z góry.
        const taken = [...bucket.values()].some(
          (record) => record.pilgrimage === body.pilgrimage && record.slug === body.slug,
        )
        if (taken) return send(400, { message: 'Slug zajęty' })
        const created = { ...body, id: body.id ?? `${collection}-${state.seq}` }
        bucket.set(created.id, created)
        state.writes.push({ method: 'POST', collection, id: created.id, body })
        return send(200, created)
      }
      if (info.method === 'PATCH' && id) {
        const existing = bucket.get(id)
        if (!existing) return send(404, { message: 'Nie znaleziono rekordu' })
        const updated = { ...existing, ...body }
        bucket.set(id, updated)
        state.writes.push({ method: 'PATCH', collection, id, body })
        return send(200, updated)
      }
      if (info.method === 'DELETE' && id) {
        if (!bucket.has(id)) return send(404, { message: 'Nie znaleziono rekordu' })
        bucket.delete(id)
        state.writes.push({ method: 'DELETE', collection, id })
        return send(204)
      }
    }

    return send(404, { message: `Nieznana ścieżka ${info.method} ${info.path}` })
  })

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  const url = `http://127.0.0.1:${port}`
  return {
    url,
    state,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

function runImport(args, pbUrl) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], {
      env: { ...process.env, ...ENV, PB_URL: pbUrl },
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let stdout = ''
    let stderr = ''
    child.stdout.on('data', (chunk) => {
      stdout += chunk
    })
    child.stderr.on('data', (chunk) => {
      stderr += chunk
    })
    child.on('error', reject)
    child.on('close', (code) => resolve({ code, stdout, stderr }))
  })
}

test('content-import: dry-run waliduje plik i nie wysyła żadnego żądania', async () => {
  const pb = await startFakePb()
  try {
    const result = await runImport(['--file', VALID], pb.url)
    assert.equal(result.code, 0, result.stderr)
    assert.equal(pb.state.requests.length, 0)
    assert.match(result.stdout, /DRY-RUN/)
    assert.match(result.stdout, /nic nie zapisano/)
  } finally {
    await pb.close()
  }
})

test('content-import: invalid.json --write kończy się kodem 1 bez zapisów', async () => {
  const pb = await startFakePb()
  try {
    const result = await runImport([`--file=${INVALID}`, '--write'], pb.url)
    assert.equal(result.code, 1)
    assert.equal(pb.state.writes.length, 0)
    assert.match(result.stderr, /body: HTML/)
  } finally {
    await pb.close()
  }
})

test('content-import: dwukrotny --write jest idempotentny', async () => {
  const pb = await startFakePb()
  try {
    const first = await runImport(['--file', VALID, '--write'], pb.url)
    assert.equal(first.code, 0, first.stderr)
    assert.match(first.stdout, /utworzone=3 zaktualizowane=0 odrzucone=0/)
    const countsAfterFirst = {
      songs: pb.state.records.songs.size,
      prayers: pb.state.records.prayers.size,
    }
    assert.equal(countsAfterFirst.songs, 2)
    assert.equal(countsAfterFirst.prayers, 1)

    const writesBeforeSecond = pb.state.writes.length
    const second = await runImport(['--file', VALID, '--write'], pb.url)
    assert.equal(second.code, 0, second.stderr)
    assert.match(second.stdout, /utworzone=0 zaktualizowane=3 odrzucone=0/)
    assert.equal(pb.state.records.songs.size, countsAfterFirst.songs)
    assert.equal(pb.state.records.prayers.size, countsAfterFirst.prayers)
    const secondWrites = pb.state.writes.slice(writesBeforeSecond)
    assert.equal(
      secondWrites.some((write) => write.method === 'POST'),
      false,
    )
  } finally {
    await pb.close()
  }
})

test('content-import: slug pielgrzymki ze znakiem \\ i apostrofem trafia do właściwego rekordu', async () => {
  const slug = "rok'2026\\"
  const pb = await startFakePb()
  pb.state.pilgrimages.set(slug, { id: 'pil-2', slug })
  const dir = mkdtempSync(join(tmpdir(), 'content-import-'))
  try {
    const catalog = JSON.parse(readFileSync(VALID, 'utf8'))
    for (const item of catalog.items) item.pilgrimage_slug = slug
    const file = join(dir, 'catalog.json')
    writeFileSync(file, JSON.stringify(catalog))
    const result = await runImport(['--file', file, '--write'], pb.url)
    assert.equal(result.code, 0, result.stderr)
    assert.ok(pb.state.writes.length > 0)
    assert.ok(pb.state.writes.every((write) => write.body.pilgrimage === 'pil-2'))
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await pb.close()
  }
})

test('content-import: błąd 400 przy zapisie cofa utworzone i zaktualizowane rekordy', async () => {
  const pb = await startFakePb()
  pb.state.records.songs.set(OLD_SONG.id, { ...OLD_SONG })
  pb.state.fail = (info) =>
    info.method === 'POST' && info.path === '/api/collections/prayers/records' ? 400 : null
  try {
    const result = await runImport(['--file', VALID, '--write'], pb.url)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /prayer\/testowa-modlitwa/)
    assert.match(result.stderr, /400/)
    assert.match(result.stderr, /nic nie zostało zmienione/)

    assert.equal(pb.state.records.prayers.size, 0)
    assert.equal(pb.state.records.songs.size, 1)
    const restored = pb.state.records.songs.get(OLD_SONG.id)
    assert.equal(restored.title, OLD_SONG.title)
    assert.equal(restored.category, OLD_SONG.category)
    assert.deepEqual(restored.lines, OLD_SONG.lines)
    assert.deepEqual(restored.tags, OLD_SONG.tags)
    assert.equal(restored.is_published, true)
    assert.equal(restored.source_url, OLD_SONG.source_url)
  } finally {
    await pb.close()
  }
})

test('content-import: nieudane cofnięcie zgłasza kolekcję i id rekordu', async () => {
  const pb = await startFakePb()
  pb.state.records.songs.set(OLD_SONG.id, { ...OLD_SONG })
  pb.state.fail = (info) => {
    if (info.method === 'POST' && info.path === '/api/collections/prayers/records') return 400
    if (
      info.method === 'PATCH' &&
      info.path === '/api/collections/songs/records/song-1' &&
      info.body?.title === OLD_SONG.title
    ) {
      return 400
    }
    return null
  }
  try {
    const result = await runImport(['--file', VALID, '--write'], pb.url)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /songs\/song-1/)
    assert.equal(pb.state.records.prayers.size, 0)
    assert.equal(pb.state.records.songs.has(OLD_SONG.id), true)
    assert.equal(pb.state.records.songs.get(OLD_SONG.id).title, 'Testowa pieśń poranna')
  } finally {
    await pb.close()
  }
})

for (const [name, method, path] of [
  ['utworzenia', 'POST', '/api/collections/prayers/records'],
  ['aktualizacji', 'PATCH', '/api/collections/songs/records/song-1'],
]) {
  test(`content-import: zerwane połączenie po zapisie (${name}) też jest cofane`, async () => {
    const pb = await startFakePb()
    pb.state.records.songs.set(OLD_SONG.id, { ...OLD_SONG })
    let dropped = false
    pb.state.dropReply = (info) => {
      if (dropped || info.method !== method || info.path !== path) return false
      dropped = true
      return true
    }
    try {
      const result = await runImport(['--file', VALID, '--write'], pb.url)
      assert.equal(result.code, 1)
      assert.equal(dropped, true)
      assert.match(result.stderr, /nic nie zostało zmienione/)
      assert.equal(pb.state.records.prayers.size, 0)
      assert.deepEqual([...pb.state.records.songs.values()], [OLD_SONG])
    } finally {
      await pb.close()
    }
  })
}

for (const [name, reply] of [
  ['serwer odrzuca zajęty slug', null],
  ['brak odpowiedzi serwera', 502],
]) {
  test(`content-import: cofanie nie usuwa rekordu innej osoby (${name})`, async () => {
    const pb = await startFakePb()
    const foreign = { id: 'cudzy', pilgrimage: 'pil-1', slug: 'testowa-modlitwa', title: 'Cudza' }
    pb.state.fail = (info) => {
      if (info.method !== 'POST' || info.path !== '/api/collections/prayers/records') return null
      pb.state.records.prayers.set(foreign.id, foreign)
      return reply
    }
    try {
      const result = await runImport(['--file', VALID, '--write'], pb.url)
      assert.equal(result.code, 1)
      assert.match(result.stderr, /nic nie zostało zmienione/)
      assert.deepEqual([...pb.state.records.prayers.values()], [foreign])
      assert.equal(pb.state.records.songs.size, 0)
    } finally {
      await pb.close()
    }
  })
}

test('content-import: brak pielgrzymki dla jednego rekordu = zero zapisów', async () => {
  const pb = await startFakePb()
  const dir = mkdtempSync(join(tmpdir(), 'content-import-'))
  const file = join(dir, 'catalog.json')
  const catalog = JSON.parse(readFileSync(VALID, 'utf8'))
  catalog.items.at(-1).pilgrimage_slug = 'nie-ma-takiej'
  writeFileSync(file, JSON.stringify(catalog))
  try {
    const result = await runImport(['--file', file, '--write'], pb.url)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /prayer\/testowa-modlitwa.*nie-ma-takiej/)
    assert.equal(pb.state.writes.length, 0)
  } finally {
    rmSync(dir, { recursive: true, force: true })
    await pb.close()
  }
})

test('content-import: --file bez ścieżki nie importuje domyślnego katalogu', async () => {
  const pb = await startFakePb()
  try {
    const result = await runImport(['--file', '--write'], pb.url)
    assert.equal(result.code, 1)
    assert.match(result.stderr, /--file/)
    assert.equal(pb.state.requests.length, 0)
  } finally {
    await pb.close()
  }
})
