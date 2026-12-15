// Konwencja commitów: AGENTS.md §4.2 (Conventional Commits).
// Typy i zakresy muszą być zgodne z AGENTS.md — pilnuje tego test
// tests/unit/ci/commitlint.spec.ts (po stronie zadania D-09).
//
// Uwaga: AGENTS.md §4.2 wymaga zakresu dla feat/fix, a commitlint nie ma
// reguły warunkowej per typ. Przyjmujemy ostrzejszą zasadę: zakres jest
// wymagany dla KAŻDEGO commita (scope-empty). Dzięki temu `feat: ...` bez
// zakresu nie przechodzi. `auth` jest dodatkowym zakresem, bo przykład
// z AGENTS.md (`feat(auth): ...`) musi pozostać poprawny.
export default {
  rules: {
    'type-enum': [
      2,
      'always',
      ['feat', 'fix', 'docs', 'style', 'refactor', 'perf', 'test', 'build', 'ci', 'chore', 'revert'],
    ],
    'scope-enum': [
      2,
      'always',
      [
        'api',
        'web',
        'admin',
        'ui',
        'shared',
        'api-client',
        'infra',
        'ci',
        'docs',
        'adr',
        'deps',
        'auth',
        'e2e',
      ],
    ],
    'scope-empty': [2, 'never'],
    'subject-empty': [2, 'never'],
    'subject-max-length': [2, 'always', 100],
    'header-max-length': [2, 'always', 110],
    'body-leading-blank': [2, 'always'],
    'footer-leading-blank': [2, 'always'],
    'type-case': [2, 'always', 'lower-case'],
  },
}
