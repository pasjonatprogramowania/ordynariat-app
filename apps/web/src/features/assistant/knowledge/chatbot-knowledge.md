<!-- Źródło prawdy: router (apps/web/src/router), pl.json i ADR. Kontrola: scripts/check-chatbot-knowledge.mjs (docs:check). -->

# Baza wiedzy asystenta

Ten plik opisuje tylko to, co jest w aplikacji już dziś. Każda sekcja z linią `route:` odpowiada jednej zakładce. Napisy w cudzysłowie są dokładnie takie, jak na ekranie.

## Menu i dolny pasek

Na dole ekranu są zakładki: „Plan”, „Modlitwa”, „Śpiewnik”, „Mapa” i „Czat”.

Menu otwierasz ikoną ☰ (menu) w górnym pasku. W menu są: „Zapisz się”, „Profil pielgrzyma”, „Aktualności”, „Dokumenty”, „Tłumacz offline”, „Opinia anonimowa” (gdy jesteś zalogowany i opinie są włączone), „Kontakt”, „Plan”, „Modlitwa”, „Śpiewnik”, „Mapa”, „Czat”, „Asystent”, „Ustawienia” oraz „Logowanie” (gdy nie jesteś zalogowany) albo „Wyloguj” (gdy jesteś zalogowany).

Ikona koła zębatego w górnym pasku otwiera „Ustawienia”. Po zalogowaniu, gdy masz przypisaną pielgrzymkę, na górze menu jest pole „Pielgrzymka”, w którym wybierzesz pielgrzymkę.

Inaczej mówiąc: pasek na dole, menu, zakładki.

## Plan

route: /plan

Plan pokazuje program pielgrzymki: dni, godziny, miejsca i wskazówki. Możesz też dodać plan do kalendarza telefonu i włączyć powiadomienia o zmianach.

### Jak zobaczyć plan

1. Dotknij „Plan” na dolnym pasku. Bez logowania plan się nie pokaże.
2. Wybierz dzień z listy dni.
3. Dotknij wydarzenia. Zobaczysz „Godzina”, „Miejsce”, „Opis i wskazania”, „Wskazówki” i „Osoba kontaktowa”.
4. Przycisk „Nawiguj” pomoże dojechać do miejsca.

### Jak dodać plan do kalendarza

1. Na stronie planu znajdziesz kartę „Plan w kalendarzu”.
2. W przeglądarce dotknij „Subskrybuj w kalendarzu” albo „Kopiuj adres kalendarza” i dodaj adres w swojej aplikacji kalendarza. Kalendarz sam odświeża plan. Ten adres wymaga zalogowania.
3. Możesz też dotknąć „Pobierz plik .ics” i dodać plik ręcznie.
4. „Dodaj do Google Calendar” otworzy Google Calendar. Dane wydarzenia zostaną wtedy przesłane do Google.
5. W aplikacji na Androidzie użyj „Dodaj do Google Calendar” albo pliku .ics. Otworzą się poza aplikacją.

### Powiadomienia o zmianie planu

Włącz przełącznik „Powiadomienia o zmianie planu”. Zgodę wycofasz, wyłączając ten sam przełącznik.

Na iPhonie najpierw dodaj aplikację do ekranu głównego, dopiero potem włączą się powiadomienia. Jeśli przeglądarka je zablokowała, zmień to w ustawieniach przeglądarki.

### Gdy nie działa

- Komunikat „Plan nie został jeszcze opublikowany” oznacza, że organizator jeszcze go nie opublikował.
- Jeśli widzisz, że konto czeka na przypisanie do pielgrzymki, skontaktuj się z organizatorem.
- Jeśli plan się nie wczytuje, sprawdź połączenie z internetem i spróbuj ponownie.

Inaczej mówiąc: harmonogram, program dnia, plan wyjazdu.

## Modlitwy

route: /modlitwy

Tutaj czytasz modlitwy. Zakładka działa bez logowania.

### Jak znaleźć modlitwę

1. Dotknij „Modlitwa” na dolnym pasku.
2. Wpisz część tytułu albo treści w pole wyszukiwania.
3. Dotknij modlitwy, żeby ją przeczytać.

### Ulubione i zapis offline

