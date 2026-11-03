# ADR-0028: Kontakty i dokumenty per pielgrzymka

- **Status:** Zatwierdzony
- **Data:** 2026-11-03
- **Decydenci:** właściciel produktu (decyzja w rozmowie 2026-11-03), agent implementujący
- **Dotyczy:** kolekcje `people` i `pilgrimage_documents`, panel organizatora, aplikacja pielgrzyma

## Kontekst

Kontakty opiekunów i dokumenty były w aplikacji stałe (hardcoded): te same dla każdej
pielgrzymki i widoczne bez logowania. W rzeczywistości różnią się między pielgrzymkami
(inny kapelan, inny regulamin, inne pliki). Organizator prowadzący więcej niż jedną
pielgrzymkę potrzebuje dodać treść w obrębie jednej pielgrzymki albo od razu w wielu.

## Rozważone alternatywy

- **Osobna kolekcja kontaktów.** Odrzucone: kolekcja `people` już istnieje, ma panel
  i sensowne pola (imię, rola, telefon, e-mail, notatki); wystarczyło otworzyć odczyt
  dla przypisanego pielgrzyma.
- **Globalne dokumenty wspólne dla wszystkich pielgrzymek.** Odrzucone: dokumenty
  mają być różne per pielgrzymka.
- **Upload plików przez panel.** Odroczone: na start wystarcza adres pliku (http(s)
  albo ścieżka `/documents/...`); upload wymaga osobnej decyzji o przechowywaniu.
- **Wiele pielgrzymek na jednym koncie administratora (zmiana modelu `users`).**
  Odrzucone teraz: ADR-0026 wiąże konto z jedną pielgrzymką, a superadministrator
  już zarządza wszystkimi. Formularze pozwalają wybrać wiele pielgrzymek spośród
  tych, którymi dana osoba zarządza.

## Decyzja

1. `people` (kontakty) dostaje odczyt dla pielgrzyma przypisanego do tej samej
   pielgrzymki; zapis pozostaje dla superadministratora i administratora pielgrzymki.
2. Nowa kolekcja `pilgrimage_documents` (nazwa, opis, `file_url`, kolejność,
   publikacja) ma te same reguły co kontakty: odczyt dla przypisanych i administracji,
   zapis dla administracji.
3. Aplikacja pielgrzyma pokazuje kontakty i dokumenty wyłącznie po zalogowaniu
   (gość widzi komunikat o logowaniu), bo treści zależą od pielgrzymki.
4. Formularze panelu przy tworzeniu pozwalają wskazać jedną lub wiele pielgrzymek
   z listy dostępnej dla zalogowanego organizatora; dla każdej wybranej powstaje
   osobny rekord. Edycja dotyczy jednego rekordu.
5. Formularze obejmują mapę, kontakty i dokumenty; plan, pieśni i modlitwy pozostają
   przypisane do jednej pielgrzymki (mają własne mechanizmy publikacji).

## Konsekwencje

### Pozytywne

- Kontakty i dokumenty są aktualne dla właściwej pielgrzymki, a nie „jedne dla wszystkich”.
- Organizator wielu pielgrzymek nie powtarza ręcznie tej samej treści.

### Negatywne / koszty

- Skopiowany rekord żyje odtąd niezależnie w każdej pielgrzymce; późniejsza zmiana
  wymaga edycji w każdym miejscu (brak wspólnego szablonu).
- Publikacja kontaktów wymaga uzupełnienia danych osobowych w `people` (RODO:
  rejestr czynności obejmuje już `people`).

## Powiązane

- [`0026-przydzial-kont-do-pielgrzymki.md`](0026-przydzial-kont-do-pielgrzymki.md)
- [`0027-publiczny-spiewnik-i-modlitwy.md`](0027-publiczny-spiewnik-i-modlitwy.md)
- [`../architecture/model-danych.md`](../architecture/model-danych.md)
