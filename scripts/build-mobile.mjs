/**
 * Build aplikacji Android przez Cordova.
 *
 * UI buduje Vite do osobnych katalogów `apps/web/dist-mobile` i
 * `apps/admin/dist-mobile`, a Cordova pakuje je do `src-cordova/www`.
 * Webowy `dist` (history mode, PWA) nie jest nadpisywany. Wymagane jest
 * jawne `VITE_PB_URL` — adres API widziany z emulatora/telefonu.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Osobne katalogi mobilne: build APK nie nadpisuje webowego `dist`, z którego
// korzysta job web/Lighthouse (A-16). `dist` zostaje w history mode.
export const WEB_DIST = join(ROOT, 'apps', 'web', 'dist')
export const WEB_MOBILE_DIST = join(ROOT, 'apps', 'web', 'dist-mobile')
export const ADMIN_DIST = join(ROOT, 'apps', 'admin', 'dist')
export const ADMIN_MOBILE_DIST = join(ROOT, 'apps', 'admin', 'dist-mobile')
export const MOBILE_PROFILE_FILE = 'mobile-build.json'
const CORDOVA_DIR = join(ROOT, 'src-cordova')
const CORDOVA_WWW = join(CORDOVA_DIR, 'www')
const CORDOVA_INDEX = join(CORDOVA_WWW, 'index.html')
const CORDOVA_ADMIN_INDEX = join(CORDOVA_WWW, 'admin', 'index.html')
const APK_PATH = join(
  CORDOVA_DIR,
  'platforms',
  'android',
  'app',
  'build',
  'outputs',
  'apk',
  'debug',
  'app-debug.apk',
)

/** Pliki PWA, których nie ma sensu pakować do APK (brak rejestracji SW). */
const DEAD_PWA_ARTIFACTS = ['sw.js', 'manifest.webmanifest']

/**
 * Pod `file://`/Cordova ścieżki `/icons/...` wskazują na root systemu plików,
 * a nie na katalog aplikacji. Zamieniamy je na względne i dokładamy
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

  const apiUrl = process.env.VITE_PB_URL?.trim()
  if (!apiUrl) {
    fail('Ustaw VITE_PB_URL na adres API widziany z urządzenia, np. http://10.0.2.2:8080 dla emulatora.')
  }
  if (!/^https?:\/\//i.test(apiUrl)) {
    fail('VITE_PB_URL musi być pełnym adresem http(s).')
  }

  const requireDocuments = process.env.MOBILE_REQUIRE_DOCUMENTS !== 'false'
  // Debug APK to wariant dev (ADR-0033 pkt 6). Release (A-09) nie może
  // dziedziczyć kont demo — wtedy trzeba ustawić VITE_DEMO_ACCOUNTS=false.
  const demoAccounts = (process.env.VITE_DEMO_ACCOUNTS?.trim() || 'true').toLowerCase()
  if (demoAccounts !== 'true' && demoAccounts !== 'false') {
    fail('VITE_DEMO_ACCOUNTS musi być true albo false.')
  }

  assembleCordovaWww({ apiUrl, demoAccounts, requireDocuments })

  if (artifactOnly) {
    console.log(`Artefakt www: ${CORDOVA_WWW}`)
    return
  }

  execFileSync(npm, ['run', 'build:android'], {
    cwd: CORDOVA_DIR,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: process.env,
  })

  if (!existsSync(APK_PATH)) {
    fail(`Cordova nie utworzyła APK w oczekiwanej ścieżce: ${APK_PATH}`)
  }
  console.log(`APK: ${APK_PATH}`)
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
