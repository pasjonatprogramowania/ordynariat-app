# Dane ewaluacji OCR i tłumaczenia

Juliusz Verne, „W 80 dni dookoła świata”, rozdziały I–IV, w trzech językach. Utwór jest w domenie publicznej.

| Plik                                         | Źródło                                                                                        | Rola                             |
| -------------------------------------------- | --------------------------------------------------------------------------------------------- | -------------------------------- |
| `fr_ch1_4.txt`                               | oryginał francuski (1872), domena publiczna                                                   | wzorzec OCR, źródło tłumaczenia  |
| `en_ch1_4.txt`                               | przekład angielski G. M. Towle (1873), domena publiczna                                       | wzorzec OCR, źródło tłumaczenia  |
| `pl_ch1_4.txt`                               | przekład polski, tłumacz nieznany, [Wolne Lektury](https://wolnelektury.pl), domena publiczna | wzorzec OCR, wzorzec tłumaczenia |
| `{fr,en,pl}_ch1_4_images.pdf`                | ten sam tekst złożony jako obraz, pismo drukowane                                             | wejście OCR                      |
| `{fr,en,pl}_ch1_4_images_handwriting-v2.pdf` | ten sam tekst, krój naśladujący pismo odręczne                                                | wejście OCR                      |

PDF-y (po ok. 4 MB) nie są w repozytorium, tylko lokalnie (`.gitignore`). Bez nich działa tylko część testów jednostkowych, a nie `book-eval.mjs`.

## Korekta tekstów wzorcowych

Oryginały wyciągnięte z PDF są w `raw/` (lokalnie). `clean_references.py` poprawia wyłącznie błędy mechaniczne ekstrakcji, bez zmian treści:

- wszystkie: końce linii LF, numery stron, wielokrotne spacje, wcięcia;
- `en`: inicjały rozdziałów wyciągnięte w złe miejsce (M/F/P/H) i 274 słowa rozbite spacją („h aving”, „mi nd”);
- `pl`: znaki z prywatnego obszaru fontu (cyfry, kapitaliki), glify z bloku telugu zamiast polskich liter (`గ`→j, `ఝ`→ł, `డ`→ż, `ట`→ś, `జ`→ę), ligatury (Dz, dz, fi, fl, fr), dzielenie wyrazów na końcu linii, „T o”, „rozmow a”.

```bash
for f in en fr pl; do python -I clean_references.py raw/${f}_ch1_4.txt ${f}_ch1_4.txt; done
```

Skrypt kończy się błędem, jeśli w wyniku zostanie znak z bloku telugu lub z prywatnego obszaru Unicode.
