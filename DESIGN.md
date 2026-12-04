---
name: Ordynariat App
description: Spokojny, instytucjonalny system wizualny aplikacji pielgrzyma i panelu organizatora Ordynariatu Polowego WP.
colors:
  primary: '#34474D'
  secondary: '#1A1A00'
  accent: '#516169'
  dark-ink: '#1A1A1A'
  positive: '#2E6B4F'
  negative: '#BA1A1A'
  warning: '#8A6D1F'
  info: '#516169'
  background: '#D2D1CB'
  surface: '#D9D8D2'
  list: '#CECDC7'
  hover: '#BFC1BE'
  border: '#B6B8B5'
  text: '#171A1B'
  text-secondary: '#555957'
  bubble-in: '#E9E8E3'
  dark-primary: '#516169'
  dark-secondary: '#C9C08A'
  dark-accent: '#93A7B1'
  dark-background: '#121212'
  dark-surface: '#1D2328'
  dark-text: '#F2F2F5'
  dark-positive: '#6FBF92'
  dark-negative: '#E08585'
typography:
  body:
    fontFamily: 'Poppins, sans-serif'
    fontSize: '16px'
    fontWeight: 400
    lineHeight: 1.5
  title:
    fontFamily: 'Poppins, sans-serif'
    fontSize: '1.25rem'
    fontWeight: 600
    lineHeight: 1.3
  label:
    fontFamily: 'Poppins, sans-serif'
    fontSize: '0.875rem'
    fontWeight: 600
    lineHeight: 1.2
rounded:
  sm: '6px'
  md: '12px'
  lg: '16px'
  bubble: '14px'
  pill: '50%'
spacing:
  xs: '4px'
  sm: '8px'
  md: '16px'
  lg: '24px'
  xl: '48px'
  touch: '44px'
components:
  button-primary:
    backgroundColor: '{colors.primary}'
    textColor: '#FFFFFF'
    rounded: '{rounded.md}'
    height: '44px'
    padding: '0 16px'
  button-primary-dark:
    backgroundColor: '{colors.dark-primary}'
    textColor: '#FFFFFF'
    rounded: '{rounded.md}'
    height: '44px'
  card:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text}'
    rounded: '{rounded.lg}'
    padding: '16px'
  input-outlined:
    backgroundColor: '{colors.surface}'
    textColor: '{colors.text}'
    rounded: '{rounded.md}'
    height: '44px'
  chat-bubble-out:
    backgroundColor: '{colors.primary}'
    textColor: '#FFFFFF'
    rounded: '{rounded.bubble}'
  chat-bubble-in:
    backgroundColor: '{colors.bubble-in}'
    textColor: '{colors.text}'
    rounded: '{rounded.bubble}'
---

# Design System: Ordynariat App

## Overview

**Creative North Star: "Polowy brewiarz"**

Aplikacja ma być jak dobrze wydany, podręczny brewiarz używany w terenie: spokojna, czytelna na słońcu i w zmęczeniu, bez ozdób, które trzeba odgadywać. Użytkownicy mają 30–70 lat, trzymają telefon jedną ręką i często nie mają zasięgu. Powierzchnie są przygaszone (ciepła szarość zamiast białego), akcent jest jeden i stonowany, a każda kontrolka dotykowa ma co najmniej 44×44 px.

System wywodzi się z portalu instytucjonalnego Ordynariatu (granat-szary `#34474D`, Poppins), ale świadomie go zmiękcza: krawędzie mają 12–16 px, nie 0 px. Gęstość jest umiarkowana: lista, karta, jedna akcja główna. Panel organizatora dzieli ten sam język, tylko z gęstszymi tabelami i widocznym kontekstem pielgrzymki.

Oba motywy (jasny i ciemny) są pełnoprawne. Ciemny nie jest odwróceniem jasnego: ma własne wartości `primary`, `accent` i kolorów semantycznych dobrane pod kontrast na ciemnym tle.

**Key Characteristics:**

