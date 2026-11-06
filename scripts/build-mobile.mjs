/**
 * Build aplikacji Android przez Cordova.
 *
 * UI buduje Vite do osobnych katalogów `apps/web/dist-mobile` i
 * `apps/admin/dist-mobile`, a Cordova pakuje je do `src-cordova/www`.
 * Webowy `dist` (history mode, PWA) nie jest nadpisywany. Wymagane jest
 * jawne `VITE_PB_URL` - adres API widziany z emulatora/telefonu.
 *
 * Dwa profile (ADR-0033 pkt 6, A-08/A-09):
 * - dev (domyślny): `scheme=http`, cleartext, API może być HTTP (emulator);
 * - release: `scheme=https`, cleartext wyłączony, API wyłącznie HTTPS, CSP
 *   w APK, wąski `allow-intent`, podpis keystore'em z env i versionCode
 *   podany przy buildzie.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assertCspMeta } from './csp.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Osobne katalogi mobilne: build APK nie nadpisuje webowego `dist`, z którego
// korzysta job web/Lighthouse (A-16). `dist` zostaje w history mode.
export const WEB_DIST = join(ROOT, 'apps', 'web', 'dist')
export const WEB_MOBILE_DIST = join(ROOT, 'apps', 'web', 'dist-mobile')
export const ADMIN_DIST = join(ROOT, 'apps', 'admin', 'dist')
export const ADMIN_MOBILE_DIST = join(ROOT, 'apps', 'admin', 'dist-mobile')
export const MOBILE_PROFILE_FILE = 'mobile-build.json'
const CORDOVA_DIR = join(ROOT, 'src-cordova')
const CORDOVA_CONFIG = join(CORDOVA_DIR, 'config.xml')
const CORDOVA_WWW = join(CORDOVA_DIR, 'www')
const CORDOVA_INDEX = join(CORDOVA_WWW, 'index.html')
const CORDOVA_ADMIN_INDEX = join(CORDOVA_WWW, 'admin', 'index.html')
const CORDOVA_PACKAGE = JSON.parse(readFileSync(join(CORDOVA_DIR, 'package.json'), 'utf8'))
const RELEASE_BUILD_CONFIG = join(CORDOVA_DIR, 'build-release.local.json')
const APK_PATHS = {
  dev: join(CORDOVA_DIR, 'platforms', 'android', 'app', 'build', 'outputs', 'apk', 'debug', 'app-debug.apk'),
  release: join(
    CORDOVA_DIR,
    'platforms',
    'android',
    'app',
    'build',
    'outputs',
    'apk',
    'release',
    'app-release.apk',
  ),
}

/** Pliki PWA, których nie ma sensu pakować do APK (brak rejestracji SW). */
const DEAD_PWA_ARTIFACTS = ['sw.js', 'manifest.webmanifest']

export const MOBILE_PROFILES = ['dev', 'release']

/**
 * W Cordowie strona działa pod `http://localhost/...` (scheme w `config.xml`),
 * więc ścieżki `/icons/...` trzeba zamienić na względne i dołożyć
 * `cordova.js`. Dla admina (`basePath = '/admin/'`) prefiks `/admin/` znika,
 * a pozostałe ścieżki rootowe schodzą o katalog wyżej (`../`).
 * Adresy `http(s)://` i `//` pozostają bez zmian.
 */
export const toCordovaPage = (html, basePath = '/') => {
  const base = basePath.replace(/\/$/, '')
  let out = html.replace(/\b(href|src)="([^"]*)"/g, (match, attr, value) => {
    if (!value.startsWith('/') || value.startsWith('//')) return match
    if (base && (value === base || value.startsWith(`${base}/`))) {
      return `${attr}="./${value.slice(base.length + 1)}"`
    }
    return `${attr}="${base ? '../' : './'}${value.slice(1)}"`
  })

  // Manifest PWA jest usuwany z www — link w HTML byłby martwy.
  out = out.replace(/[ \t]*<link\b[^>]*\brel="manifest"[^>]*>\s*/i, '')

  const scriptSrc = base ? '../cordova.js' : 'cordova.js'
  if (!out.includes(`src="${scriptSrc}"`)) {
    const script = `  <script src="${scriptSrc}"></script>\n`
    out = out.includes('</body>') ? out.replace('</body>', `${script}</body>`) : `${out}\n${script}`
  }
  return out
}