- W modlitwie dotknij „Dodaj do ulubionych”. Gdy modlitwa jest już w ulubionych, pokaże się „W ulubionych”.
- Modlitwa zapisuje się na telefonie sama, gdy ją otworzysz z internetem. Potem przeczytasz ją także bez sieci. Nie ma osobnego przycisku ani listy.
- Pieśni działają tak samo: otwarta z internetem pieśń czyta się bez zasięgu.
- „Udostępnij” wysyła link do modlitwy dalej.

### Gdy nie działa

- Gdy wyszukiwanie nic nie znajdzie, zobaczysz „Nie znaleziono modlitwy”.

Inaczej mówiąc: modlitewnik, teksty modlitw.

## Śpiewnik

route: /spiewnik

Tutaj znajdziesz pieśni, czytasz je z akordami i zmieniasz tonację.

### Jak znaleźć pieśń

1. Dotknij „Śpiewnik” na dolnym pasku.
2. Wpisz tytuł, słowo z tekstu albo tag w pole wyszukiwania.
3. Możesz wybrać „Kategoria” i sposób sortowania „Sortuj”: „Domyślnie”, „Najdłuższe”, „Najkrótsze” albo „Najnowsze”.

### Tonacja i czcionka

Na stronie pieśni jest „Tonacja” z przyciskami „+2”, „−2” i „Oryginał”. Kliknij akord, aby zmienić tonację. Rozmiar liter ustawisz przy „Czcionka”.

### Kopiowanie, YouTube i zgłaszanie błędów

- „Kopiuj” kopiuje tekst pieśni.
- Na stronie pieśni mogą być przyciski „Obejrzyj na YouTube” albo „Szukaj na YouTube”.
- „Zgłoś błąd” otwiera formularz. Opisz, co się nie zgadza: akord, literówkę albo tonację.

### Gdy nie działa

- Gdy nic nie pasuje do wyszukiwania, zobaczysz „Nie znaleziono pieśni”.
- Jeśli kopiowanie się nie uda, zaznacz tekst ręcznie i skopiuj go.

Inaczej mówiąc: piosenki, pieśni, teksty, śpiewnik.

## Mapa i punkty

route: /mapa

Mapa pokazuje trasę pielgrzymki i punkty na niej. Zakładka wymaga logowania.

### Jak przeglądać mapę

1. Dotknij „Mapa” na dolnym pasku.
2. Wybierz kategorie punktów: „Parkingi”, „Sklepy”, „Restauracje”, „Punkty”, „Atrakcje”, „Noclegi”, „Sanktuaria”, „Miasta”, „Start” albo „Inne”.
3. Przyciskiem „Ukryj listę” albo „Pokaż listę” chowasz i pokazujesz listę punktów. Ikona oka ukrywa i pokazuje samą mapę - nigdy nie znikają mapa i lista jednocześnie.
4. Pole „Szukaj punktów na mapie” filtruje listę po nazwie i opisie, bez względu na wielkość liter i polskie znaki. Wyczyszczenie pola przywraca pełną listę.
5. Przycisk „Lokalizacja” pokazuje, gdzie jesteś. Telefon zapyta o zgodę na lokalizację.

### Lista dodanych punktów

Przycisk „Lista dodanych punktów” otwiera listę zapisanych punktów. Przy punkcie możesz dotknąć „Pokaż na mapie” albo „Usuń”. Po usunięciu możesz dotknąć „Cofnij”.

Dodawanie własnych punktów na mapie nie jest jeszcze dostępne w aplikacji. Nie ma w niej sposobu, by samodzielnie dodać punkt.

### Gdy nie działa

- Bez internetu punkty są z ostatniej synchronizacji, a kafelki mapy się nie pokażą.
- Jeśli dostęp do lokalizacji jest zablokowany, zobaczysz „Dostęp do lokalizacji został zablokowany”. Zmień to w ustawieniach telefonu albo przeglądarki.
- Gdy lokalizacji nie da się ustalić, zobaczysz „Nie udało się ustalić lokalizacji”.

Inaczej mówiąc: trasa, punkty na trasie, mapa pielgrzymki.

## Czat

route: /chat

W czacie piszesz do grupy, do całej pielgrzymki albo prywatnie do jednej osoby. Wiadomości są szyfrowane.

### Jak napisać do kogoś prywatnie

1. Dotknij „Czat” na dolnym pasku.
2. Wybierz „Prywatne” na filtrze albo wpisz nazwisko w pole „Szukaj rozmowy lub osoby…”.
3. Aby zacząć nową rozmowę, dotknij „Napisz 1-na-1” przy wybranej osobie. Widoczne są tylko imię, rola i grupa.