- Przygaszone, ciepłe tło (`#D2D1CB`) i powierzchnie (`#D9D8D2`), nigdy czysta biel.
- Jeden chłodny akcent (granat-szary), kolor semantyczny tylko do stanu.
- Poppins wszędzie, 16 px jako minimum dla treści i pól formularza.
- Miękkie, ale nie okrągłe formy: 12 px kontrolki, 16 px karty i menu.
- Płaskość z drobnym, tonalnym cieniem; ciężar niesie kolor powierzchni, nie cień.
- Offline-first: stan, skeleton i komunikat zamiast pustki.

## Colors

Paleta jest chłodno-neutralna na ciepłym tle: granat-szary jako jedyny głos marki, reszta to odcienie szarości papieru.

### Primary

- **Granat Ordynariatu** (`#34474D`): tło nagłówka, stopki, przyciski główne, wychodzące dymki czatu. Biały tekst na nim ma kontrast powyżej 8:1.
- **Granat nocny** (`#516169`): ten sam głos w motywie ciemnym. Jaśniejszy, żeby biały tekst na przycisku miał 5,5:1.

### Secondary

- **Oliwkowa czerń** (`#1A1A00`): ciężki tekst i rzadkie elementy konstrukcyjne, odziedziczone z portalu instytucjonalnego.
- **Piaskowe złoto** (`#C9C08A`): odpowiednik secondary w motywie ciemnym.

### Tertiary

- **Stalowy akcent** (`#516169` jasny, `#93A7B1` ciemny): linki, obrys fokusu, stan aktywny. Ciemna wersja ma kontrast powyżej 6:1 na ciemnym tle.

### Neutral

- **Papier tła** (`#D2D1CB`): tło strony. **Papier karty** (`#D9D8D2`): karty, szuflada, pola.
- **Lista** (`#CECDC7`), **Hover** (`#BFC1BE`), **Obrys** (`#B6B8B5`): wiersze list, stany najechania, ramki i separatory.
- **Tusz** (`#171A1B`) i **Tusz pomocniczy** (`#555957`): tekst główny i drugorzędny.
- **Węgiel** (`#121212`) tło ciemne, **Stal ciemna** (`#1D2328`) powierzchnie ciemne, **Szron** (`#F2F2F5`) tekst ciemnego motywu.
- Semantyka: sukces `#2E6B4F` (ciemny `#6FBF92`), błąd `#BA1A1A` (ciemny `#E08585`), ostrzeżenie `#8A6D1F`.

### Named Rules

**The 10/20/70 Rule.** Około 70% ekranu to powierzchnie neutralne, 20% tekst i obrysy, 10% akcent. Akcent oznacza akcję główną i stan aktywny, nic więcej.

**The No-Pure-White Rule.** Czysta biel męczy oczy w terenie. Karty i szuflada biorą `--q-surface`, a nie `#fff`. Biały pojawia się tylko jako tekst na `primary`.

**The Semantic-Only Rule.** Zielony, czerwony i bursztyn znaczą stan (sukces, błąd, ostrzeżenie), nie dekorację. Wyjątek: kolor grupy w czacie, patrz Components.

## Typography

**Display Font:** Poppins (z `sans-serif`)
**Body Font:** Poppins (z `sans-serif`)
**Label/Mono Font:** Poppins; akordy w śpiewniku mają własny diagram (`ChordDiagram`)

**Character:** Geometryczny, ale ciepły kształt liter; jeden krój zamiast pary, bo hierarchię robi waga i rozmiar, nie kontrast krojów. Font ładowany lokalnie (`@fontsource`), bez sieci.

### Hierarchy

- **Display** (600, `clamp(1.5rem, 5vw, 2rem)`, 1.2): tytuł strony lub pielgrzymki, jeden na ekran.
- **Headline** (600, 1.5rem, 1.25): nagłówek sekcji, tytuł karty ważnej.
- **Title** (600, 1.25rem, 1.3): tytuł karty, okna dialogowego, pozycji listy.
- **Body** (400, 16px, 1.5): treść, modlitwy, plan dnia. Linia do 65–75 znaków w widokach do czytania (modlitwy, śpiewnik).
- **Label** (600, 0.875rem, bez wersalików): przyciski, chipy, nagłówki tabel. Przyciski mają `no-caps`.

