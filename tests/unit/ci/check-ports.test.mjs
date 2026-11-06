// Test wykrywania zajętych portów przed startem stosu (A-16).
// `probe` jest wstrzykiwane, więc test nie zależy od procesów na maszynie;
// osobny przypadek używa prawdziwego gniazda na porcie efemerycznym.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { checkPorts, DEFAULT_PORTS } from '../../../scripts/check-ports.mjs'

test('wykrywa zajęty port i zwraca czytelny konflikt', async () => {
  const probe = async (port, host) => port === 8080 && host === '127.0.0.1'
  const { conflicts } = await checkPorts({ ports: [8080, 8090], hosts: ['127.0.0.1'], probe })

  assert.deepEqual(conflicts, [{ port: 8080, host: '127.0.0.1' }])
})

test('brak konfliktów, gdy wszystkie porty są wolne', async () => {
  const { conflicts } = await checkPorts({
    ports: DEFAULT_PORTS,
    hosts: ['127.0.0.1', '::1'],
    probe: async () => false,
  })

  assert.deepEqual(conflicts, [])
})

test('prawdziwe gniazdo na porcie efemerycznym jest wykrywane', async (t) => {
  const server = net.createServer()
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  t.after(() => server.close())

  const { port } = server.address()
  const { conflicts } = await checkPorts({ ports: [port], hosts: ['127.0.0.1'] })

  assert.deepEqual(conflicts, [{ port, host: '127.0.0.1' }])
})

test('wolny port efemeryczny nie jest konfliktem', async () => {
  const server = net.createServer()
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  await new Promise((resolve) => server.close(resolve))

  const { conflicts } = await checkPorts({ ports: [port], hosts: ['127.0.0.1'] })

  assert.deepEqual(conflicts, [])
})