### Jak napisać do grupy

Na liście rozmów wybierz rozmowę grupową. Nowy czat grupy zaczniesz przyciskiem „Nowy czat grupy”. Osoby do grupy dodajesz przez „Dodaj osoby do grupy”.

### Odpowiedź, przypięcie i wyszukiwanie

- Przy wiadomości dotknij „Odpowiedz”, a zobaczysz, do kogo odpowiadasz.
- „Przypnij” zostawia wiadomość na górze rozmowy.
- W rozmowie dotknij „Szukaj w czacie”. Szukamy tylko w wiadomościach odszyfrowanych na tym telefonie.
- Usunięta wiadomość zostaje w rozmowie jako „Wiadomość usunięta”.

### Ankieta

Dotknij „Ankieta” i wpisz „Pytanie ankiety” oraz co najmniej dwie opcje w „Opcja”. Możesz dodać kolejne przez „Dodaj opcję”, włączyć „Zezwól na wielokrotny wybór” i dotknąć „Utwórz ankietę”. Wyniki zobaczysz przez „Zobacz głosy”.

### Wyciszanie

W menu pokoju „Opcje pokoju” wybierz „Informacje o pokoju”, a potem „Wycisz powiadomienia”.

### Gdy nie działa

- Bez internetu aplikacja pokazuje, że wiadomości wyślesz po powrocie sieci.
- Gdy nie ma żadnych pokoi, zobaczysz „Brak dostępnych pokoi czatu.”.
- Gdy wyszukiwanie nic nie znajdzie, zobaczysz „Brak rozmów pasujących do wyszukiwania.”.

Inaczej mówiąc: rozmowa, wiadomości, pokój, grupa.

## Kontakt

route: /kontakt

Tutaj znajdziesz kontakty do osób, które wspierają pielgrzymkę.

### Jak zadzwonić

1. Otwórz menu i wybierz „Kontakt”.
2. Przy wybranej osobie dotknij „Zadzwoń”.

### Gdy nie działa

- Wymaga zalogowania. Bez niego zobaczysz „Zaloguj się, aby zobaczyć kontakty pielgrzymki.”.
- Gdy dla twojej pielgrzymki nie ma kontaktów, zobaczysz „Brak kontaktów dla tej pielgrzymki.”.

Inaczej mówiąc: telefon do organizatora, wsparcie, pomoc.

## Aktualności

route: /aktualnosci

Tutaj czytasz komunikaty od organizatora. Wymaga zalogowania.

### Jak przeczytać aktualność

1. Otwórz menu i wybierz „Aktualności”.
2. Dotknij wpisu. Jeśli treść jest skrócona, dotknij „Zobacz w całości”.
3. Plik pobierzesz przyciskiem „Pobierz plik”. Link otworzysz przyciskiem „Otwórz link”.

Jeśli autor nie jest podany, pokazuje się „Organizator”.

### Gdy nie działa

- Gdy nie ma żadnych komunikatów, zobaczysz „Brak aktualności.”.

Inaczej mówiąc: ogłoszenia, komunikaty, nowości.

## Dokumenty

route: /dokumenty

Tutaj znajdziesz dokumenty dla twojej pielgrzymki. Wymaga zalogowania.

### Jak otworzyć dokument

1. Otwórz menu i wybierz „Dokumenty”.
2. Przy dokumencie dotknij „Podgląd”, „Pobierz dokument”, „Drukuj” albo „Otwórz PDF”. Dostępne przyciski zależą od dokumentu.
3. Wydruk odbierzesz u koordynatora grupy przed wymarszem.

### Gdy nie działa

- Gdy dokument jest jeszcze przygotowywany, zobaczysz „Dokument w przygotowaniu”.
- Gdy nie ma dokumentów, zobaczysz „Brak dokumentów dla tej pielgrzymki.”.
- W aplikacji na telefonie pobieranie może być niedostępne. Wtedy skorzystaj z wersji w przeglądarce.

Inaczej mówiąc: PDF, plik, wydruk, papiery.

## Tłumacz offline

route: /tlumacz

Tłumacz przetłumaczy zdjęcie, PDF albo tekst. Zalogowany użytkownik z zasięgiem może korzystać z trybu „Chmura (Cloudflare AI)” po zaznaczeniu zgody, albo przełączyć się na tryb „Lokalnie (offline)” bez internetu (po pobraniu modeli).