export const toCordovaIndex = (html) => toCordovaPage(html, '/')

const hasAnyFile = (dir) => {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isFile()) return true
    if (entry.isDirectory() && hasAnyFile(join(dir, entry.name))) return true
  }
  return false
}

/**
 * Wymusza kompletność pakietu przed uruchomieniem Gradle. `requireDocuments`
 * można wyłączyć jawnie przez `MOBILE_REQUIRE_DOCUMENTS=false` (profil bez
 * treści), ale nigdy przez ciche pominięcie.
 */
export const validateCordovaWww = ({ wwwDir, requireDocuments = true }) => {
  if (!wwwDir) throw new Error('validateCordovaWww: brak katalogu www.')

  const index = join(wwwDir, 'index.html')
  if (!existsSync(index)) throw new Error(`Brak ${index}.`)
  if (!/src="(?:\.\.\/)?cordova\.js"/.test(readFileSync(index, 'utf8'))) {
    throw new Error(`Brak cordova.js w ${index}.`)
  }

  const adminIndex = join(wwwDir, 'admin', 'index.html')
  if (!existsSync(adminIndex)) throw new Error(`Brak ${adminIndex}.`)
  if (!/src="(?:\.\.\/)?cordova\.js"/.test(readFileSync(adminIndex, 'utf8'))) {
    throw new Error(`Brak cordova.js w ${adminIndex}.`)
  }

  const documents = join(wwwDir, 'documents')
  if (requireDocuments && (!existsSync(documents) || !hasAnyFile(documents))) {
    throw new Error(
      `Brak dokumentów w ${documents}. Dodaj docs/to_display albo ustaw MOBILE_REQUIRE_DOCUMENTS=false.`,
    )
  }

  for (const artifact of DEAD_PWA_ARTIFACTS) {
    const path = join(wwwDir, artifact)
    if (existsSync(path)) {
      throw new Error(`Martwy artefakt PWA w APK: ${path}.`)
    }
  }
}

/** Usuwa pliki PWA wygenerowane przez Vite, zanim trafią do APK. */
export const removePwaArtifacts = (wwwDir) => {
  for (const artifact of DEAD_PWA_ARTIFACTS) {
    rmSync(join(wwwDir, artifact), { force: true })
  }
}

const fail = (message) => {
  throw new Error(message)
}

const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

/** Metadane artefaktu — sprawdzane bez Gradle przez check-mobile-artifact.mjs. */
export const mobileProfile = ({ apiUrl, demoAccounts, requireDocuments = true }) => ({
  apiUrl,
  routerMode: 'hash',
  demoAccounts: String(demoAccounts).trim().toLowerCase() === 'true',
  documents: requireDocuments !== false,
})
/** Profil z argumentów: `--release` włącza release, `--dev` to jawny dev. */
export const parseProfile = (argv = process.argv.slice(2)) => {
  const requested = argv.filter((arg) => arg === '--dev' || arg === '--release')
  if (requested.includes('--dev') && requested.includes('--release')) {
    fail('Wybierz jeden profil: --dev albo --release.')
  }
  return requested.includes('--release') ? 'release' : 'dev'
}

/**
 * Waliduje wejście builda bez dotykania Gradle. Release wymaga HTTPS i
 * rosnącego numeru kompilacji; dev dopuszcza HTTP i numery domyślne.
 */
