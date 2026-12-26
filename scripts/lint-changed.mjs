// Lint only files changed vs HEAD (staged, unstaged, untracked). Fast gate check; full `npm run lint` stays in CI.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const git = (...a) => execFileSync('git', a, { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean)
const files = [
  ...git('diff', '--name-only', '--diff-filter=ACMR', 'HEAD'),
  ...git('ls-files', '--others', '--exclude-standard'),
].filter((f, i, all) => all.indexOf(f) === i && /\.(m?[jt]sx?|vue)$/.test(f) && existsSync(f))

if (!files.length) {
  console.log('lint-changed: no changed lintable files')
  process.exit(0)
}
// Bez powłoki: nazwa pliku trafia do ESLint jako argument, a nie jako fragment polecenia.
const eslint = fileURLToPath(new URL('./bin/eslint.js', import.meta.resolve('eslint/package.json')))
const r = spawnSync(process.execPath, [eslint, '--no-warn-ignored', ...files], { stdio: 'inherit' })
process.exit(r.status ?? 1)
