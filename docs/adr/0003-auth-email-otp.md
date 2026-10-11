# ADR-0003: Logowanie kodem jednorazowym (OTP) na e-mail, bez haseł

- **Status:** Zatwierdzony
- **Data:** 2026-10-11
- **Decydenci:** Zespół projektu (decyzja właściciela produktu: pasjonatprogramowania) (wymóg właściciela produktu)
- **Dotyczy:** `apps/api` (hooki, szablony e-mail), `apps/web`, `apps/admin`, `packages/api-client`


> **Korekta:** ustalenia dotyczące wersji PocketBase, procedury backupu i limitów OTP
> zostały zweryfikowane na kodzie wersji 0.40.5 i doprecyzowane w [ADR-0011](0011-pocketbase-0-40-ustalenia.md).
> Ten dokument pozostaje w mocy w zakresie, w jakim ADR-0011 go nie koryguje.

## Kontekst

Wymaganie właściciela produktu, sformułowane dosłownie: użytkownik podaje e-mail,
otrzymuje na niego **kod potwierdzający**, że to on; **nie ma resetowania hasła**
(świadomie, ze względu na ryzyko bezpieczeństwa w tym przepływie); kod ma być
**przechowywany tak, aby nie wygasł** przed użyciem.

Użytkownicy to w większości osoby nietechniczne, w wieku 30–70 lat, korzystające
głównie z telefonu, często w warunkach słabego zasięgu (trasa pielgrzymki, teren
wiejski, roaming). Zapomina hasła niemal na pewno — a każde wsparcie „nie mogę się
zalogować" to telefon do organizatora. Jednocześnie system gromadzi dane osobowe
uczestników (imię, nazwisko, kontakt, PESEL w niektórych przypadkach), więc
bezpieczeństwo nie może być fikcją.

Analiza ryzyka przepływu „reset hasła" (dlaczego właściciel go odrzuca):

1. Reset hasła to **drugi, równoległy kanał uwierzytelniający** — jeśli e-mail jest
   przejęty, atakujący ma pełny dostęp bez znajomości hasła. Dodawanie hasła staje się
   wtedy ceremonialne.
2. Reset wymaga tokenu z linkiem, który wycieka przez nagłówki `Referer`, historię
   przeglądarki, współdzielone skrzynki i skanery poczty (link zostaje „zużyty" zanim
   dotrze do użytkownika).
3. Enumeration: endpoint resetu ujawnia, które adresy istnieją w systemie.
4. Wymaga drugiego szablonu e-maila, drugiego zestawu limitów i drugiej ścieżki testowej.

Wniosek: **jeden kanał uwierzytelniania zamiast dwóch** — e-mail — jest prostszy
i bezpieczniejszy niż e-mail + hasło + reset.

## Decyzja

**Przyjmujemy logowanie wyłącznie kodem jednorazowym (OTP) wysyłanym na e-mail.
Nie istnieje hasło, nie istnieje przepływ jego resetowania.**

Przepływ:

1. Użytkownik podaje e-mail na ekranie logowania.
2. Backend tworzy/reaktywuje konto (rejestracja jest otwarta dla każdego) i wysyła
   6-cyfrowy kod na ten adres.
3. Użytkownik wpisuje kod w aplikacji. Kod jest ważny **15 minut** i jednorazowy.
4. Po poprawnej weryfikacji backend wydaje token sesji (PocketBase auth token, czas życia 30 dni)
   i użytkownik jest zalogowany. Sesja jest odświeżana przy starcie aplikacji.
5. Wylogowanie unieważnia token po stronie klienta i usuwa go z pamięci trwałej.

Wymagania wiążące dla implementacji:

1. **Wykorzystujemy wbudowany mechanizm OTP PocketBase** (kolekcja typu `auth`,
   `otp.enabled = true`, endpointy `request-otp` i `auth-with-otp`), a nie własna
   implementacja kodów. Nie piszemy własnego generowania, hashowania ani porównywania kodów.
2. **Czas ważności kodu: 15 minut**, liczony w UTC. Wszystkie kontenery mają `TZ=UTC`
   (patrz `.env.example`), a czas w bazie zapisywany jako UTC bez stref lokalnych.
   To jest zabezpieczenie przed błędem klasy „kod wygasa natychmiast", który jest
   typową przyczyną frustracji w tym przepływie.
