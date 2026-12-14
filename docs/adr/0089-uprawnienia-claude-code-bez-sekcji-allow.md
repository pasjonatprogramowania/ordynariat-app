# ADR-0089: Uprawnienia Claude Code w `.claude/settings.json` bez sekcji `allow`

- **Status:** Zatwierdzony
- **Data:** 2026-12-14
- **Zweryfikowano z kodem:** 2026-12-14 (aktualny stan w `docs/architecture/adr-current-state.md`)
- **Decydenci:** właściciel repozytorium
- **Dotyczy:** [ADR-0076](0076-uprawnienia-claude-code-zamrozone.md), `.claude/settings.json`, `tests/unit/security/claude-settings.test.mjs`

## Kontekst

[ADR-0076](0076-uprawnienia-claude-code-zamrozone.md) zamrażał plik `.claude/settings.json`, ale jego treść opisywała jako docelowy „wzorzec” roboczą wersję z 25 regułami `allow` (m.in. `gh pr merge:*` i wypychanie siłowe), odnotowując faktyczny plik na `master` jako stan tymczasowo różny. Tymczasem na `master` działa ścisła polityka **bez sekcji `allow`**, czego pilnuje test `tests/unit/security/claude-settings.test.mjs`.

## Decyzja

Zastępujemy [ADR-0076](0076-uprawnienia-claude-code-zamrozone.md) i przyjmujemy zasady zgodne z aktualnym stanem `.claude/settings.json` na `master`:

1. Plik `.claude/settings.json` zawiera wyłącznie listy **`deny`** oraz **`ask`** i **nie może zawierać sekcji `allow`**.
2. Nienaruszalności zakazu `allow`, blokady operacji niszczących (`deny`) i potwierdzanych (`ask`) pilnuje automatyczny test jednostkowy `tests/unit/security/claude-settings.test.mjs`.
3. Plik `.claude/settings.json` pozostaje zamrożony wobec zmian automatycznych przez agentów AI bez jawnego polecenia właściciela.

## Konsekwencje

### Pozytywne

- Usunięcie sprzeczności między tekstem ADR a testem `claude-settings.test.mjs` na `master`.
- Wyższe bezpieczeństwo środowiska developerskiego (brak domyślnie dozwolonych operacji mutujących w `.claude/settings.json`).

### Negatywne / koszty

- Każda modyfikacja uprawnień w `.claude/settings.json` wymaga jawnej aktualizacji zarówno pliku, jak i testu `claude-settings.test.mjs` oraz osobnej decyzji właściciela.

### Neutralne

- Reguły operacji na GitHubie dla agentów w `AGENTS.md` § 3 pozostają bez zmian.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Przywrócenie 25 reguł `allow` (w tym `gh pr merge:*`) z tekstu ADR-0076 i usunięcie testu | Obniżyłoby bezpieczeństwo repozytorium i stało w sprzeczności z `tests/unit/security/claude-settings.test.mjs` |
| Cicha edycja treści zamrożonego ADR-0076 | Narusza zasadę nieedytowania zatwierdzonych ADR-ów |

## Powiązane

- Issues: #498, #474
- Dokumentacja: `AGENTS.md` § 3, `docs/architecture/adr-current-state.md`
