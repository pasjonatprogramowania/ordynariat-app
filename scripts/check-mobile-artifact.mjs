#!/usr/bin/env node
/**
 * Bramka artefaktu mobilnego (A-13/A-16): sprawdza `src-cordova/www` bez
 * Gradle i bez urządzenia. Opcjonalnie weryfikuje też APK przez `aapt`
 * i `apksigner`, jeśli są dostępne.
 *
 * Uruchomienie:
 *   node scripts/check-mobile-artifact.mjs src-cordova/www
 *   node scripts/check-mobile-artifact.mjs src-cordova/www --apk <app-debug.apk>
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MOBILE_PROFILE_FILE, validateCordovaWww } from './build-mobile.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
export const DEFAULT_API_URL = 'http://10.0.2.2:8080'
export const ANDROID_PACKAGE = 'pl.ordynariat.pielgrzym'

const fail = (message) => {
  throw new Error(message)
}

const readText = (path) => readFileSync(path, 'utf8')

const collectJs = (assetsDir) => {
  if (!existsSync(assetsDir) || !statSync(assetsDir).isDirectory()) {
    fail(`Brak katalogu assets w ${assetsDir}.`)
  }
  return readdirSync(assetsDir)
    .filter((name) => name.endsWith('.js'))
    .map((name) => readText(join(assetsDir, name)))
    .join('\n')
}

const findAndroidTool = (name) => {
  const explicit = process.env[`${name.toUpperCase()}_PATH`]?.trim()
  if (explicit) return explicit

  const sdk = (process.env.ANDROID_HOME || process.env.ANDROID_SDK_ROOT)?.trim()
  if (sdk) {
    const buildTools = join(sdk, 'build-tools')
    if (existsSync(buildTools)) {
      const versions = readdirSync(buildTools).sort((left, right) =>
        right.localeCompare(left, undefined, { numeric: true }),
      )
      for (const version of versions) {
        for (const candidate of [
          join(buildTools, version, name),
          join(buildTools, version, `${name}.exe`),
          join(buildTools, version, `${name}.bat`),
        ]) {
          if (existsSync(candidate)) return candidate
        }
      }
    }
  }
  return name
}

const runTool = (tool, args) => {
  try {
    return execFileSync(tool, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      shell: process.platform === 'win32',
      timeout: 60_000,
    })
  } catch (error) {
    const details = error?.stderr?.toString?.().trim() || error?.message || String(error)
    fail(`Nie udało się uruchomić ${tool}: ${details}`)
  }
}

const validateApk = (apkPath) => {
  if (!existsSync(apkPath)) fail(`Brak APK: ${apkPath}.`)

  const badging = runTool(findAndroidTool('aapt'), ['dump', 'badging', apkPath])
  if (!badging.includes(`package: name='${ANDROID_PACKAGE}'`)) {
    fail(`APK nie ma pakietu ${ANDROID_PACKAGE}.`)
  }

  runTool(findAndroidTool('apksigner'), ['verify', '--print-certs', apkPath])
  return { packageName: ANDROID_PACKAGE }
}

/**
 * Sprawdza kompletny artefakt `www` (i opcjonalnie APK). Rzuca `Error`
 * z czytelnym komunikatem — CLI zamienia go na kod wyjścia 1.
 */
export const checkMobileArtifact = ({
  wwwDir,
  expectedApiUrl = DEFAULT_API_URL,
  expectDemoAccounts = true,
  apkPath,
}) => {
  if (!wwwDir) fail('Brak katalogu www.')

  const profilePath = join(wwwDir, MOBILE_PROFILE_FILE)
  if (!existsSync(profilePath)) fail(`Brak ${MOBILE_PROFILE_FILE} — build nie zapisał profilu.`)
  let profile
  try {
    profile = JSON.parse(readText(profilePath))
  } catch {
    fail(`${MOBILE_PROFILE_FILE} nie jest poprawnym JSON-em.`)
  }

  validateCordovaWww({ wwwDir, requireDocuments: profile.documents !== false })

  for (const relative of ['index.html', join('admin', 'index.html')]) {
    const html = readText(join(wwwDir, relative))
    if (/\b(?:href|src)="\/(?!\/)/.test(html)) {
      fail(`Absolutna ścieżka zasobu w ${relative} — w APK musi być względna.`)
    }
  }

  if (profile.routerMode !== 'hash') {
    fail(`Profil mobilny ma routerMode=${profile.routerMode ?? 'brak'}; wymagany hash.`)
  }
  if (profile.apiUrl !== expectedApiUrl) {
    fail(`Profil mobilny ma apiUrl=${profile.apiUrl ?? 'brak'}; oczekiwano ${expectedApiUrl}.`)
  }
  if (profile.demoAccounts !== expectDemoAccounts) {
    fail(`Profil mobilny ma demoAccounts=${profile.demoAccounts}; oczekiwano ${expectDemoAccounts}.`)
  }

  const bundle = collectJs(join(wwwDir, 'assets'))
  if (!bundle.includes(expectedApiUrl)) {
    fail(`Zbudowany JS nie zawiera adresu API ${expectedApiUrl}.`)
  }
  if (bundle.includes('http://localhost:8080')) {
    fail('Zbudowany JS zawiera http://localhost:8080 jako adres API (Android wymaga 10.0.2.2).')
  }

  const apk = apkPath ? validateApk(apkPath) : null
  return { profile, apk }
}

const main = () => {
  const args = process.argv.slice(2)
  const apkIndex = args.indexOf('--apk')
  const apkPath = apkIndex === -1 ? undefined : args[apkIndex + 1]
  const wwwArg = args.find((arg) => !arg.startsWith('--') && arg !== apkPath)
  const wwwDir = wwwArg ? resolve(ROOT, wwwArg) : join(ROOT, 'src-cordova', 'www')

  try {
    const result = checkMobileArtifact({
      wwwDir,
      expectedApiUrl: process.env.MOBILE_EXPECT_API_URL?.trim() || DEFAULT_API_URL,
      expectDemoAccounts: process.env.MOBILE_EXPECT_DEMO_ACCOUNTS !== 'false',
      apkPath,
    })
    console.log(
      `Artefakt mobilny OK: ${wwwDir} (hash, ${result.profile.apiUrl}, demo=${result.profile.demoAccounts})`,
    )
    if (result.apk) console.log(`APK OK: ${result.apk.packageName}`)
  } catch (error) {
    console.error(`BŁĄD artefaktu mobilnego: ${error.message}`)
    process.exit(1)
  }
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) main()