3. **Interpretacja wymagania „kod cache'owany w pamięci, aby nie wygasł":**
   - rekord kodu **musi** trafić do trwałej bazy (a nie do pamięci procesu), aby restart
     kontenera nie kasował kodów w trakcie wysyłki;
   - **ponowne żądanie kodu dla tego samego adresu nie unieważnia poprzedniego kodu**,
     dopóki ten nie wygaśnie (użytkownik, który kliknął „wyślij ponownie", nie gubi
     kodu, który właśnie dostał);
   - hook wysyłki e-maila **nie może blokować odpowiedzi HTTP** — wysyłka jest asynchroniczna,
     a kod zapisany przed jej rozpoczęciem. Awaria SMTP nie może zniszczyć kodu.
   - kod wysłany pozostaje ważny przez pełne 15 minut także wtedy, gdy użytkownik
     zamknie i ponownie otworzy aplikację (stan „kod wysłany" jest odtwarzany z localStorage
     razem ze znacznikiem czasu wygaśnięcia).
4. **Jednorazowość:** po udanej weryfikacji kod jest kasowany i nie może być użyty ponownie.
5. **Limity (wymagane, nie opcjonalne).** Uwaga zweryfikowana w kodzie PocketBase 0.40.5:
   wbudowany limiter żądań jest **domyślnie wyłączony** i kluczuje po **adresie IP**,
   a limit prób wpisania kodu jest **zahardkodowany na 5 prób / 180 s** na rekord OTP.
   Dlatego limity „per e-mail" musimy zrealizować sami (hook + licznik w kolekcji):
   - maks. 1 wysyłka na ten sam e-mail na 60 s (odliczanie pokazane w UI) — **własny hook**,
   - maks. 5 wysyłek na e-mail na godzinę — **własny hook**,
   - maks. 5 prób wpisania kodu na jeden kod — **mechanizm wbudowany** (nie konfigurowalny),
   - maks. 20 żądań na adres IP na godzinę — **włączyć wbudowany limiter**
     (`RateLimits.Enabled` + reguły dla `*:requestOTP` i `*:authWithOTP`).
   Test negatywny (6. żądanie → 429) jest obowiązkowy: zadanie `A-04`.

   **Ograniczenie do udokumentowania:** PocketBase nie wysyła nowej wiadomości, gdy istnieje
   już 10 nieużytych, niewygasłych kodów dla danego adresu — ponownie używa najstarszego
   rekordu i zwraca jego `otpId`. Przy 15-minutowym TTL wymaga to patologicznego
   klikania, ale UI musi mieć twardy cooldown 60 s i komunikat „użyj kodu z poprzedniej
   wiadomości".
6. **Brak enumeracji kont:** odpowiedź na `request-otp` jest **identyczna** (kod 204/200,
   ten sam czas odpowiedzi w granicach rozsądku) niezależnie od tego, czy adres istnieje.
   Nie ma osobnego endpointu „sprawdź czy konto istnieje".
7. **Brak haseł w systemie:** kolekcja użytkowników ma wyłączone logowanie hasłem.
   Endpointy hasłowe PocketBase pozostają nieużywane; jeśli są dostępne, muszą być
   zablokowane regułą na poziomie kolekcji.
8. **Bezpieczeństwo transportu i treści:** HTTPS wymuszone (Caddy), kod w treści e-maila
   (nie link — linki padają ofiarą skanerów i prefetchu), e-mail zawiera nazwę pielgrzymki
   i informację „jeśli to nie Ty, zignoruj".
9. **Ochrona przed zgadywaniem:** kod 6-cyfrowy = 10^6 możliwości, przy 5 próbach na kod
   i blokadzie naliczonej wyżej ryzyko jest akceptowalne.
10. **Token sesji:** przechowywany w `localStorage` (a nie w cookie) — uzasadnienie:
    aplikacja jest SPA serwowaną z tej samej domeny co API, ale wolimy jawny model
    „Bearer token" od CSRF-owej zależności od cookies. Koszt: token dostępny dla XSS —
    mitygacja: brak wstrzykiwania niezaufanego HTML, CSP, brak `v-html` na treściach użytkownika.

**Samodzielna rejestracja a OTP.** PocketBase nie tworzy konta „przy okazji" żądania kodu
tak, jak robi to logowanie hasłem. Pierwszy `request-otp` dla nieznanego adresu wymaga
**hooka `onRecordRequestOTPRequest`**, który zakłada rekord w kolekcji `users`
(z `role = "user"`), zanim kod zostanie wygenerowany. Bez tego hooka nowy użytkownik
nigdy się nie zaloguje — to najczęstsza pułapka tego przepływu i pierwszy test integracyjny.

**Konto techniczne administratora systemu.** Panel diagnostyczny PocketBase (`/_/`)
loguje **superusera hasłem** — to jedyny wyjątek od zasady „zero haseł". Jest świadomie
zaakceptowany: konto techniczne, dostępne tylko przez tunel SSH, długie hasło z menedżera,
z włączonym MFA. **Organizatorzy nie dostają konta superusera** — logują się przez OTP
w `apps/admin`. Superuser ignoruje reguły dostępu, więc użycie go do codziennej pracy
byłoby obejściem całego modelu bezpieczeństwa.

