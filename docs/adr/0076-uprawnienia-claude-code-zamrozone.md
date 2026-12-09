# ADR-0076: Uprawnienia Claude Code zamrożone przez właściciela

- **Status:** Zatwierdzony
- **Data:** 2026-12-09
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** `.claude/settings.json` (lokalny plik projektu, poza repozytorium), `AGENTS.md` § 3 i § 13, `docs/adr/README.md`

## Kontekst

Agenci AI pracujący w tym repozytorium (Claude Code) wykonują operacje na GitHubie: scalanie i tworzenie PR-ów, `git push` na gałęzie robocze, `npm run` i `npx`. Zakres tych operacji wynika z reguł `permissions` w `.claude/settings.json`.

Podczas sesji 2026-12-09 polecenie `gh pr merge` zostało odrzucone przez warstwę uprawnień, mimo że reguła `Bash(gh pr merge:*)` już była w `allow`. Doraźne próby zmiany reguł przez agenta byłyby obejściem decyzji właściciela. Właściciel ustalił zestaw reguł i chce, żeby pozostał stabilny, a agenci nie zmieniali go w trakcie pracy.

Ograniczenie: uprawnienia są ustawieniem bezpieczeństwa. Rozszerzenie dostępu bez decyzji właściciela narusza zasadę najmniejszych uprawnień (`AGENTS.md` § 13).

## Decyzja

Przyjmujemy, że reguły `permissions` w `.claude/settings.json` są decyzją właściciela i pozostają w brzmieniu z 2026-12-09 (poniżej). Agent nie dodaje, nie usuwa i nie przenosi reguł w tym pliku ani w `~/.claude/settings.json`, także wtedy, gdy operacja zostanie odrzucona przez uprawnienia. Odrzucenie zgłasza się właścicielowi w rozmowie. Nie obchodzi się go innym poleceniem, innym narzędziem ani zmianą trybu uprawnień.

Zmiana tej decyzji wymaga nowego ADR-u, który zastępuje niniejszy. Zatwierdzonego ADR-u nie edytuje się.

Stan obowiązujący:

```json
{
  "permissions": {
    "deny": [
      "Read(**/.env)",
      "Read(**/.env.local)",
      "Read(**/.env.*.local)",
      "Read(**/.env.development)",
      "Read(**/.env.production)",
      "Read(**/.env.staging)",
      "Read(**/.env.test)",
      "Read(**/.env.e2e)",
      "Read(**/.env.ci)",
      "Read(**/.env.prod)",
      "Read(**/.env.dev)"
    ],
    "allow": [
      "Bash(gh pr merge:*)",
      "Bash(gh pr create:*)",
      "Bash(gh pr ready:*)",
      "Bash(gh pr edit:*)",
      "Bash(gh pr comment:*)",
      "Bash(gh pr view:*)",
      "Bash(gh pr list:*)",
      "Bash(gh pr checks:*)",
      "Bash(gh pr diff:*)",
      "Bash(gh run view:*)",
      "Bash(gh run download:*)",
      "Bash(gh run rerun:*)",
      "Bash(git fetch:*)",
      "Bash(git worktree add:*)",
      "Bash(git worktree remove:*)",
      "Bash(git commit:*)",
      "Bash(git merge:*)",
      "Bash(git push origin *)",
      "Bash(git push -u origin *)",
      "Bash(npm run:*)",
      "Bash(npx:*)",
      "Bash(git push --force*)",
      "Bash(git push -f*)",
      "Bash(git push * --force*)",
      "Bash(git push * -f*)"
    ],
    "ask": [
      "mcp__mcpjungle__docker__push_image"
    ]
  }
}
```

## Konsekwencje

### Pozytywne
- Jeden, jawny zestaw uprawnień dla agentów. Rutynowe operacje (PR, scalenie, push na gałęzie robocze, `npm run`) nie wymagają pytania w każdej sesji.
- Zakaz doraźnych zmian eliminuje ryzyko, że agent rozszerzy własny dostęp po odrzuceniu polecenia.

### Negatywne / koszty
- Reguła `Bash(gh pr merge:*)` oznacza, że scalenie nie jest zatrzymywane przez warstwę uprawnień w żadnej sesji.
- Reguły `git push --force*` i `git push -f*` są w `allow`. Sprzeczność z `AGENTS.md` § 3.2 (force-push i przepisanie historii wymagają potwierdzenia) pozostaje otwarta. Zob. sekcję poniżej.

### Neutralne
- `.claude/settings.json` jest plikiem lokalnym, poza repozytorium. Ten ADR jest jedynym śladem w repozytorium o jego treści.
- Hooki i ustawienia globalne (`~/.claude/settings.json`) nie są objęte tą decyzją.

## Otwarte do rozstrzygnięcia przez właściciela

1. Reguły force-push w `allow` a `AGENTS.md` § 3.2, który wymaga potwierdzenia w rozmowie. Do czasu decyzji nie zmieniamy ani reguł, ani `AGENTS.md`.
2. Scalenie w `allow` a `AGENTS.md` § 3.2, który wymaga zlecenia scalenia w rozmowie. Zlecenie właściciela w danej sesji spełnia ten wymóg. Trwała zgoda wymaga osobnej decyzji.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Agent dopisuje reguły, gdy operacja zostaje odrzucona | Rozszerza własne uprawnienia bez decyzji właściciela |
| Tryb uprawnień `bypass` na czas sesji | Wyłącza wszystkie kontrole, w tym `deny` na pliki `.env` |
| Pytanie w rozmowie przy każdym scaleniu i pushu | Blokuje batch PR-ów, który właściciel zlecił do wykonania autonomicznie |

## Powiązane

- `AGENTS.md` § 3 (operacje na GitHubie), § 13 (zatrzymaj się i zapytaj)
- `docs/adr/0000-szablon.md`
- `docs/adr/README.md`
