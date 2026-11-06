/**
 * Build aplikacji Android przez Cordova.
 *
 * UI buduje Vite (jeden build dla PWA i mobile), a Cordova pakuje gotowe
 * `apps/web/dist` do `src-cordova/www` i uruchamia Gradle. Wymagane jest
 * jawne `VITE_PB_URL` — adres API widziany z emulatora/telefonu.
 */
import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const WEB_DIST = join(ROOT, 'apps', 'web', 'dist')
const ADMIN_DIST = join(ROOT, 'apps', 'admin', 'dist')
const CORDOVA_DIR = join(ROOT, 'src-cordova')
const CORDOVA_WWW = join(CORDOVA_DIR, 'www')
const CORDOVA_INDEX = join(CORDOVA_WWW, 'index.html')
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

/**
 * Pod `file://` ścieżki `/icons/...` wskazują na root systemu plików, a nie
 * na katalog aplikacji. Zamieniamy je na względne i dokładamy `cordova.js`.
 * Adresy `http(s)://` i `//` pozostają bez zmian.
 */
export const toCordovaIndex = (html) => {
  let out = html.replace(/\b(href|src)="\/(?!\/)/g, '$1="./')
  if (!out.includes('src="cordova.js"')) {
    const script = '  <script src="cordova.js"></script>\n'
    out = out.includes('</body>') ? out.replace('</body>', `${script}</body>`) : `${out}\n${script}`
  }
  return out
}

const fail = (message) => {
  throw new Error(message)
}

const main = () => {
  const javaHome = process.env.JAVA_HOME?.trim()
  const javaBinary = process.platform === 'win32' ? 'java.exe' : 'java'
  if (!javaHome || !existsSync(join(javaHome, 'bin', javaBinary))) {
    fail('Ustaw JAVA_HOME na JDK 17+ (cordova-android 15 wymaga JDK 17).')
  }

  const androidHome = (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT)?.trim()
  if (!androidHome || !existsSync(androidHome)) {
    fail('Ustaw ANDROID_HOME na katalog Android SDK.')
  }

  const apiUrl = process.env.VITE_PB_URL?.trim()
  if (!apiUrl) {
    fail('Ustaw VITE_PB_URL na adres API widziany z urządzenia, np. http://10.0.2.2:8080 dla emulatora.')
  }
  if (!/^https?:\/\//i.test(apiUrl)) {
    fail('VITE_PB_URL musi być pełnym adresem http(s).')
  }

  if (!existsSync(join(CORDOVA_DIR, 'platforms', 'android'))) {
    fail(
      'Brak platformy Android. Uruchom najpierw: cd src-cordova && npx cordova platform add android@15.1.0',
    )
  }

  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm'

  execFileSync(npm, ['run', 'build:mobile', '-w', '@ordynariat/web'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: { ...process.env, VITE_PB_URL: apiUrl, VITE_ROUTER_MODE: 'hash' },
  })

  if (!existsSync(join(WEB_DIST, 'index.html'))) {
    fail('Build web nie utworzył apps/web/dist/index.html.')
  }

  // Panel organizatora trafia do APK pod /admin/index.html. Hash router,
  // bo Cordova nie ma fallbacku SPA dla history mode (ADR-0032).
  execFileSync(npm, ['run', 'build', '-w', '@ordynariat/admin'], {
    cwd: ROOT,
    stdio: 'inherit',
    shell: process.platform === 'win32',
    env: {
      ...process.env,
      VITE_BASE_PATH: '/admin/',
      VITE_PB_URL: apiUrl,
      VITE_ROUTER_MODE: 'hash',
    },
  })
  if (!existsSync(join(ADMIN_DIST, 'index.html'))) {
    fail('Build admin nie utworzył apps/admin/dist/index.html.')
  }

  rmSync(CORDOVA_WWW, { recursive: true, force: true })
  cpSync(WEB_DIST, CORDOVA_WWW, { recursive: true })
  cpSync(ADMIN_DIST, join(CORDOVA_WWW, 'admin'), { recursive: true })

  const html = readFileSync(CORDOVA_INDEX, 'utf8')
  const mobileHtml = toCordovaIndex(html)
  if (/\b(?:href|src)="\/(?!\/)/.test(mobileHtml)) {
    fail('Po transformacji zostały absolutne ścieżki zasobów w index.html.')
  }
  writeFileSync(CORDOVA_INDEX, mobileHtml)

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