Role: `user` (domyślna, rejestracja otwarta) oraz `admin` (nadawana ręcznie przez
administratora systemu w panelu). Rola jest polem w rekordzie użytkownika i podstawą
reguł dostępu do danych.

## Konsekwencje

### Pozytywne

- **Zero haseł do zapomnienia** — znika najczęstszy powód kontaktu ze wsparciem.
- Nie ma przepływu resetu, więc nie ma wektora ataku, którego właściciel się obawiał.
- Silniejsze bezpieczeństwo niż hasło: kod jest krótkotrwały i jednorazowy, nie ma
  reużywalnego sekretu w bazie, który można wyciec.
- Mniej kodu: brak ekranu rejestracji, brak ekranu resetu, brak polityki haseł,
  brak hashów do migracji.
- Otwarcie rejestracji dla każdego jest bezpieczne — nie ma czego „zepsuć" rejestracją.

### Negatywne / koszty

- **Zależność od dostarczalności e-maili.** Jeśli wiadomość wpadnie do spamu, użytkownik
  nie wejdzie. Mitygacja: SPF, DKIM, DMARC dla domeny nadawcy (zadanie `B-0x`),
  transakcyjny dostawca (Resend/Postmark) zamiast własnego SMTP, treść bez słów-spam-triggerów,
  jasna informacja w UI „sprawdź folder spam".
- **Koszt i limit wysyłki.** Każde logowanie to e-mail. Przy ~2000 użytkowników i
  kilku logowaniach miesięcznie to tysiące wiadomości — trzeba wybrać plan dostawcy
  z odpowiednim limitem (zadanie `D-0x`).
- **Wymaga internetu przy pierwszym logowaniu** — aplikacja offline nie zaloguje nowego
  użytkownika. Mitygacja: sesja 30 dni + „zapamiętaj to urządzenie", więc offline
  działa dla już zalogowanych.
- **Utrata dostępu do skrzynki = utrata konta.** Świadoma decyzja: nie ma procedury
  odzyskiwania. Administrator systemu może ręcznie zmienić adres e-mail uczestnika
  (zadanie `A-0x`) — to jedyna ścieżka.
- Użytkownik bez własnego adresu e-mail nie może założyć konta. Mitygacja: organizator
  może dodać uczestnika do listy bez konta (zapis „papierowy" prowadzony przez admina).

### Neutralne

- Kod 6-cyfrowy, nie 8 — kompromis między wygodą wpisywania na telefonie a entropią;
  bezpieczeństwo opiera się na limitach prób, nie na długości kodu.
- Token w `localStorage` pozostaje ważny po zamknięciu przeglądarki — zamierzone.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| E-mail + hasło + reset hasła | Dokładnie to, czego właściciel nie chce: dwa kanały uwierzytelniania, dodatkowy wektor ataku w resecie, hasła do zapomnienia. |
| Magic link (kliknij link w e-mailu) | Linki są zużywane przez skanery bezpieczeństwa poczty i prefetch przeglądarki, wyciekają w nagłówku `Referer`, a na telefonie przełączanie appka→poczta→appka jest wolniejsze niż przepisanie 6 cyfr. Kod w treści jest odporny na te problemy. |
| OAuth (Google/Apple/Facebook) | Wymaga konta u dostawcy (bariera dla starszych użytkowników), zależność od zewnętrznego dostawcy, problem z użytkownikami bez konta Google, komplikacje RODO (transfer danych), trudniejsze testowanie w CI. |
| Logowanie przez SMS | Koszt za wiadomość, problemy z dostarczalnością do polskich operatorów, wymaga numeru telefonu (dane osobowe). Może być **drugim** kanałem w przyszłości. |
| Hasło + TOTP (aplikacja authenticator) | Zbyt złożone dla grupy docelowej; wymaga instalacji dodatkowej aplikacji. |
| Anonimowe logowanie urządzenia | Utrata urządzenia = utrata dostępu i tożsamości; brak możliwości przypisania zapisu do osoby. |

## Powiązane

- [ADR-0002](0002-backend-pocketbase.md) — wykorzystywany mechanizm OTP
- [ADR-0010](0010-lokalizacja-bezpieczenstwo-danych.md) — dane osobowe, RODO, retencja
- Źródło: [PocketBase — OTP authentication](https://pocketbase.io/docs/authentication/#otp)
- Weryfikacja kontraktu na kodzie PocketBase 0.40.5: [`docs/recon/04-backend-eval.md`](../recon/04-backend-eval.md), § 2.1 i § 2.2
- Issues: `A-01`..`A-12`
