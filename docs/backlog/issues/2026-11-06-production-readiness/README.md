# Gotowość produkcyjna — issues do wykonania

> **Status:** issues utworzone na GitHubie: **#291–#302** (PR-01, PR-03..PR-14).
> PR-02 jest pokryte przez [#221](https://github.com/pasjonatprogramowania/ordynariat-app/issues/221),
> a PR-09 przez [#219](https://github.com/pasjonatprogramowania/ordynariat-app/issues/219).
>
> **Data audytu:** 2026-11-06
> **Zakres:** funkcjonalność pielgrzyma i panelu admina oraz operacje/wdrożenie.
> **Decyzje:** [ADR-0036](../../../adr/0036-gotowosc-produkcyjna.md).
> **Charakter:** read-only; bez buildów i logowania OTP.

## Priorytety

| Priorytet | Znaczenie |
| --- | --- |
| **BLOCKER** | Nie da się bezpiecznie uruchomić produktu lub wdrożyć z czystego repo |
| **P1** | Kluczowa funkcja/UX lub ryzyko operacyjne |
| **P2** | Jakość, stany, dług |

## Lista

| ID | Severity | Tytuł | Plik |
| --- | --- | --- | --- |
| PR-01 | BLOCKER | Zapis na pielgrzymkę nieosiągalny i nie działa dla zalogowanego | [PR-01](PR-01-zapis-na-pielgrzymke.md) |
| PR-02 | BLOCKER | Panel admina ma wyłączone kluczowe pozycje menu | [PR-02](PR-02-nawigacja-admina.md) |
| PR-03 | HIGH | Zmiana kontekstu pielgrzymki nie przeładowuje uczestników | [PR-03](PR-03-kontekst-pielgrzymki.md) |
| PR-04 | HIGH | Formularz konta startuje pusty i zeruje dane | [PR-04](PR-04-formularz-konta.md) |
| PR-05 | HIGH | Pieśni/modlitwy tylko pierwsze 200 rekordów | [PR-05](PR-05-paginacja-tresci.md) |
| PR-06 | HIGH | Mapa pusta po reloadzie/deep-linku | [PR-06](PR-06-mapa-po-reloadzie.md) |
| PR-07 | HIGH | Offline nie startuje z zapisanej pielgrzymki | [PR-07](PR-07-offline-start.md) |
| PR-08 | HIGH | Brak guardów tras i redirectu po logowaniu | [PR-08](PR-08-guardy-auth.md) |
| PR-09 | HIGH | RODO samoobsługowe niedostępne w UI | [PR-09](PR-09-rodo-samoobsluga.md) |
| PR-10 | HIGH | Bramka a11y wyłączona; serious/critical | [PR-10](PR-10-dostepnosc.md) |
| PR-11 | MEDIUM | Stany i UX: punkty, feedback, plan, usuwanie, E2E | [PR-11](PR-11-stany-i-ux.md) |
| PR-12 | BLOCKER | Restore nie trafia do nazwanego wolumenu | [PR-12](PR-12-restore-wolumen.md) |
| PR-13 | BLOCKER | push-worker niepublikowany; build na produkcji | [PR-13](PR-13-push-worker-deploy.md) |
| PR-14 | HIGH | Bramki release, backup offsite, cron, smoke, Android | [PR-14](PR-14-bramki-release.md) |

## Kolejność

1. PR-01, PR-02 (produkt).
2. PR-12, PR-13 (wdrożenie).
3. PR-03..PR-10 (funkcje/UX).
4. PR-11, PR-14 (dług i operacje).

## Polecenia (po zgodzie)

```bash
gh issue create --title "fix(web): doprowadzić zapis na pielgrzymkę do działania" \
  --body-file docs/backlog/issues/2026-11-06-production-readiness/PR-01-zapis-na-pielgrzymke.md \
  --label "web,api,bug,P0"

gh issue create --title "fix(admin): przywrócić nawigację do kluczowych modułów" \
  --body-file docs/backlog/issues/2026-11-06-production-readiness/PR-02-nawigacja-admina.md \
  --label "admin,ui,bug,P0"
```

Analogicznie dla pozostałych; nie uruchamiaj bez zgody.