### Named Rules

**The 16px Floor Rule.** Żadne pole formularza ani treść nie schodzą poniżej 16 px: iOS przybliża mniejsze pola, a użytkownicy są po trzydziestce i dalej.

**The Literal Label Rule.** Etykieta mówi, co się stanie („Zapisz zmiany”, „Zadzwoń”), nie „OK” ani „Dalej”.

## Layout

Układ jest listowo-kartowy, z jedną kolumną na telefonie (360–390 px) i szuflada plus treść na desktopie panelu. Jeden `QPage` na widok, wewnątrz `AppShell`; nigdy `q-page` w `q-page`. Rytm odstępów opiera się na skali Quasara (4, 8, 16, 24, 48 px), a gap w formularzach to 16 px.

Mobile-first: dolna nawigacja i stopka uwzględniają `env(safe-area-inset-bottom)`. Akcje dodawania i ukrywania siedzą na dole ekranu (sticky), nie tylko w prawym górnym rogu, bo kciuk dosięga dołu. Na telefonie pasek akcji panelu (`utd-admin-bar`) jest przyklejony do dołu, z rozdzielaczem pod spodem, żeby nie zasłaniał treści. Tabele panelu zamieniają się w karty (`ResponsiveTableCard`) poniżej `md`. Brak poziomego scrolla przy 360×640 i 390×844.

Kontekst pielgrzymki jest widoczny zawsze (`PilgrimageSwitcher`), żeby organizator nie edytował danych niewłaściwej.

## Elevation & Depth

System jest płaski z tonalnym rozwarstwieniem: głębię niesie różnica między tłem (`#D2D1CB`), kartą (`#D9D8D2`) i listą (`#CECDC7`), a w ciemnym `#121212` → `#1D2328`. Cień pojawia się tylko tam, gdzie element faktycznie się unosi.

### Shadow Vocabulary

- **Dymek** (`box-shadow: 0 1px 2px rgba(0,0,0,0.08)`): wiadomości czatu, ledwie widoczne oderwanie od tła.
- **Przycisk unoszony** (`box-shadow: 0 1px 3px rgba(0,0,0,0.14)`): małe akcje pływające.
- **Warstwa** (`box-shadow: 0 8px 24px rgba(0,0,0,0.22)`): menu, panele nad mapą, okna nad treścią.
- **Fokus pola** (`box-shadow: 0 0 0 2px` akcent 55%): obrys aktywnego pola Quasara.

### Named Rules

**The Flat-Until-Lifted Rule.** Powierzchnie w spoczynku są płaskie. Cień oznacza, że element leży nad innym (menu, panel mapy), nie że jest „ważny”.

## Shapes

Forma jest miękka, ale zdyscyplinowana: **12 px** dla kontrolek (przyciski, pola), **16 px** dla kart, okien i menu, **14 px** dla dymków czatu (z ostrzejszym 4 px rogiem przy ogonku), **50%** dla awatarów i okrągłych przycisków. Obrysy mają 1 px w kolorze `border`. Dolne rogi paska akcji okna dialogowego mają 16 px, żeby pasował do karty.

Uwaga zgodności: `quasar-variables.sass` nadal ustawia `$generic-border-radius: 0px` z czasów portalu instytucjonalnego. Faktyczny wygląd wyznacza `quasar-surfaces.css` (12/16 px), a AGENTS.md § 8.3 wymaga 12–16 px.

## Components

### Buttons

- **Shape:** 12 px, wysokość min. 44 px, `no-caps`, bez `dense` i `size="sm"` na kontrolkach dotykowych.
- **Primary:** tło `primary` (`#34474D`), biały tekst, padding poziomy 16 px. Na ekranie jest jedna akcja główna.
- **Hover / Focus:** `:focus-visible` rysuje obrys 2 px w kolorze akcentu z odsunięciem 2 px (Quasar domyślnie go usuwa, dlatego jest jawny). Stan najechania bierze `--q-hover`.
- **Secondary / Ghost:** `flat` z tekstem w kolorze `text`; w pasku akcji panelu mają etykietę, nie samą ikonę.

