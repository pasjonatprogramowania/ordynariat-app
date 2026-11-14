/**
 * Skaner kluczy i18n (T-13) — wyciąga klucze `t('…')` z kodu `apps/web/src`
 * i `apps/admin/src`, żeby testy mogły porównać je z `pl.json`.
 *
 * Rozpoznaje: `t('…')`, `t("…")`, `` t(`…`) `` bez interpolacji, `$t('…')`,
 * `te('…')` oraz `i18n.global.t('…')`. Szablon `` t(`prefix.${x}`) `` (i każdy
 * inny literał `` `prefix.${x}` `` o kształcie klucza) trafia do `dynamic`
 * jako prefiks. Literały `titleKey: '…'` w routerach też są kluczami — kod
 * wywołuje je przez `t(key)` z `route.meta.titleKey`.
 *
 * Pomija: `__tests__`, `node_modules`, `legacy` oraz pliki `*.spec.*` i
 * `*.test.*`. Nigdy nie skanuje `legacy/` (prototyp nie ma i18n, ADR-0001).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

export interface CollectedKeys {
  /** Klucz statyczny → miejsca użycia w postaci `plik:linia`. */
  used: Map<string, string[]>
  /**
   * Prefiksy kluczy budowanych dynamicznie (`plan.eventTypes.`) oraz
   * nierozwiązane wywołania (`plik:linia — t(key)`), do wglądu w teście.
   */
  dynamic: string[]
}

const SCAN_ROOTS = ['apps/web/src', 'apps/admin/src', 'packages/ui/src']
const SKIP_DIRS = new Set(['__tests__', '__mocks__', 'node_modules', 'legacy', 'dist'])

/** Literał o kształcie prefiksu klucza: `plan.eventTypes.` (z kropką na końcu). */
const PREFIX_SHAPE = /^[A-Za-z][\w$]*(?:\.[\w$]+)*\.$/

function* walkFiles(dir: string): Generator<string> {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry)
    const stat = statSync(full)
    if (stat.isDirectory()) {
      if (!SKIP_DIRS.has(entry)) yield* walkFiles(full)
    } else if (
      (entry.endsWith('.vue') || entry.endsWith('.ts')) &&
      !entry.includes('.spec.') &&
      !entry.includes('.test.')
    ) {
      yield full
    }
  }
}

function lineOf(src: string, index: number): number {
  return src.slice(0, index).split('\n').length
}

function pushUsed(used: Map<string, string[]>, key: string, loc: string): void {
  const list = used.get(key)
  if (list) {
    if (!list.includes(loc)) list.push(loc)
  } else {
    used.set(key, [loc])
  }
}

/**
 * Zbiera klucze i18n z kodu aplikacji.
 *
 * @param rootDir katalog główny repozytorium (domyślnie katalog roboczy)
 */
export function collectKeys(rootDir: string = process.cwd()): CollectedKeys {
  const used = new Map<string, string[]>()
  const dynamic = new Map<string, string[]>()

  const pushDynamic = (prefix: string, loc: string): void => {
    const list = dynamic.get(prefix)
    if (list) {
      if (!list.includes(loc)) list.push(loc)
    } else {
      dynamic.set(prefix, [loc])
    }
  }

  for (const root of SCAN_ROOTS) {
    for (const file of walkFiles(join(rootDir, root))) {
      const rel = relative(rootDir, file).split(sep).join('/')
      const src = readFileSync(file, 'utf8')

      // 1. Wywołania z literałem: t('…'), $t("…"), te(`…`), i18n.global.t('…').
      const staticRe =
        /(?:^|[^\w$.])(?:t|\$t|te|i18n\.global\.t)\(\s*('((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|`((?:[^`\\]|\\.)*)`)/g
      let m: RegExpExecArray | null
      while ((m = staticRe.exec(src)) !== null) {
        const raw = (m[2] ?? m[3] ?? m[4] ?? '').replace(/\\(.)/g, '$1')
        const loc = `${rel}:${lineOf(src, m.index)}`
        if (!raw) continue
        if (raw.includes('${')) {
          const head = raw.slice(0, raw.indexOf('${'))
          pushDynamic(PREFIX_SHAPE.test(head) ? head : `${loc} — t(\`${raw.slice(0, 40)}\`)`, loc)
        } else {
          pushUsed(used, raw, loc)
        }
      }

      // 2. Literały szablonowe budowane dynamicznie i przekazywane zmienną,
      //    np. const key = `accessLog.actions.${action}` + te(key).
      const templateRe = /`([A-Za-z][\w$]*(?:\.[\w$]+)+)\.\$\{/g
      while ((m = templateRe.exec(src)) !== null) {
        pushDynamic(`${m[1]}.`, `${rel}:${lineOf(src, m.index)}`)
      }

      // 3. Klucze tras: meta: { titleKey: '…' } — konsumowane przez t(key).
      const titleRe = /titleKey:\s*(['"])((?:(?!\1)[^\\]|\\.)*)\1/g
      while ((m = titleRe.exec(src)) !== null) {
        pushUsed(used, m[2], `${rel}:${lineOf(src, m.index)}`)
      }

      // 4. Nierozwiązane wywołania: t(key), te(raw) — do wglądu, bez prefiksu.
      const varRe = /(?:^|[^\w$.])(?:t|te)\(\s*[A-Za-z_$][\w$]*\s*[,)]/g
      while ((m = varRe.exec(src)) !== null) {
        pushDynamic(`${rel}:${lineOf(src, m.index)} — ${m[0].trim().slice(0, 24)}`, '')
      }
    }
  }

  const dynamicList: string[] = []
  for (const [prefix, locs] of [...dynamic.entries()].sort()) {
    const at = locs.filter(Boolean).join(' | ')
    dynamicList.push(at ? `${prefix}  ← ${at}` : prefix)
  }
  return { used, dynamic: dynamicList }
}

/** Spłaszcza zagnieżdżony słownik (`{a:{b:'x'}}` → `a.b`) do kluczy kropkowych. */
export function flattenMessages(
  node: unknown,
  prefix = '',
  out = new Map<string, unknown>(),
): Map<string, unknown> {
  if (node && typeof node === 'object' && !Array.isArray(node)) {
    for (const [key, value] of Object.entries(node as Record<string, unknown>)) {
      flattenMessages(value, prefix ? `${prefix}.${key}` : key, out)
    }
  } else if (prefix) {
    out.set(prefix, node)
  }
  return out
}