### Jak pobrać modele offline

1. Otwórz menu i wybierz „Tłumacz offline”.
2. W części „Modele offline” dotknij „Pobierz modele”. Aplikacja podaje rozmiar pobierania.
3. Status pokaże „Modele gotowe” albo „Modele niepobrane”.

### Jak przetłumaczyć

1. Wybierz „Język źródłowy” i „Język docelowy”. „Zamień języki” zamienia je miejscami.
2. Wybierz „Dokument lub zdjęcie” (zdjęcie, PDF albo plik tekstowy do 25 MB) albo wpisz tekst w „Albo wklej tekst”.
3. Dotknij „Przetłumacz plik” albo „Przetłumacz tekst”.
4. Wynik zobaczysz w „Tłumaczenie”. Przycisk „Kopiuj tłumaczenie” skopiuje go.

### Sprawdzanie tłumaczenia (opcjonalne)

Włącz „Sprawdzaj tłumaczenie”. Potrzebny jest osobny model sprawdzający, który też pobierzesz raz. Sprawdzanie na telefonie może być wolne.

### Gdy nie działa

- Gdy modele nie są pobrane, najpierw dotknij „Pobierz modele”.
- Gdy rozpoznany tekst jest zły, popraw go przyciskiem „Popraw rozpoznany tekst”.

Inaczej mówiąc: tłumacz, skan, zdjęcie dokumentu.

## Asystent

route: /asystent

Asystent odpowiada na pytania o aplikację. Wymaga zalogowania. Domyślnie działa w tym telefonie. Możesz też przełączyć go na „Użyj Cloudflare AI (chmura)” albo na OpenRoutera (usługi w internecie).

### Asystent w tym telefonie

1. Otwórz menu i wybierz „Asystent”.
2. Przy pierwszym użyciu aplikacja poprosi o pobranie modelu. Pobierasz go raz, najlepiej przez Wi-Fi, a aplikacja podaje jego rozmiar.
3. Gdy model jest gotowy, wpisz pytanie w „Twoje pytanie” i dotknij „Wyślij”.
4. Możesz też dotknąć przykładowego pytania nad polem. Ikona spinacza w polu dodaje dokument (PDF albo notatkę), a „Moje dokumenty” pokazuje listę dodanych. „Nowa rozmowa” zapisuje bieżącą rozmowę w „Historia rozmów” (do 20 rozmów w tym telefonie); stamtąd wrócisz do niej albo usuniesz ją ikoną kosza. Na telefonie „Nowa rozmowa”, „Historia rozmów” i „Moje dokumenty” są w menu ☰ nad rozmową. Historia znika po wylogowaniu, a historia OpenRoutera także po jego wyłączeniu.

Rozmowa nie wychodzi z telefonu i działa też bez internetu. Do wyboru są modele: Mały (ok. 570 MB), Mały+ (ok. 620 MB), Średni (ok. 1,2 GB), Średni+ (ok. 1,3–1,5 GB), Duży (ok. 2,8–3,8 GB) oraz Duży+ (ok. 4,7–5,4 GB); model zmienia się w menu modelu w prawym górnym rogu. Na urządzeniach sprzed 2024 roku wybierz model Mały lub Mały+, a warianty Duży i Duży+ wymagają dużo pamięci RAM/WebGPU. Pobrany model usuniesz w tym samym menu (Usuń pobrany model).

### Przełączenie na Cloudflare AI

1. Na stronie asystenta dotknij „Użyj Cloudflare AI (chmura)”.
2. Zapoznaj się z informacją o ZDR i zaznacz „Rozumiem i zgadzam się na wysyłanie pytań do Cloudflare Workers AI (ZDR, bez trenowania)”.
3. Dotknij „Włącz Cloudflare AI”. Tryb działa wyłącznie z internetem po zalogowaniu; przy braku zasięgu lub limicie wrócisz do modelu w telefonie.

### Przełączenie na OpenRoutera

1. Na stronie asystenta dotknij przycisku modelu w prawym górnym rogu („Zmień model”) i wybierz „OpenRouter”.
2. Zaznacz „Rozumiem i zgadzam się na wysyłanie rozmowy do OpenRoutera”.
3. Wpisz „Klucz API OpenRouter”. Klucz utworzysz na openrouter.ai w ustawieniach konta.
4. Opcjonalnie wpisz model w pole „Model (np. openrouter/auto)”.
5. Dotknij „Włącz asystenta”.

