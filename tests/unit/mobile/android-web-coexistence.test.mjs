// Współistnienie web i Android (A-16): web zostaje w history mode na
// localhost:8080, Android w hash mode na 10.0.2.2:8080, a build mobilny
// nie nadpisuje webowego `dist`.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import YAML from 'yaml'
import {
  ADMIN_DIST,
  ADMIN_MOBILE_DIST,
  mobileProfile,
  WEB_DIST,
  WEB_MOBILE_DIST,
} from '../../../scripts/build-mobile.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (...parts) => readFileSync(join(ROOT, ...parts), 'utf8')

test('mobilny i webowy build mają osobne katalogi wyjściowe', () => {
  const web = JSON.parse(read('apps', 'web', 'package.json'))
  const admin = JSON.parse(read('apps', 'admin', 'package.json'))

  assert.match(web.scripts['build:mobile'], /--outDir dist-mobile/)
  assert.match(admin.scripts['build:mobile'], /--outDir dist-mobile/)
  assert.doesNotMatch(web.scripts.build, /dist-mobile/)
  assert.doesNotMatch(admin.scripts.build, /dist-mobile/)
  assert.notEqual(WEB_MOBILE_DIST, WEB_DIST)
  assert.notEqual(ADMIN_MOBILE_DIST, ADMIN_DIST)
})

test('profil mobilny wymusza hash i API emulatora', () => {
  const profile = mobileProfile({ apiUrl: 'http://10.0.2.2:8080', demoAccounts: 'true' })

  assert.deepEqual(profile, {
    apiUrl: 'http://10.0.2.2:8080',
    routerMode: 'hash',
    demoAccounts: true,
    documents: true,
  })
})

test('router webowy domyślnie używa history, mobilny hash', () => {
  for (const app of ['web', 'admin']) {
    const router = read('apps', app, 'src', 'router', 'index.ts')
    assert.match(router, /createWebHistory/)
    assert.match(router, /VITE_ROUTER_MODE === 'hash'/)
    assert.match(router, /createWebHashHistory/)
  }
})

test('stack dev wystawia web na 8080, API na 8090 i akceptuje Host emulatora', () => {
  const override = YAML.parse(read('infra', 'docker', 'docker-compose.override.yml'))

  assert.ok(override.services.api.ports.map(String).includes('8090:8090'))
  assert.deepEqual(override.services.caddy.ports.map(String), ['8080:80', '8443:443'])
  assert.equal(override.services.caddy.environment.APP_ADDRESS, ':80')
  assert.equal(override.services.web.build.args.VITE_PB_URL, '${VITE_PB_URL:-http://localhost:8080}')
})

test('Cordova używa http://localhost i pakietu pl.ordynariat.pielgrzym', () => {
  const config = read('src-cordova', 'config.xml')

  assert.match(config, /id="pl\.ordynariat\.pielgrzym"/)
  assert.match(config, /<preference name="scheme" value="http" \/>/)
  assert.match(config, /<preference name="hostname" value="localhost" \/>/)
})