export const resolveMobileBuild = ({ profile = 'dev', env = process.env } = {}) => {
  if (!MOBILE_PROFILES.includes(profile)) {
    fail(`Nieznany profil mobilny: ${profile}.`)
  }

  const apiUrl = env.VITE_PB_URL?.trim()
  if (!apiUrl) {
    fail('Ustaw VITE_PB_URL na adres API widziany z urządzenia, np. http://10.0.2.2:8080 dla emulatora.')
  }
  let parsedApi
  try {
    parsedApi = new URL(apiUrl)
  } catch {
    fail('VITE_PB_URL musi być pełnym adresem http(s).')
  }
  if (parsedApi.protocol !== 'http:' && parsedApi.protocol !== 'https:') {
    fail('VITE_PB_URL musi być pełnym adresem http(s).')
  }
  if (parsedApi.username || parsedApi.password) {
    fail('VITE_PB_URL nie może zawierać danych logowania.')
  }
  if (profile === 'release' && parsedApi.protocol !== 'https:') {
    fail('Profil release wymaga VITE_PB_URL z https://... (HTTP jest tylko w profilu dev).')
  }

  const versionName = env.MOBILE_VERSION_NAME?.trim() || CORDOVA_PACKAGE.version
  if (!/^[0-9A-Za-z][0-9A-Za-z._+-]*$/.test(versionName)) {
    fail('MOBILE_VERSION_NAME musi być poprawną nazwą wersji (bez spacji i cudzysłowów).')
  }

  const versionCode =
    env.MOBILE_VERSION_CODE?.trim() || (profile === 'release' ? env.GITHUB_RUN_NUMBER?.trim() : '') || ''
  if (profile === 'release' && !versionCode) {
    fail(
      'Profil release wymaga MOBILE_VERSION_CODE (albo GITHUB_RUN_NUMBER) — numer musi rosnąć przy każdej publikacji.',
    )
  }
  if (versionCode && (!/^[1-9]\d*$/.test(versionCode) || Number(versionCode) > 2100000000)) {
    fail('MOBILE_VERSION_CODE musi być liczbą całkowitą z zakresu 1..2100000000.')
  }

  const demoRaw = (env.VITE_DEMO_ACCOUNTS ?? '').trim().toLowerCase()
  if (profile === 'release' && (demoRaw === 'true' || demoRaw === '1')) {
    fail('Profil release nie może zawierać kont demo (VITE_DEMO_ACCOUNTS).')
  }

  return {
    profile,
    apiUrl,
    versionName,
    versionCode: versionCode || null,
    demoAccounts: profile === 'dev' ? env.VITE_DEMO_ACCOUNTS?.trim() || 'true' : 'false',
  }
}

const setWidgetAttribute = (tag, name, value) => {
  const safe = String(value).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  const attribute = new RegExp(`\\s${name}="[^"]*"`)
  return attribute.test(tag)
    ? tag.replace(attribute, ` ${name}="${safe}"`)
    : tag.replace(/\s*>$/, ` ${name}="${safe}">`)
}

/**
 * Generuje profilową wersję `config.xml`. Release zmienia scheme i cleartext,
 * usuwa szerokie `allow-intent` i ustawia wersję aplikacji. Wersja dev zostaje
 * na HTTP, bo emulator łączy się z API po HTTP.
 */
export const applyConfigProfile = (xml, profile, { versionName, versionCode } = {}) => {
  if (!MOBILE_PROFILES.includes(profile)) {
    fail(`Nieznany profil mobilny: ${profile}.`)
  }
  if (!versionName) {
    fail('applyConfigProfile: brak versionName.')
  }

  let out = xml.replace(/<widget\b[^>]*>/, (tag) => {
    let next = setWidgetAttribute(tag, 'version', versionName)
    if (versionCode) next = setWidgetAttribute(next, 'android-versionCode', String(versionCode))
    return next
  })

  if (profile === 'release') {
    out = out
      .replace(
        /<preference\s+name="scheme"\s+value="http"\s*\/>/i,
        '<preference name="scheme" value="https" />',
      )
      .replace(/android:usesCleartextTraffic="true"/g, 'android:usesCleartextTraffic="false"')
      .replace(/[ \t]*<allow-intent\s+href="https?:\/\/\*\/\*"\s*\/>\s*(?:\r?\n)?/g, '')
    assertReleaseConfig(out)
  }

  return out
}

/** Nie pozwala zbudować release z configiem dev (regresja bezpieczeństwa). */
export const assertReleaseConfig = (xml) => {
  if (!/<preference\s+name="scheme"\s+value="https"\s*\/>/.test(xml)) {
    fail('Profil release: config.xml musi ustawiać scheme=https.')
  }
  if (/usesCleartextTraffic="true"/.test(xml)) {
    fail('Profil release: config.xml nie może włączać usesCleartextTraffic.')
  }
  if (/<allow-intent\s+href="https?:\/\//.test(xml)) {
    fail('Profil release: allow-intent nie może przepuszczać http(s).')
  }
}

export const SIGNING_ENV = {
  keystore: 'ANDROID_KEYSTORE_PATH',
  storePassword: 'ANDROID_KEYSTORE_PASSWORD',
  alias: 'ANDROID_KEY_ALIAS',
  password: 'ANDROID_KEY_PASSWORD',
}