Żeby wrócić do modelu w telefonie, w tym samym menu wybierz „Model w telefonie” i potwierdź „Wyłącz OpenRouter”.

Ważne: treść rozmowy trafia do OpenRoutera i do wybranego modelu, czyli poza aplikację. Nie wpisuj danych, których nie chcesz przekazać. Klucz zostaje tylko w tym telefonie i znika po wylogowaniu.

### Gdy nie działa

- Gdy model w telefonie się nie przygotuje, aplikacja pokaże błąd. Spróbuj ponownie albo przełącz się na OpenRoutera.
- Jeśli odpowiedzi z OpenRoutera nie ma, sprawdź połączenie z internetem i klucz API.
- Gdy asystent czegoś nie wie, powinien to powiedzieć wprost.

Inaczej mówiąc: bot, czatbot, pomocnik, AI.

## Opinia anonimowa

route: /opinia-anonimowa

Tutaj wyślesz opinię o pielgrzymce albo aplikacji. Wysłanie wymaga zalogowania, ale opinia nie zawiera identyfikatora konta ani adresu IP i nie da się jej powiązać z twoim kontem.

### Jak wysłać opinię

1. Zaloguj się.
2. Otwórz menu i wybierz „Opinia anonimowa”.
3. Wybierz „Czego dotyczy opinia” i wpisz „Twoja opinia”. Możesz napisać do 10 000 znaków.
4. Opcjonalnie wypełnij „Uczelnia (opcjonalnie)”, „Płeć (opcjonalnie)” i „Wiek (opcjonalnie)”.
5. Dotknij „Wyślij opinię”.

Możesz wysłać kilka opinii. Każda zapisuje się osobno.

### Gdy nie działa

- Gdy formularz nie chce się wysłać, sprawdź, czy wybrałeś temat i napisałeś opinię.
- Jeśli anonimowe opinie są wyłączone, aplikacja to pokaże.

Inaczej mówiąc: anonimowa skrzynka opinii, uwagi, sugestie.

## Ustawienia

route: /ustawienia

Tutaj zmienisz wygląd aplikacji i wielkość tekstu. Zakładka działa bez logowania.

### Jak zmienić

1. Dotknij ikonę koła zębatego w górnym pasku albo wybierz „Ustawienia” w menu.
2. W „Motyw” wybierz „jasny” albo „ciemny”.
3. W „Rozmiar tekstu” ustaw wielkość od 50% do 150%, co 10%.

Inaczej mówiąc: wygląd, ciemne tło, powiększ tekst.

## Logowanie

route: /logowanie

Hasła w aplikacji nie ma. Logujesz się jednorazowym kodem, który przychodzi na e-mail.

### Jak się zalogować

1. Wpisz swój adres w „Adres e-mail” i dotknij „Wyślij kod”.
2. Na adres przyjdzie kod z sześciu cyfr. Wpisz go w „Kod z e-maila” i dotknij „Zaloguj”.

Aplikacja zawsze pisze tak samo, nawet gdy adresu nie ma w systemie: „Jeśli ten adres jest w systemie, wysłaliśmy na niego kod”.

### Gdy nie działa

- Kod nie przyszedł: sprawdź, czy adres jest dobry, i zajrzyj do folderu ze spamem.
- Kolejny kod wyślesz przyciskiem „Wyślij kod ponownie”, gdy minie czas odliczany na ekranie.
- Po pięciu błędnych próbach wyślij nowy kod.
- Gdy kod wygasł, wyślij nowy.

Inaczej mówiąc: kod z e-maila, jednorazowy kod, logowanie bez hasła.

## Zapis na pielgrzymkę

route: /zapis

Tutaj zapiszesz się na pielgrzymkę, jeśli zapisy są otwarte.

### Jak się zapisać

1. Otwórz menu i wybierz „Zapisz się”.
2. Wybierz „Pielgrzymka”.
3. Wypełnij pola: „Imię”, „Nazwisko”, „E-mail”, „Telefon”, „Data urodzenia”, „Jednostka wojskowa”, „Stopień” i „Stanowisko”.
4. Zaznacz zgody, o które prosi formularz.
5. Dotknij „Zapisz się na pielgrzymkę”.

### Gdy nie działa

- Pole „To pole jest wymagane” oznacza, że musisz je uzupełnić.
- Gdy zapisy są zamknięte, aplikacja to pokaże.
- Gdy masz już zapis na tę pielgrzymkę, aplikacja to też pokaże.
- Bez sieci zapis trafi do kolejki i wyśle się sam po powrocie internetu.

