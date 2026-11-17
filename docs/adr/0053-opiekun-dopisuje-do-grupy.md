# ADR-0053: Opiekun grupy zarządza podgrupami z czatu

- **Status:** Zatwierdzony
- **Data:** 2026-11-16
- **Decydenci:** właściciel produktu (decyzje w rozmowie, 2026-11-16)
- **Dotyczy:** ADR-0042 (rola opiekuna grupy), ADR-0048 (czat pielgrzymki),
  `chatGroups.pb.js`, `chatRoomMembers.pb.js`, `chatHelpers.isRoomMember`,
  `chatAttendance.staffAllowed`, `groups.created_by`, `participants.group`

## Kontekst

ADR-0042 przyjął, że opiekun grupy jest w panelu **read-only**: czyta dane swojej
pielgrzymki i grupy, tworzy aktualności, ale nie edytuje uczestników i nie
zakłada grup. Członkostwo czatu grupowego nie jest osobną listą — wynika
z `participants.group` (`isRoomMember` w `chatHelpers.js`). W praktyce opiekun
widział czat swojej grupy, ale:

- nie mógł sam dopisać do niej osoby (musiał prosić administratora pielgrzymki
  o zmianę `participants.group`),
- nie mógł założyć podgrupy (np. służby liturgicznej), mimo że organizacyjnie
  prowadzi ludzi w terenie.

Właściciel produktu zdecydował, że opiekun grupy ma zarządzać podgrupami
bezpośrednio z czatu: **zakładać nowe podgrupy** w swojej pielgrzymce oraz
**dopisywać do nich osoby z całej pielgrzymki** (nie tylko z własnej grupy).
To zawężona zmiana modelu uprawnień — dotyczy wyłącznie składu grup
(`participants.group`) i tworzenia grup; nie otwiera opiekunowi edycji
pozostałych danych uczestników.

## Decyzja

### 1. Dopisywanie osób do grupy pokoju

`POST /api/ordynariat/chat/rooms/{id}/members` z ciałem `{ "userIds": ["..."] }`.

- **Kto może:** sztab pokoju grupowego — administrator pielgrzymki pokoju,
  opiekun **własnej** grupy, opiekun **twórca** tej grupy, superadministrator
  (`staffAllowed()` z `lib/chatAttendance.js`). Uczestnik i opiekun cudzej
  grupy dostają `403 forbidden`.
- **Co robi:** dla każdego `userId` znajduje rekordy `participants` tej samej
  pielgrzymki z `user = userId` i `status != "cancelled"` i ustawia im
  `group = <grupa pokoju>`. Zwraca `{ "updated": <liczba zmienionych> }`.
- **Kogo można wybrać:** dowolnego uczestnika pielgrzymki z kontem (katalog
  RODO czatu) — także spoza grupy opiekuna; zaznaczenie osób już będących
  w grupie jest pomijane.
- **Czego nie robi:** nie usuwa osób z grupy, nie tworzy kont, nie dotyka
  innych pól uczestnika, nie działa na pokojach `direct` ani `pilgrimage`
  (`400 not_group_room`). Limit 200 osób na żądanie.

### 2. Tworzenie nowych podgrup

`POST /api/ordynariat/chat/groups` z ciałem `{ "name": "...", "pilgrimage": "<id>" }`.

- **Kto może:** administrator pielgrzymki, opiekun przypisany do pielgrzymki
  (każdy opiekun może założyć podgrupę w swojej pielgrzymce), superadministrator.
- **Co robi:** tworzy rekord `groups` (nazwa 2–120 znaków, unikalna w
  pielgrzymce — duplikat dostaje `409 group_exists` z id istniejącej grupy),
  kolor z palety, `sort_order = max+1`, `created_by = <id konta>`.
  Pokój czatu zakłada istniejący hook `chatRooms.pb.js` (grupa → pokój).
- **Czego nie robi:** nie zmienia `guardian_group` opiekuna, nie usuwa grup
  (`groups.deleteRule` zostaje `ADMIN`), nie edytuje istniejących grup.

### 3. Kto jest sztabem nowej podgrupy

`groups.created_by` (nowe pole tekstowe, id konta) rozszerza reguły czatu:

- `isRoomMember` (`chatHelpers.js`) i `staffAllowed` (`chatAttendance.js`):
  opiekun jest członkiem sztabu, gdy `guardian_group = <grupa>` **lub**
  `groups.created_by = <konto>`.