/**
 * Buduje zawartość tymczasowego `build.json` Cordovy z env. Hasła nigdy nie
 * trafiają do argumentów procesu ani do repozytorium.
 */
export const resolveSigningConfig = (env = process.env) => {
  const keystorePath = env.ANDROID_KEYSTORE_PATH?.trim()
  const alias = env.ANDROID_KEY_ALIAS?.trim()
  const storePassword = env.ANDROID_KEYSTORE_PASSWORD
  const password = env.ANDROID_KEY_PASSWORD
  const missing = [
    !keystorePath && SIGNING_ENV.keystore,
    !storePassword && SIGNING_ENV.storePassword,
    !alias && SIGNING_ENV.alias,
    !password && SIGNING_ENV.password,
  ].filter(Boolean)
  if (missing.length) {
    fail(`Profil release wymaga zmiennych: ${missing.join(', ')}.`)
  }

  const keystore = resolve(keystorePath)
  if (!existsSync(keystore)) {
    fail(`Plik keystore nie istnieje: ${keystore}`)
  }

  return {
    android: {
      release: { keystore, storePassword, alias, password },
    },
  }
}

/** Po buildzie sprawdza faktyczny manifest i config platformy (nie tylko źródło). */
export const validateReleasePlatform = (platformDir) => {
  const manifest = join(platformDir, 'app', 'src', 'main', 'AndroidManifest.xml')
  if (!existsSync(manifest)) {
    fail(`Brak manifestu Android: ${manifest}`)
  }
  const manifestXml = readFileSync(manifest, 'utf8')
  if (/android:usesCleartextTraffic="true"/.test(manifestXml)) {
    fail('Manifest release zawiera usesCleartextTraffic=true.')
  }
  const gpsFeature =
    manifestXml.match(/<uses-feature\b[^>]*android:name="android\.hardware\.location\.gps"[^>]*\/>/)?.[0] ??
    ''
  if (/android:required="true"/.test(gpsFeature)) {
    fail('Manifest release wymaga GPS (android.hardware.location.gps required=true).')
  }

  const platformConfig = join(platformDir, 'app', 'src', 'main', 'res', 'xml', 'config.xml')
  if (!existsSync(platformConfig)) {
    fail(`Brak config.xml platformy: ${platformConfig}`)
  }
  const platformXml = readFileSync(platformConfig, 'utf8')
  if (!/<preference\s+name="scheme"\s+value="https"\s*\/>/.test(platformXml)) {
    fail('Config platformy nie ustawia scheme=https.')
  }
  if (/<allow-intent\s+href="https?:\/\//.test(platformXml)) {
    fail('Config platformy release zawiera allow-intent dla http(s).')
  }
}

/**
 * Buduje `src-cordova/www` do `dist-mobile` (web bez PWA, admin pod /admin/).
 * Nie uruchamia Gradle; `--artifact` w CLI kończy pracę na tym etapie.
 */
export const assembleCordovaWww = ({ apiUrl, demoAccounts, requireDocuments = true }) => {
  execFileSync(npm, ['run', 'build:mobile', '-w', '@ordynariat/web'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      VITE_PB_URL: apiUrl,
      VITE_ROUTER_MODE: 'hash',
      VITE_DEMO_ACCOUNTS: demoAccounts,
      REQUIRE_DOCUMENTS: requireDocuments ? 'true' : '',
    },
  })

  if (!existsSync(join(WEB_MOBILE_DIST, 'index.html'))) {
    fail('Build web nie utworzył apps/web/dist-mobile/index.html.')
  }

  // Panel organizatora trafia do APK pod /admin/index.html. Hash router,
  // bo Cordova nie ma fallbacku SPA dla history mode (ADR-0032).
  execFileSync(npm, ['run', 'build:mobile', '-w', '@ordynariat/admin'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      VITE_BASE_PATH: '/admin/',
      VITE_PB_URL: apiUrl,
      VITE_ROUTER_MODE: 'hash',
      VITE_DEMO_ACCOUNTS: demoAccounts,
    },
  })
  if (!existsSync(join(ADMIN_MOBILE_DIST, 'index.html'))) {
    fail('Build admin nie utworzył apps/admin/dist-mobile/index.html.')
  }

  rmSync(CORDOVA_WWW, { recursive: true, force: true })
  cpSync(WEB_MOBILE_DIST, CORDOVA_WWW, { recursive: true })
  cpSync(ADMIN_MOBILE_DIST, join(CORDOVA_WWW, 'admin'), { recursive: true })
  removePwaArtifacts(CORDOVA_WWW)

  const mobileIndex = toCordovaPage(readFileSync(CORDOVA_INDEX, 'utf8'), '/')
  const mobileAdminIndex = toCordovaPage(readFileSync(CORDOVA_ADMIN_INDEX, 'utf8'), '/admin/')
  for (const [label, html] of [
    ['index.html', mobileIndex],
    ['admin/index.html', mobileAdminIndex],
  ]) {
    if (/\b(?:href|src)="\/(?!\/)/.test(html)) {
      fail(`Po transformacji zostały absolutne ścieżki zasobów w ${label}.`)
    }
    assertCspMeta(html, apiUrl)
  }
  writeFileSync(CORDOVA_INDEX, mobileIndex)
  writeFileSync(CORDOVA_ADMIN_INDEX, mobileAdminIndex)
  validateCordovaWww({ wwwDir: CORDOVA_WWW, requireDocuments })
  writeFileSync(
    join(CORDOVA_WWW, MOBILE_PROFILE_FILE),
    `${JSON.stringify(mobileProfile({ apiUrl, demoAccounts, requireDocuments }), null, 2)}\n`,
  )
}

