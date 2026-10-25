# Poczta — protokół testu dostarczalności (4 skrzynki)

> **Status: DO WYKONANIA PRZED PRODUKCJĄ.** Ten dokument jest protokołem testu,
> a nie dowodem jego wykonania. Wiersze tabeli w § 3 wypełnia osoba przeprowadzająca
> test. Bez zaliczonego testu nie uruchamiamy produkcji (zadanie
> [`R-10`](../backlog/epiki/E8-bezpieczenstwo-dane.md#r-10--dostawca-e-mail-zgodny-z-rodo-spf-dkim-dmarc-umowa-powierzenia)),
> bo kod logowania w spamie oznacza, że nikt się nie zaloguje.

## 1. Cel

Potwierdzić, że wiadomość z kodem OTP:

1. dociera do **inboxa** (nie do spamu, kwarantanny ani kosza) na czterech typach
   skrzynek: Gmail, Outlook, polska skrzynka (WP/Interia) i skrzynka firmowa,
2. przechodzi uwierzytelnienie nadawcy: `spf=pass`, `dkim=pass`, `dmarc=pass`,
3. dociera w rozsądnym czasie (cel: poniżej 60 s),
4. nie zawiera linku, załącznika ani kodu w temacie,
5. nie pozostawia kodu OTP w logach ani w `email_messages`.

## 2. Warunki wstępne

- [ ] Dostawca poczty wybrany i umowa powierzenia podpisana ([`poczta.md`](poczta.md) § 1).
- [ ] Rekordy SPF, DKIM i DMARC wdrożone i widoczne w DNS ([`poczta.md`](poczta.md) § 4–5).
- [ ] Minęły co najmniej 24 h od zmiany DNS (propagacja i reputacja).
- [ ] Zbudowany obraz aplikacji z docelową konfiguracją `MAIL_FROM`, `MAIL_FROM_NAME`
      i szablonem OTP.
- [ ] Przygotowane **cztery testowe skrzynki** — adresy wpisujemy ręcznie do tabeli,
      **nie commitujemy ich** do repozytorium (dane osobowe).
- [ ] `email_messages` i logi API są dostępne do odczytu po teście.

## 3. Tabela wyników

Adresy testowe są celowo puste. Wpisz je lokalnie w kopii roboczej; w repozytorium
może pozostać wyłącznie opis „skrzynka testowa Gmail" itd.

| Skrzynka | Adres testowy | Folder | Czas dostarczenia (UTC) | SPF | DKIM | DMARC | Uwagi |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Gmail | `[adres testowy — wpisz ręcznie]` | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA |
| Outlook / Microsoft 365 | `[adres testowy — wpisz ręcznie]` | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA |
| WP / Interia | `[adres testowy — wpisz ręcznie]` | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA |
| Firmowa (dowolny dostawca) | `[adres testowy — wpisz ręcznie]` | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA |

**Status całości:** DO WYKONANIA PRZED PRODUKCJĄ.

## 4. Przebieg testu

1. Wyślij kod OTP z aplikacji na pierwszą skrzynkę. Zapisz godzinę wysłania w UTC.
2. Sprawdź folder **inbox**, potem spam, kwarantannę i kosz. Zapisz folder i godzinę
   odbioru (UTC); czas dostarczenia = różnica.
3. Pobierz pełne nagłówki wiadomości i znajdź `Authentication-Results`.
4. Powtórz kroki 1–3 dla pozostałych trzech skrzynek.
5. Otwórz `email_messages` i potwierdź, że dla każdej wysyłki jest wpis ze statusem
   `sent` (albo `failed` z czytelnym błędem) i **bez kodu OTP**.
6. Przejrzyj logi API i Caddy (`docker logs --since 1h api`, `docker logs --since 1h caddy`)
   i potwierdź brak sześciocyfrowego kodu, `otpId` i pełnego adresu e-mail.
7. Powtórz test po 24 h na jednej skrzynce — pierwszy wynik bywa zaburzony przez
   rozgrzewkę reputacji domeny.
8. Wklej wynik do tabeli § 3 i podpisz test w § 7.

### Przykład nagłówka do skopiowania

```text
Authentication-Results: mx.example.net;
       spf=pass smtp.mailfrom=<domena>;
       dkim=pass header.i=@<domena> header.s=<selektor>;
       dmarc=pass (p=QUARANTINE sp=QUARANTINE) header.from=<domena>
```

Interpretacja:

| Wynik | Znaczenie | Działanie |
| --- | --- | --- |
| `spf=pass` | serwer wysyłający jest upoważniony przez rekord SPF | OK |
| `dkim=pass` | podpis DKIM jest poprawny i zgodny z domeną | OK |
| `dmarc=pass` | polityka DMARC przeszła (SPF albo DKIM aligned) | OK |
| `spf=softfail` / `neutral` | dostawca nie jest jednoznacznie upoważniony | popraw rekord SPF |
| `dkim=fail` | zły selektor, klucz lub modyfikacja treści | popraw rekord DKIM i szablon |
| `dmarc=fail` | treść nie jest aligned z domeną | nie uruchamiaj produkcji |

## 5. Kryteria zaliczenia

- [ ] Wszystkie cztery skrzynki: folder **inbox**.
- [ ] Wszystkie cztery skrzynki: `spf=pass`, `dkim=pass`, `dmarc=pass`.
- [ ] Czas dostarczenia poniżej 60 s dla co najmniej trzech skrzynek; żadna
      skrzynka nie przekroczyła 5 minut.
- [ ] Wiadomość nie zawiera linku, załącznika ani kodu w temacie.
- [ ] `email_messages` ma wpisy wysyłki bez kodu OTP.
- [ ] Logi API i Caddy nie zawierają kodu OTP, `otpId` ani pełnego adresu e-mail.

## 6. Postępowanie przy niepowodzeniu

| Objaw | Prawdopodobna przyczyna | Działanie |
| --- | --- | --- |
| Folder spam | reputacja domeny, brak DMARC `p=reject`, treść szablonu | sprawdź SPF/DKIM/DMARC; po 4 tygodniach przejdź na `p=reject`; popraw treść |
| `dkim=fail` | zły selektor albo klucz | porównaj rekord z panelem dostawcy; rotuj klucz |
| `dmarc=fail` | domena `From` inna niż domena SPF/DKIM | ustaw `MAIL_FROM` na własną domenę |
| Brak wiadomości | limit planu, blokada dostawcy, zły `SMTP_HOST` | sprawdź `email_messages`, panel dostawcy i limit planu |
| Opóźnienie > 5 min | kolejka dostawcy | zgłoś do dostawcy; nie uruchamiaj produkcji do wyjaśnienia |

## 7. Podpis testu

| Data (UTC) | Osoba (rola) | Dostawca | Wersja / tag aplikacji | Wynik | Uwagi |
| --- | --- | --- | --- | --- | --- |
| DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO UZUPEŁNIENIA | DO WYKONANIA PRZED PRODUKCJĄ | — |

## 8. Powiązane dokumenty

- [`poczta.md`](poczta.md) — decyzja o dostawcy, DNS, szablon OTP
- [`rodo.md`](rodo.md) § 9 — transfer poza EOG i blokada produkcji
- [`operacje.md`](operacje.md) § 5, § 7 — monitoring i typowe problemy z pocztą
- [`sekrety.md`](sekrety.md) — rotacja sekretów poczty i tokenu DMARC
