// Wspólne funkcje kontroli dokumentacji (N-01, N-03, N-09).
// Zero zależności: tylko node:fs i node:path.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

export const DEFAULT_SKIP_DIRS = [
  '.git',
  '.serena',
  '.worktree',
  '.worktrees',
  '.claude/worktrees',
  'dist',
  'coverage',
  'legacy',
  'docs/recon',
  'docs/superpowers',
  'src-cordova/www',
  'src-cordova/platforms',
  'src-cordova/plugins',
]

export const HISTORICAL_PATHS = ['legacy/', 'docs/recon/', 'docs/superpowers/']

export function walkMarkdown(dir = ROOT, { skipDirs = DEFAULT_SKIP_DIRS } = {}) {
  const out = []
  const walk = (current) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const abs = join(current, entry.name)
      const rel = relative(ROOT, abs).replaceAll('\\', '/')
      if (entry.isDirectory()) {
        // Workspaces mają własne node_modules, gdy wersje paczek się różnią (#787).
        if (entry.name === 'node_modules') continue
        if (skipDirs.some((skip) => rel === skip || rel.startsWith(`${skip}/`))) continue
        walk(abs)
      } else if (entry.isFile() && entry.name.endsWith('.md')) {
        out.push(abs)
      }
    }
  }
  walk(dir)
  return out.sort()
}

export function isHistorical(relPath) {
  return HISTORICAL_PATHS.some((prefix) => relPath.replaceAll('\\', '/').startsWith(prefix))
}

export function readText(file) {
  return readFileSync(file, 'utf8')
}

export function lineOfIndex(text, index) {
  return text.slice(0, index).split('\n').length
}

export function slugify(text) {
  return text
    .toLowerCase()
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s/g, '-')
}

export function headingsOf(markdown) {
  const anchors = new Set()
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = /^(#{1,6})\s+(.+?)\s*$/.exec(line)
    if (match) anchors.add(slugify(match[2]))
  }
  return anchors
}

const EXTERNAL = /^(?:[a-z][a-z0-9+.-]*:|#)/i

export function extractLinks(markdown) {
  const links = []
  let inFence = false
  const lines = markdown.split('\n')
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const withoutInlineCode = line.replace(/`[^`]*`/g, '')
    const re = /!?\[([^\]]*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g
    let match
    while ((match = re.exec(withoutInlineCode)) !== null) {
      links.push({ line: i + 1, text: match[1], target: match[2] })
    }
  }
  return links
}

export function checkLink({ file, line, target }) {
  if (EXTERNAL.test(target)) return null
  const [rawPath, rawAnchor] = target.split('#')
  const pathPart = decodeURI(rawPath ?? '')
  const targetFile = pathPart === '' ? file : resolve(dirname(file), pathPart)
  let stats
  try {
    stats = statSync(targetFile)
  } catch {
    return { file, line, message: `link prowadzi do nieistniejącego pliku: ${target}` }
  }
  if (rawAnchor && !stats.isDirectory() && targetFile.endsWith('.md')) {
    const anchors = headingsOf(readText(targetFile))
    const anchor = decodeURI(rawAnchor).toLowerCase()
    if (!anchors.has(anchor)) {
      return { file, line, message: `kotwica nie istnieje: ${target}` }
    }
  }
  return null
}

export function checkLinks({ files = walkMarkdown(), root = ROOT } = {}) {
  const issues = []
  for (const file of files) {
    const rel = relative(root, file).replaceAll('\\', '/')
    if (isHistorical(rel)) continue
    for (const link of extractLinks(readText(file))) {
      const issue = checkLink({ file, line: link.line, target: link.target, root })
      if (issue) issues.push(issue)
    }
  }
  return issues
}

export function formatIssues(issues) {
  return issues.map(
    (issue) => `${relative(ROOT, issue.file).replaceAll('\\', '/')}:${issue.line}: ${issue.message}`,
  )
}

export function readJson(file) {
  return JSON.parse(readText(file))
}

export function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

export function sectionBetween(markdown, startMarker, endMarker) {
  const start = markdown.indexOf(startMarker)
  const end = markdown.indexOf(endMarker)
  if (start === -1 || end === -1 || end < start) return null
  return markdown.slice(start + startMarker.length, end)
}

export function listSections(markdown, level = 2) {
  const prefix = '#'.repeat(level)
  const out = []
  let inFence = false
  for (const line of markdown.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const match = new RegExp(`^${prefix}\\s+(.+?)\\s*$`).exec(line)
    if (match) out.push(match[1])
  }
  return out
}
