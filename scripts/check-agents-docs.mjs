#!/usr/bin/env node
// Kontrola przewodnika dla agentów AI (N-09).
// Sprawdza: (a) odwołania `AGENTS.md § N[.M]` wskazują istniejące sekcje,
// (b) linki względne istnieją, (c) brak kopiowania >25 słów z AGENTS.md
// (poza blokami kodu — tam mieszka dozwolony szablon zgody z § 3.3),
// (d) komendy `npm run X` istnieją w package.json, a `node scripts/*.mjs` na dysku.
// Komendy `gh`/`git`/`docker` są dozwolone — wykonuje je człowiek.
// Użycie: node scripts/check-agents-docs.mjs
// Kod wyjścia: 0 = brak naruszeń, 1 = naruszenia.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { checkLink, extractLinks } from './lib/docs.mjs'

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
export const GUIDE_REL = 'docs/agents-przewodnik.md'
export const AGENTS_REL = 'AGENTS.md'
export const COPY_WINDOW = 25 // ciągi dłuższe niż 25 słów to naruszenie

function stripFences(text) {
  return text.replace(/```[\s\S]*?```/g, (m) => '\n'.repeat(m.split('\n').length - 1))
}

function tokensWithLines(text) {
  const tokens = []
  const lines = text.split('\n')
  let inFence = false
  lines.forEach((line, idx) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    for (const word of line.split(/\s+/).filter(Boolean)) {
      tokens.push({ word, line: idx + 1 })
    }
  })
  return tokens
}

function agentsSections(agentsText) {
  const sections = new Set()
  let inFence = false
  for (const line of agentsText.split('\n')) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      continue
    }
    if (inFence) continue
    let m = /^##\s+(\d+)\./.exec(line)
    if (m) {
      sections.add(m[1])
      continue
    }
    m = /^###\s+(\d+\.\d+)/.exec(line)
    if (m) sections.add(m[1])
  }
  return sections
}

export function checkAgentsDocs({ root = ROOT } = {}) {
  const issues = []
  const guidePath = join(root, GUIDE_REL)
  const agentsPath = join(root, AGENTS_REL)
  const guide = readFileSync(guidePath, 'utf8')
  const agents = readFileSync(agentsPath, 'utf8')

  // (a) odwołania do sekcji AGENTS.md
  const sections = agentsSections(agents)
  const refRe = /`?AGENTS\.md`?\s*§\s*(\d+(?:\.\d+)?)/g
  let refCount = 0
  const guideNoFence = stripFences(guide)
  while (refRe.exec(guideNoFence) !== null) {
    refCount += 1
  }
  const lines = guide.split('\n')
  let inFence = false
  lines.forEach((line, idx) => {
    if (/^\s*```/.test(line)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    const re = /`?AGENTS\.md`?\s*§\s*(\d+(?:\.\d+)?)/g
    let mm
    while ((mm = re.exec(line)) !== null) {
      if (!sections.has(mm[1])) {
        issues.push({
          file: guidePath,
          line: idx + 1,
          message: `odwołanie do nieistniejącej sekcji AGENTS.md § ${mm[1]}`,
        })
      }
    }
  })

  // (b) linki względne (używa scripts/lib/docs.mjs)
  for (const link of extractLinks(guide)) {
    const issue = checkLink({ file: guidePath, target: link.target, root })
    if (issue) issues.push({ file: guidePath, line: link.line, message: issue.message })
  }

  // (c) kopiowanie treści: okna >25 słów identyczne z AGENTS.md (poza blokami kodu)
  const agentsTokens = tokensWithLines(agents).map((t) => t.word)
  const guideTokens = tokensWithLines(guide)
  const windowSize = COPY_WINDOW + 1
  const agentsWindows = new Set()
  for (let i = 0; i + windowSize <= agentsTokens.length; i += 1) {
    agentsWindows.add(agentsTokens.slice(i, i + windowSize).join(' '))
  }
  for (let i = 0; i + windowSize <= guideTokens.length; i += 1) {
    const window = guideTokens
      .slice(i, i + windowSize)
      .map((t) => t.word)
      .join(' ')
    if (agentsWindows.has(window)) {
      issues.push({
        file: guidePath,
        line: guideTokens[i].line,
        message: `${windowSize} słów skopiowanych z AGENTS.md`,
      })
      break
    }
  }
  // (d) komendy: npm run X musi istnieć w package.json; node scripts/*.mjs na dysku.
  // Komendy gh/git/docker są dozwolone — wykonuje je człowiek ([tylko człowiek]).
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const scripts = new Set(Object.keys(pkg.scripts ?? {}))
  const guideLines = guide.split('\n')
  guideLines.forEach((line, idx) => {
    const re = /npm run ([\w:.-]+)/g
    let m2
    while ((m2 = re.exec(line)) !== null) {
      if (!scripts.has(m2[1])) {
        issues.push({
          file: guidePath,
          line: idx + 1,
          message: `nieznany skrypt npm run ${m2[1]}`,
        })
      }
    }
    const re2 = /node\s+(scripts\/[^\s)"']+\.mjs)/g
    let m3
    while ((m3 = re2.exec(line)) !== null) {
      if (!existsSync(join(root, m3[1]))) {
        issues.push({
          file: guidePath,
          line: idx + 1,
          message: `nieistniejący skrypt ${m3[1]}`,
        })
      }
    }
  })

  return { references: refCount, issues }
}

const invoked = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
if (invoked) {
  const { references, issues } = checkAgentsDocs({ root: ROOT })
  console.log(`odwołania do AGENTS.md: ${references}`)
  console.log(`naruszenia: ${issues.length}`)
  for (const issue of issues) {
    const rel = issue.file.replace(`${ROOT}\\`, '').replace(`${ROOT}/`, '')
    console.log(`${rel}:${issue.line}: ${issue.message}`)
  }
  if (issues.length > 0) process.exitCode = 1
}
