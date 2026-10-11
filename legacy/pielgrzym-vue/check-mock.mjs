// Sprawdza mocka: kształt 1:1 z lokalnym JSON, CORS, 404. Uruchom: node check-mock.mjs
import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import assert from 'node:assert'

const mock = spawn(process.execPath, ['mock-server.mjs'], { stdio: 'ignore' })
await new Promise((r) => setTimeout(r, 800))
try {
  for (const name of ['songs', 'plan']) {
    const r = await fetch(`http://localhost:3000/api/${name}`)
    assert.equal(r.status, 200, name)
    assert.equal(r.headers.get('access-control-allow-origin'), '*', name + ' CORS')
    assert.deepEqual(await r.json(), JSON.parse(readFileSync(`./src/data/${name}.json`, 'utf8')))
    console.log(`GET /api/${name}: OK, kształt 1:1`)
  }
  const nf = await fetch('http://localhost:3000/api/xxx')
  assert.equal(nf.status, 404)
  console.log('GET /api/xxx: 404 OK')
} finally {
  mock.kill()
}
console.log('mock OK')
