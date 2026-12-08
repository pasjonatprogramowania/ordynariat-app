// Statyczne kontrole współdzielonej konfiguracji Claude Code (AGENTS.md § 3 i § 5).
// Pilnują, żeby reguły deny/ask chroniące sekrety i operacje na GitHubie
// nie zniknęły przy kolejnych zmianach.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..')
const read = (path) => readFileSync(join(ROOT, path), 'utf8')
const settings = JSON.parse(read('.claude/settings.json'))
const { deny = [], ask = [], allow = [] } = settings.permissions ?? {}

test('deny blokuje odczyt sekretów, kluczy i baz danych', () => {
  for (const rule of [
    'Read(**/.env)',
    'Read(**/.env.local)',
    'Read(**/.env.production)',
    'Read(**/.env.test)',
    'Read(**/.env.e2e)',
    'Read(**/pb_data/**)',
    'Read(**/*.pem)',
    'Read(**/*.key)',
    'Read(**/*.db*)',
  ]) {
    assert.ok(deny.includes(rule), `brak deny: ${rule}`)
  }
})

test('deny blokuje force push we wszystkich formach i merge PR', () => {
  for (const rule of [
    'Bash(git push --force*)',
    'Bash(git push -f*)',
    'Bash(git push +*)',
    'Bash(git push * +*)',
    'Bash(git push -uf*)',
    'Bash(git push -fu*)',
    'Bash(git -C * push --force*)',
    'Bash(git -C * push +*)',
    'Bash(gh pr merge*)',
    'Bash(docker push*)',
    'Bash(npm publish*)',
    'mcp__github__merge_pull_request',
    'mcp__filesystem__*',
  ]) {
    assert.ok(deny.includes(rule), `brak deny: ${rule}`)
  }
})

test('ask obejmuje operacje zapisujące do zdalnego repo (AGENTS.md § 3.1)', () => {
  for (const rule of [
    'Bash(git push*)',
    'Bash(git -C * push*)',
    'Bash(git -c * push*)',
    'Bash(git tag*)',
    'Bash(git remote set-url*)',
    'Bash(gh pr create*)',
    'Bash(gh pr close*)',
    'Bash(gh issue comment*)',
    'Bash(gh repo edit*)',
    'Bash(gh secret *)',
    'Bash(gh api *)',
    'mcp__github__*',
  ]) {
    assert.ok(ask.includes(rule), `brak ask: ${rule}`)
  }
})

test('konfiguracja nie luzuje zabezpieczeń ani nie zawiera ścieżek prywatnych', () => {
  assert.deepEqual(allow, [], 'współdzielone ustawienia nie mogą dodawać allow')
  const raw = read('.claude/settings.json')
  assert.doesNotMatch(raw, /[A-Za-z]:[\\/]+Users[\\/]/i)
  assert.doesNotMatch(raw, /\/home\/[^/*]+\//)
  assert.doesNotMatch(raw, /@[a-z0-9-]+\.[a-z]{2,}/i)
})

test('katalogi worktree są ignorowane przez git i ESLint', () => {
  const gitignore = read('.gitignore').split(/\r?\n/)
  for (const entry of ['.worktree/', '.worktrees/', '.claude/worktrees/']) {
    assert.ok(gitignore.includes(entry), `brak w .gitignore: ${entry}`)
  }
  const eslint = read('eslint.config.js')
  for (const glob of ['.worktree/**', '.worktrees/**', '.claude/worktrees/**']) {
    assert.ok(eslint.includes(`'${glob}'`), `brak w eslint.config.js: ${glob}`)
  }
})