- `POST /api/ordynariat/chat/rooms` (`chatRoomCreate.pb.js`) przyjmuje
  opiekuna-tworzyciela grupy (wcześniej tylko `guardian_group`).

Dzięki temu opiekun, który założył podgrupę, może od razu otworzyć jej czat,
dopisywać osoby, tworzyć sprawdzenia obecności i publikować ogłoszenia.
Jego dotychczasowa grupa (`guardian_group`) pozostaje bez zmian.

### 4. Zapis po stronie serwera

Reguły kolekcji `groups` i `participants` **pozostają bez zmian**
(`createRule`/`updateRule` = `ADMIN`). Oba endpointy zapisują z uprawnieniami
serwera (hook), więc opiekun nie zyskuje ogólnego prawa edycji przez API
kolekcji.

### 5. UI

- Dialog „Nowy czat grupy": lista istniejących grup + pole „Nazwa nowej
  podgrupy” i przycisk „Utwórz” (dla admina i opiekuna). Po utworzeniu od razu
  otwiera się czat nowej grupy.
- Informacje o pokoju grupowym: przycisk „Dodaj osoby do grupy” (dla sztabu)
  otwiera listę uczestników **całej pielgrzymki** z wyszukiwarką i checkboxami
  44 px; osoby już w grupie są zaznaczone. Po zapisie panel odświeża pokoje
  i wiadomości; akcja jest logowana w `access_logs` (`assign_group`).

## Konsekwencje

### Pozytywne

- Opiekun sam zarządza składem swojej grupy i może wydzielić podgrupę
  (np. ministranci, schola) bez administratora.
- Uprawnienie jest wąskie: tworzenie grup i przypisanie `participants.group`
  w **własnej** pielgrzymce; reszta panelu pozostaje read-only.
- Reguły kolekcji bez zmian — brak nowej szerokiej ścieżki zapisu dla
  roli `opiekun`.

### Negatywne / koszty

- Opiekun może przenieść osobę z innej grupy do swojej — świadoma konsekwencja:
  to ta sama operacja, którą wykonuje admin; historia zostaje w
  `participants.updated` i `access_logs`.
- Opiekun może tworzyć wiele podgrup i rozbudować strukturę pielgrzymki;
  porządkowanie (usuwanie, scalanie) zostaje po stronie admina.
- Usuwanie osób z grupy zostaje po stronie admina (v1 — tylko dopisywanie).
- Nowy endpoint żyje równolegle z `groups.assignParticipants` (panel
  Uczestnicy) — oba zapisują pole `group`.

### Neutralne

- Członkostwo czatu nadal wynika z `participants.group`; endpoint nie tworzy
  listy członków pokoju.
- Osoby bez konta (`participants.user = ""`) nie są dostępne w katalogu czatu,
  więc endpoint ich nie dotyczy.
- `groups.created_by` jest tylko informacją o autorze; nie zmienia
  `guardian_group` ani relacji `leader_participant`.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Otworzyć `participants.updateRule` / `groups.createRule` dla opiekuna | Zbyt szerokie: opiekun mógłby edytować dowolne pola uczestnika lub grup (nazwa, kolor, usuwanie) |
| Ustawić opiekunowi `guardian_group` na nową grupę | Przestaje widzieć swoją dotychczasową grupę — konto ma jedno przypisanie |
| Osobna kolekcja członków pokoju | ADR-0048 świadomie wiąże członkostwo z uczestnikami; duplikacja listy rodzi rozjazdy |
| Tworzyć grupy przez panel Uczestnicy (`adminRepos.groups`) | Reguła kolekcji odrzuci PATCH/POST opiekuna; to ten sam problem co pierwsza alternatywa |
| Tylko admin (bez zmiany ADR-0042) | Odrzucone przez właściciela produktu — opiekun ma zarządzać własnymi podgrupami |

## Powiązane

- ADR-0042 (rola opiekuna grupy — niniejszy ADR **uzupełnia** go w zakresie
  tworzenia podgrup i dopisywania osób do własnych grup z czatu),
  ADR-0048 (czat pielgrzymki), ADR-0010 (bezpieczeństwo i dane osobowe)
- Testy: `tests/integration/chat-group-room.test.mjs` (admin, opiekun własnej
  grupy, opiekun cudzej grupy, uczestnik, twórca nowej podgrupy)
- Dokumentacja: `docs/architecture/api.md` (sekcja czatu)
