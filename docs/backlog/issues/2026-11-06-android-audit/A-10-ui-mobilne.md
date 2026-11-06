# A-10 — UI mobilne: 44 px, `QPage`, Back i tabele admina

- **Typ:** bug / UX
- **Priorytet:** P1
- **Warstwa:** android, web, admin
- **Zależy od:** -
- **Blokuje:** komfort pracy na telefonie
- **Rozmiar:** L
- **Wymaga ADR:** nie (realizuje AGENTS § 14 i ADR-0033)
- **Etykiety:** `android`, `ui`, `P1`

## Problem

1. **44×44 px:** dolna nawigacja używa `q-tabs dense`, a przycisk ustawień
   `q-btn dense`. Quasar daje ~36 px dla taba i ~28 px dla przycisku — poniżej
   progu 44×44 px z AGENTS § 14.1, który wprost zakazuje `dense` na tabach.
2. **Zagnieżdżony `QPage`:** `AppShell` renderuje `QPageContainer` + `QPage`,
   a widoki dodają drugi `<q-page>`. Przy `100dvh`, klawiaturze i pasku
   systemowym treść może wyjechać pod dolną nawigację lub zostać obcięta.
3. **Back:** brak handlera `backbutton`. Cordova domyślnie nawiguje historię;
   przy otwartym dialogu formularza Back zmienia trasę i gubi dane.
4. **Panel admina:** tabele `q-table` (np. użytkownicy, uczestnicy) mają pełny
   zestaw kolumn i akcje w wierszu; na 360 px przewijają się w poziomie,
   a przyciski akcji są poza ekranem.

## Dowody w kodzie

| Miejsce | Co pokazuje |
| --- | --- |
| `apps/web/src/app/components/BottomNav.vue:12` | `q-tabs dense` |
| `apps/web/src/App.vue:78` | `q-btn dense` (ustawienia) |
| `packages/ui/src/components/AppShell.vue:62-85` | `QPageContainer` + `QPage` |
| `apps/web/src/views/MapView.vue:430` | drugi `<q-page>` |
| `apps/web/src/views/DocumentsView.vue:106` | drugi `<q-page>` |
| brak `backbutton` w repo | `rg "backbutton"` → 0 |
| `apps/admin/src/views/UsersView.vue`, `ParticipantsView.vue` | brak `:grid`/`hide` na `xs` |

**Pewność:** potwierdzone (kod). Objawy `QPage`/klawiatury wymagają testu na
360×640 i 390×844.

## Zakres

- [ ] Usunąć `dense` z dolnej nawigacji i przycisku ustawień albo wymusić
      `min-height: 44px`; sprawdzić wszystkie kontrolki dotykowe w APK.
- [ ] Zostawić `QPage` tylko w `AppShell`; widoki owijać w `div` (bez drugiego
      `QPage`).
- [ ] Dodać listener `backbutton` po `deviceready`: zamknij najwyższy
      dialog/menu, potem `router.back()`, a przy braku historii `exitApp`.
- [ ] Panel admina: na `xs` użyć `:grid` albo ukryć mniej ważne kolumny;
      akcje w jednej kolumnie/menu; sprawdzić dialogi z klawiaturą.
- [ ] Uwzględnić `env(safe-area-inset-bottom)` w dolnej nawigacji.
- [ ] Sprawdzić tryb ciemny i brak poziomego scrolla.

## Poza zakresem

- Redesign wizualny panelu admina.
- Zmiana motywu/typografii.
- Desktopowy layout admina.

## Kryteria akceptacji

- [ ] Wszystkie klikalne elementy w APK mają min. 44×44 px (zmierzone w
      DevTools/uiautomator).
- [ ] Na 360×640 z otwartą klawiaturą ostatnie pole formularza jest widoczne
      i przewijalne.
- [ ] Back przy otwartym dialogu zamyka dialog, nie zmienia trasy.
- [ ] Back na liście wraca do poprzedniego ekranu, a na rootcie zamyka aplikację
      zgodnie z oczekiwaniem.
- [ ] Panel admina na 360 px pozwala otworzyć akcje wiersza bez zgadywania.
- [ ] Brak poziomego scrolla na widokach pielgrzyma.
- [ ] Test na 360×640 i 390×844, tryb ciemny; wynik w issue.

## Plan testów

1. Emulator 360×640: zmierz `q-tab`, `q-btn` (uiautomator/DevTools).
2. Otwórz formularz zapisu, wywołaj klawiaturę, sprawdź scroll.
3. Otwórz dialog edycji w adminie, naciśnij Back.
4. Przejdź kilka tras i naciśnij Back na różnych poziomach.
5. Sprawdź admina na 360 px: lista użytkowników/uczestników.

## Ryzyka / uwagi

- `backbutton` w Cordovie wymaga `deviceready`; nie rejestrować przed
  załadowaniem pluginu.
- Quasar `QDialog` może sam obsługiwać Esc, ale nie sprzętowy Back.
- Zmiana `QPage` może wpłynąć na style `sticky` w mapie; przetestować mapę.