Inaczej mówiąc: rejestracja, zgłoszenie, zapis na wyjazd.

## Moje konto

route: /moje-konto

Tutaj zobaczysz swoje konto. Jeśli jesteś zapisany na pielgrzymkę, zobaczysz też sekcję „Mój zapis” z „Pielgrzymka” i „Status zapisu”. Gdy przypisano ci grupę, pokaże się także „Grupa”. Sekcja „Moje dane” pokazuje dane z twojego zapisu.

### Jak sprawdzić

1. Otwórz menu i wybierz „Profil pielgrzyma”.
2. Na górze zobaczysz swoje imię i adres e-mail.
3. Jeśli masz zapis, przewiń w dół do „Mój zapis” i „Moje dane”.

### Gdy nie działa

- Jeśli nie masz jeszcze zapisu, zobaczysz tylko swoje konto. Zapisz się przez „Zapisz się” w menu.
- Gdy nie jesteś zalogowany, zobaczysz „Nie jesteś zalogowany”. Dotknij „Zaloguj się kodem OTP”.

Inaczej mówiąc: moje dane, mój zapis, profil.

## Rozwiązywanie problemów

### Brak internetu

Gdy nie ma sieci, aplikacja pokazuje zapisane dane i komunikat „Brak połączenia - pokazujemy dane zapisane na urządzeniu”. Mapa, czat i kalendarz wymagają połączenia, żeby działać w pełni.

Gdy synchronizacja się nie udała, aplikacja pokaże, że dane mogą być nieaktualne. Połącz się z internetem i spróbuj ponownie.

### Strona nie istnieje

Gdy wpiszesz zły adres, zobaczysz „Nie znaleziono strony”. Wróć przyciskiem „Plan pielgrzymki”.

### Brak dostępu do treści

Niektóre zakładki wymagają logowania. Zobaczysz wtedy komunikat z prośbą o zalogowanie, na przykład „Zaloguj się, aby zobaczyć plan pielgrzymki.”. Zaloguj się kodem z e-maila, jak opisano w sekcji Logowanie.

### Kod logowania nie przyszedł

Zobacz sekcję Logowanie.

## Dysk

route: /dysk

Dysk to lista linków do materiałów zewnętrznych (dokumenty, nagrania, strony) przypisanych do Twojej grupy.

### Jak otworzyć link

1. Dotknij „Dysk” w menu.
2. Wybierz pozycję z listy. Link otworzy się w przeglądarce.

## Msza na żywo

route: /msza

Msza na żywo pokazuje na ekranie tłumaczenie mszy na język polski. Zalogowany użytkownik online może korzystać z trybu „Chmura (Cloudflare AI)” po wyrażeniu zgody, albo z trybu „Lokalnie (offline)”, gdzie dźwięk nie jest wysyłany z telefonu i dostępne są rozmiary modelu mowy.

### Jak włączyć napisy

1. Otwórz stronę Msza.
2. W trybie lokalnym przy pierwszym uruchomieniu wybierz rozmiar w „Rozmiar lokalnego modelu mowy” i pobierz modele mowy i tłumaczenia. Pobierają się tylko po Twoim kliknięciu.
3. Włącz tryb na żywo przyciskiem „Zacznij tłumaczenie”. Przewinięcie ręczne zatrzymuje automatyczne przewijanie.

### Bez zasięgu

Po pobraniu modeli tryb działa bez internetu.

## Nagrania

route: /nagrania

Nagrania to materiały audio podzielone na kategorie, np. konferencje albo rozważania.

### Jak posłuchać nagrania

1. Dotknij „Nagrania” w menu.
2. Wybierz kategorię, a potem nagranie. Odtwarzacz działa w przeglądarce.

### Tryb offline

Nagranie możesz pobrać do telefonu. Wtedy odtworzysz je bez zasięgu.

## Zainstaluj aplikację

route: /zainstaluj

Ta strona pokazuje, jak zainstalować aplikację na ekranie głównym telefonu. Działa też bez zasięgu, po pierwszym wczytaniu.

### Jak zainstalować

1. Otwórz stronę „Zainstaluj aplikację”.
2. Dotknij „Zainstaluj teraz”, jeśli przeglądarka pokazuje takie polecenie. Jeśli nie, postępuj według instrukcji na stronie.
