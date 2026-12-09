# ADR-0076: Uprawnienia Claude Code zamrożone przez właściciela

- **Status:** Zatwierdzony
- **Data:** 2026-12-09
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** `.claude/settings.json` (plik śledzony w git; wersja robocza niezacommitowana, zob. „Stan w repozytorium"), `AGENTS.md` § 3 i § 13, `docs/adr/README.md`

## Kontekst

Agenci AI pracujący w tym repozytorium (Claude Code) wykonują operacje na GitHubie: scalanie i tworzenie PR-ów, `git push` na gałęzie robocze, `npm run` i `npx`. Zakres tych operacji wynika z reguł `permissions` w `.claude/settings.json`.

Podczas sesji 2026-12-09 polecenie złożone z `gh pr merge` (łańcuch `cd … && …`) zostało odrzucone przez warstwę uprawnień, mimo że reguła `Bash(gh pr merge:*)` była w `allow`. Reguły prefiksowe nie obejmują poleceń złożonych. Agent rozbił polecenie na pojedyncze wywołania i nie zmieniał reguł. Właściciel ustalił zestaw reguł i chce, żeby pozostał stabilny.

Ograniczenie: uprawnienia są ustawieniem bezpieczeństwa. Ich zmiana bez decyzji właściciela to obejście zatrzymania z `AGENTS.md` § 13, pkt 6.

## Decyzja

Przyjmujemy, że wzorcem reguł `permissions` w `.claude/settings.json` jest wersja robocza z 2026-12-09 (blok poniżej, bez klucza `$schema`). Agent nie dodaje, nie usuwa i nie przenosi reguł w tym pliku ani w `~/.claude/settings.json`, także wtedy, gdy operacja zostanie odrzucona przez uprawnienia. Odrzucenie zgłasza się właścicielowi w rozmowie. Nie obchodzi się go innym poleceniem, innym narzędziem ani zmianą trybu uprawnień.

Wersja w `master` różni się od wzorca (zob. „Stan w repozytorium"). Ten ADR nie zmienia pliku w git ani go nie zatwierdza.

Zmiana tej decyzji wymaga nowego ADR-u, który zastępuje niniejszy. Zatwierdzonego ADR-u nie edytuje się.

Wzorzec (`permissions`):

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

## Stan w repozytorium

Plik `.claude/settings.json` jest śledzony w git. Wersja robocza ma niezacommitowane zmiany względem `master` (commit 068a18e; `git diff`: +30/−63 wierszy).

| Sekcja | Wersja robocza (wzorzec) | `master` |
| --- | --- | --- |
| `deny` | 11 reguł: odczyt `.env*` | 51 reguł: `.env*` (11); odczyt `pb_data/**`, `*.pem`, `*.key`, `*.db*` (4); `git push` z force i `+` (24); `gh pr merge*`, `gh repo delete*`, `docker push*`, `npm publish*` (4); MCP: merge, filesystem, docker (8) |
| `allow` | 25 reguł, w tym `gh pr merge:*` i force-push | brak sekcji |
| `ask` | 1 reguła: `mcp__mcpjungle__docker__push_image` | 22 reguły: `git push*`, `git tag*`, `git remote …`, `gh pr create/edit/close/comment/review*`, `gh issue …`, `gh repo edit*`, `gh secret *`, `gh api *`, MCP GitHub (2) |

Wersja robocza usuwa z `deny` 40 reguł obecnych w `master`, usuwa wszystkie 22 reguły `ask` i dodaje `allow`. Czy taka wersja ma obowiązywać w git, decyduje właściciel (zob. „Otwarte", pkt 3).

## Konsekwencje

### Pozytywne
- Jeden, jawny wzorzec uprawnień dla agentów. Proste wywołania (PR, scalenie, push na gałęzie robocze, `npm run`) nie wymagają pytania w każdej sesji.
- Zakaz doraźnych zmian eliminuje ryzyko, że agent rozszerzy własny dostęp po odrzuceniu polecenia.

### Negatywne / koszty
- Reguła `Bash(gh pr merge:*)` działa dla prostych wywołań. Polecenia złożone bywają odrzucane i trzeba je rozbić; to nie jest powód do zmiany reguł.
- Reguły `git push --force*` i `git push -f*` są w `allow`. Sprzeczność z `AGENTS.md` § 3.2 (force-push i przepisanie historii wymagają potwierdzenia) pozostaje otwarta. Zob. „Otwarte", pkt 1.
- Wersja robocza nie zakazuje odczytu `pb_data/**`, `*.pem`, `*.key`, `*.db*`, które `master` zakazuje. Agent mógłby czytać bazę danych z danymi osobowymi lub klucze (`AGENTS.md` § 5). Zob. „Otwarte", pkt 3.

### Neutralne
- Ten ADR jest jedynym śladem w repozytorium o zamrożonej treści wersji roboczej.
- Hooki i ustawienia globalne (`~/.claude/settings.json`) nie są objęte tą decyzją.

## Otwarte do rozstrzygnięcia przez właściciela

1. Reguły force-push w `allow` a `AGENTS.md` § 3.2, który wymaga potwierdzenia w rozmowie. Do czasu decyzji nie zmieniamy ani reguł, ani `AGENTS.md`.
2. Scalenie w `allow` a `AGENTS.md` § 3.2, który wymaga zlecenia scalenia w rozmowie. Zlecenie właściciela w danej sesji spełnia ten wymóg. Trwała zgoda wymaga osobnej decyzji.
3. Wersja robocza a `master`: wersja robocza usuwa 40 reguł `deny` i wszystkie 22 reguły `ask` obecne w `master` (zob. „Stan w repozytorium"). Zacommitowanie wersji roboczej albo przywrócenie reguł z `master` to decyzja właściciela i osobny PR; ten ADR jej nie podejmuje.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Agent dopisuje reguły, gdy operacja zostaje odrzucona | Rozszerza własne uprawnienia bez decyzji właściciela |
| Tryb uprawnień `bypass` na czas sesji | Wyłącza wszystkie kontrole, w tym `deny` na pliki `.env` |
| Pytanie w rozmowie przy każdym scaleniu i pushu | Blokuje batch PR-ów, który właściciel zlecił do wykonania autonomicznie |

## Powiązane

- `AGENTS.md` § 3 (operacje na GitHubie), § 5 (dane), § 13 (zatrzymaj się i zapytaj)
- `docs/adr/0000-szablon.md`
- `docs/adr/README.md`
