# Klucze szyfrowania backupów (age)

Backupy opuszczające serwer są szyfrowane kluczem publicznym (`age`).
Klucz publiczny jest w `recipient.txt` — można go wersjonować.
Klucz prywatny jest **WYŁĄCZNIE poza repozytorium i poza serwerem**
(menadżer haseł + sprzętowy nośnik, dwie kopie u różnych osób).

## Generowanie pary (na komputerze offline lub zaufanym)

```bash
age-keygen -o ordynariat-backup-key.txt
# Wynik zawiera linię: # public key: age1...
```

Linię z kluczem publicznym (`age1...`) wklej do `recipient.txt`
(zastępując `REPLACE_ME`). Pliku `ordynariat-backup-key.txt`
**nigdy nie kopiuj** do repo ani na serwer.

## Zmienna dla testu odtworzenia

```bash
export AGE_IDENTITY_FILE="$HOME/.age/ordynariat.txt"
```

## Rotacja (co 24 miesiące)

1. Wygeneruj nową parę jak wyżej.
2. Podmień klucz w `recipient.txt` (stary dopisz do historii w tym pliku jako komentarz).
3. Stare backupy pozostają odszyfrowywalne starym kluczem — **nie kasuj** starego
   klucza prywatnego, dopóki istnieją backupy nim zaszyfrowane (retencja: 12 miesięcy + zapas).
4. Wykonaj pełny backup i `restore-test.sh` nowym kluczem.

## Test negatywny (obowiązkowy przed wdrożeniem zmiany klucza)

```bash
# Odczyt .age bez klucza MUSI zakończyć się błędem i nie ujawnić danych:
age --decrypt /var/backups/ordynariat/backup-*.tar.gz.age | head -c 100
# oczekiwane: age: error: no identity matched any of the recipients
```
