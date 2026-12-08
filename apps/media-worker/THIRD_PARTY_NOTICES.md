# Noty licencyjne — media-worker

Obraz `ordynariat-media-worker` zawiera **ffmpeg** zainstalowany z pakietu
Alpine (`apk add --no-cache ffmpeg`). Pakiet jest zbudowany z opcjami
`--enable-gpl --enable-version3` (m.in. `libx264`, `libx265`) i jest
rozpowszechniany na licencji **GPL-3.0-or-later**. ffmpeg jest uruchamiany jako
osobny proces (`execFile`), nie jest linkowany z kodem aplikacji.

Wersję pakietu w obrazie podaje:

```sh
apk info -v ffmpeg
```

Kod źródłowy odpowiadający tej wersji jest dostępny w Alpine:

- pakiet: <https://pkgs.alpinelinux.org/packages?name=ffmpeg>
- aports: <https://gitlab.alpinelinux.org/alpine/aports/-/tree/master/community/ffmpeg>
- licencja: <https://www.gnu.org/licenses/gpl-3.0.html>

Operator obrazu udostępnia kod źródłowy ffmpeg w wersji zainstalowanej
w obrazie na żądanie. Wybór wariantu (a) i konsekwencje opisuje ADR-0069.