const main = () => {
  const artifactOnly = process.argv.includes('--artifact')
  const profile = parseProfile()
  const options = resolveMobileBuild({ profile })
  const requireDocuments = process.env.MOBILE_REQUIRE_DOCUMENTS !== 'false'
  const originalConfig = artifactOnly ? null : readFileSync(CORDOVA_CONFIG, 'utf8')
  const mobileConfig = artifactOnly ? null : applyConfigProfile(originalConfig, profile, options)
  const signingConfig = profile === 'release' && !artifactOnly ? resolveSigningConfig() : null

  if (!artifactOnly) {
    const javaHome = process.env.JAVA_HOME?.trim()
    const javaBinary = process.platform === 'win32' ? 'java.exe' : 'java'
    if (!javaHome || !existsSync(join(javaHome, 'bin', javaBinary))) {
      fail('Ustaw JAVA_HOME na JDK 17+ (cordova-android 15 wymaga JDK 17).')
    }

    const androidHome = (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT)?.trim()
    if (!androidHome || !existsSync(androidHome)) {
      fail('Ustaw ANDROID_HOME na katalog Android SDK.')
    }

    if (!existsSync(join(CORDOVA_DIR, 'platforms', 'android'))) {
      fail(
        'Brak platformy Android. Uruchom najpierw: cd src-cordova && npx cordova platform add android@15.1.0',
      )
    }
  }

  assembleCordovaWww({
    apiUrl: options.apiUrl,
    demoAccounts: options.demoAccounts,
    requireDocuments,
  })

  if (artifactOnly) {
    console.log(`Artefakt www: ${CORDOVA_WWW}`)
    return
  }

  try {
    writeFileSync(CORDOVA_CONFIG, mobileConfig)
    if (signingConfig) {
      writeFileSync(RELEASE_BUILD_CONFIG, `${JSON.stringify(signingConfig, null, 2)}\n`, {
        mode: 0o600,
      })
    }

    const buildArgs =
      profile === 'release'
        ? [
            'run',
            'build:android:release',
            '--',
            '--buildConfig=build-release.local.json',
            '--',
            '--packageType=apk',
          ]
        : ['run', 'build:android']

    execFileSync(npm, buildArgs, {
      cwd: CORDOVA_DIR,
      stdio: 'inherit',
      shell: process.platform === 'win32',
      env: { ...process.env, MOBILE_PROFILE: profile },
    })
  } finally {
    writeFileSync(CORDOVA_CONFIG, originalConfig)
    rmSync(RELEASE_BUILD_CONFIG, { force: true })
  }

  const apkPath = APK_PATHS[profile]
  if (!existsSync(apkPath)) {
    fail(`Cordova nie utworzyła APK w oczekiwanej ścieżce: ${apkPath}`)
  }
  if (signingConfig) {
    validateReleasePlatform(join(CORDOVA_DIR, 'platforms', 'android'))
  }
  console.log(`APK (${profile}): ${apkPath}`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