### Chips

- **Style:** tło `badge` (`#CECDC7`), obrys `badge-border`, min. 44 px wysokości gdy klikalne.
- **State:** aktywny chip czatu dostaje zielone tło 20% (`rgba(46,107,79,.2)`); filtry mapy (parking, nocleg, sanktuarium...) są chipami z „Dopasuj mapę”.

### Cards / Containers

- **Corner Style:** 16 px.
- **Background:** `--q-surface` (`#D9D8D2` / `#1D2328`), nigdy `#fff`.
- **Shadow Strategy:** płaskie; patrz Elevation & Depth.
- **Border:** 1 px `--q-border` na listach z obrysem.
- **Internal Padding:** 16 px.

### Inputs / Fields

- **Style:** outlined, 12 px, tło `--q-input`, obrys `--q-input-border`, tekst min. 16 px. Telefon: `type="tel"` i `inputmode="tel"`; e-mail: `autocomplete="email"`.
- **Focus:** obrys 2 px akcentu plus poświata `0 0 0 2px` (akcent 55%).
- **Error / Disabled:** błąd w kolorze `negative` z komunikatem pod polem; komunikat mówi, co poprawić.

### Navigation

- Nagłówek i stopka w `primary`, przyciski min. 44×44 px, stopka z `safe-area`. Szuflada w `--q-sidebar`; aktywny link dostaje `--q-hover` i kolor `text`. Logowanie to kod OTP z e-maila (`OtpCodeInput`), bez haseł.

### Chat (komponent sygnaturowy)

- Dymek wychodzący w `primary` z białym tekstem, przychodzący w `#E9E8E3` z tekstem `text`; 14 px, ogonek 4 px. Autor w zielonym `--q-chat-author`. Ankiety mają pasek postępu `--q-chat-poll-fill`. Każdy pokój ma kolor grupy (`--chat-row-tag`), dozwolony jako rzadki wyjątek od Semantic-Only Rule.

### Empty & Loading

- `ListSkeleton` / `QSkeleton` (`aria-hidden`) podczas ładowania; `EmptyState` dopiero po zakończeniu. Offline to komunikat, nie pusty ekran.

## Do's and Don'ts

### Do:

- **Do** używać tokenów (`--q-*`, `brand` z `quasar-brand.ts`); zero heksów w komponentach.
- **Do** utrzymać 44×44 px dla każdego elementu dotykowego i 16 px dla pól.
- **Do** rozdzielać akcję główną (jedna na ekran) od wtórnych; destrukcyjne akcje potwierdzać oknem z liczbą elementów.
- **Do** sprawdzać kontrast osobno w ciemnym motywie; przy zmianie koloru podać zmierzony stosunek w komentarzu.
- **Do** dawać stan ładowania (skeleton) i pusty stan po załadowaniu.
- **Do** respektować `prefers-reduced-motion`: zostaje informacja o zmianie stanu, znika animacja.

### Don't:

- **Don't** używać czystej bieli jako tła powierzchni ani gradientów i dekoracyjnych kolorowych kart.
- **Don't** przywracać `border-radius: 0` z portalu instytucjonalnego; system ma 12–16 px.
- **Don't** używać `dense` ani `size="sm"` na kontrolkach dotykowych.
- **Don't** używać koloru semantycznego (zielony, czerwony, bursztyn) jako ozdoby.
- **Don't** dodawać bocznych pasków koloru (4 px `border-left`) do nowych kart; istniejący pasek grupy czatu to jedyny wyjątek.
- **Don't** dodawać haseł, resetu hasła ani rejestracji z hasłem; logowanie to OTP.
- **Don't** kopiować chronionych logotypów i zdjęć z portalu instytucjonalnego.
