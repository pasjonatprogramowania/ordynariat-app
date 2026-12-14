# ADR-0069: Nagrania — format AAC m4a, konwersja w `media-worker` i cache offline

- **Status:** Zatwierdzony
- **Data:** 2026-12-05
- **Decydenci:** zespół; zatwierdza właściciel produktu
- **Dotyczy:** issue [#357](https://github.com/pasjonatprogramowania/ordynariat-app/issues/357); `apps/api/migrations/` (kolekcje `recording_categories`, `recordings`, `recording_sources`, `media_worker`), `apps/api/hooks/recordingsScope.pb.js`, `apps/media-worker/` (proces konwersji), `infra/docker/` (usługa `media-worker`), `apps/web/src/pwa/` (cache `recordings-audio`), `apps/web/package.json` (`workbox-range-requests`)
- **Realizuje:** [ADR-0005](0005-pwa-offline-first.md) (PWA offline-first), [ADR-0038](0038-zalaczniki-file-upload.md) (pliki PocketBase), [ADR-0039](0039-macierz-wsparcia-przegladarek.md) (macierz Safari/iOS ≥ 17.2)

## Kontekst

Pielgrzymi słuchają nagrań w terenie, często bez zasięgu: stacje Drogi Krzyżowej, audioprzewodnik po mieście. Aplikacja nie ma dziś obsługi audio. Organizator wgrywa pliki w dowolnym formacie (WAV, FLAC, OGG, M4A, MP3), a system musi je udostępnić w formacie odtwarzanym we wszystkich przeglądarkach z macierzy ADR-0039 i w WebView Cordovy.

Ograniczenia, z których wynika decyzja:

- **Opus w WebM** działa w Safari dopiero od 17.4, a WebKit ma otwarte błędy odtwarzania (bug 245428). Nasza macierz zaczyna się od 17.2.
- **Ogg Opus** w Safari nie działa.
- **Kontener `api`** ma `mem_limit` 512 MB (`PB_MEM_LIMIT`) i `GOMEMLIMIT`. ffmpeg uruchomiony w nim konkuruje z bazą o pamięć.
- **Oryginały są duże.** MP3 stereo ~127 kb/s to ~1 MB na minutę. Pielgrzym pobiera nagranie na telefon, więc rozmiar pliku ma znaczenie.
- **Cache API** trzyma pełną odpowiedź 200. `<audio>` wysyła żądania `Range`, więc bez wycięcia zakresu odtwarzanie z cache się nie uda.
- **Reguła widoku nie chroni pojedynczego pola pliku.** Chroniony plik (`protected`) jest dostępny każdemu, kto może odczytać jego rekord, więc oryginał nie może wisieć na rekordzie czytelnym dla pielgrzyma.

Źródła ustaleń: research z issue #357 (2026-12-04), WebKit bug 183852 i 245428.

## Decyzja

1. **Format docelowy:** AAC-LC w kontenerze M4A, mono, 64 kb/s, 44,1 kHz, `-movflags +faststart`. Jedyny format odtwarzany przez aplikację. Oryginał zostaje w kolekcji `recording_sources` (pkt 4) i jest widoczny tylko dla administracji pielgrzymki i konta workera.
2. **Konwersja w osobnym procesie `media-worker`** (Node Alpine + ffmpeg z apk, `mem_limit` 512 MB, bez zależności npm), wzorem usługi `push-worker` w `infra/docker/docker-compose.yml`. Worker odpytuje `recordings` o `status = pending`, przechodzi `pending → processing → ready | failed` i zapisuje `audio`, `duration_s`, `size_bytes`, a przy błędzie `error`. Upload organizatora nie czeka na konwersję. Przy starcie cofa nagrania zawieszone w `processing` do `pending`.
3. **Storage: PocketBase FileField** (wzorzec ADR-0038), bez osobnego serwisu plików. Oryginał ma pole plikowe `file` chronione tokenem (`protected`) w osobnej kolekcji (pkt 4).
4. **Model danych:**
   - `recording_categories`: `pilgrimage` (relacja; puste = wspólne), `name`, `description`, `sort_order`;
   - `recordings`: `category` (relacja, wymagana), `title`, `description`, `sort_order`, `audio` (plik m4a, do 100 MB), `duration_s`, `size_bytes`, `status` (`pending` | `processing` | `ready` | `failed`), `error`;
   - `recording_sources`: `recording` (relacja, usunięcie nagrania kasuje oryginał), `file` (chroniony, do 200 MB, WAV/FLAC/OGG/M4A/MP3 i pokrewne MIME audio);
   - `media_worker`: kolekcja auth konta technicznego (pkt 10).

   Relacja `recordings.category` nie kaskaduje (`cascadeDelete: false`): kategorii z nagraniami nie da się usunąć. Panel blokuje przycisk, zamiast po cichu kasować nagrania. Oryginał kasuje się kaskadowo razem z nagraniem.

   Nazwy kolekcji są wolne: w `apps/api/migrations/` nie było kolekcji `recordings` ani `recording_categories`. Pielgrzym widzi tylko rekordy `status = ready` swojej pielgrzymki lub wspólne. Reguły mają testy pozytywne i negatywne (`tests/integration/recordings-rules.test.mjs`, wzorzec ADR-0028).
5. **Odtwarzanie online:** natywny `HTMLAudioElement` z `crossorigin="anonymous"`. Źródłem jest URL pliku PocketBase (`/api/files/...`, odpowiedź 206). Bez biblioteki playera i bez `ObjectURL`.
6. **Offline:** osobny cache `recordings-audio` w Service Workerze (`injectManifest`, zob. ADR-0012 § 8). Strategia `CacheFirst` z `RangeRequestsPlugin` z paczki `workbox-range-requests` 7.4.1, tej samej wersji co pozostałe paczki Workbox w `apps/web/package.json`. Cache jest poza precache i poza `ExpirationPlugin`.
7. **Pobranie offline** to jawny `fetch()` pełnego pliku i `cache.put()` w `recordings-audio`; postęp liczymy ze strumienia, a fragmenty składamy w `Blob` (do 100 MB). Plik nie trafia do cache „przy okazji” odtwarzania, bo przychodzą tylko kawałki 206. Przed pobraniem sprawdzane jest `navigator.storage.estimate()` (komunikat przy braku miejsca) i wywoływane `navigator.storage.persist()`.
8. **Zakres administracji i hook:** reguła `updateRule` ocenia rekord sprzed zmiany, więc samo przeniesienie nagrania do cudzej kategorii albo podpięcie oryginału do cudzego nagrania przeszłoby regułę. Hook `apps/api/hooks/recordingsScope.pb.js` sprawdza nowe wartości `category` i `recording` przed zapisem. Superadmin i `media_worker` są poza zakresem. Test negatywny: admin A przenosi nagranie do kategorii B i dostaje odmowę.
9. **Audio publiczne po URL:** plik wynikowy nie jest chroniony tokenem. Token pliku wygasa po krótkim czasie, więc przerwałby odtwarzanie w trakcie i zmieniałby URL, a z nim klucz cache offline. Dostęp do audio to reguła listy plus nieodgadywalny identyfikator rekordu (15 znaków). Oryginał pozostaje chroniony. Świadomy kompromis do zatwierdzenia.
10. **Konto workera:** `media_worker` to kolekcja auth wzorem `push_worker` (S-09). Konto zakłada lub rotuje `apps/api/seed/worker.mjs` z `PB_MEDIA_WORKER_EMAIL` i `PB_MEDIA_WORKER_PASSWORD`. Worker czyta i zapisuje wyłącznie kolekcje nagrań oraz pobiera oryginały. Nie ma dostępu do kolejki push ani do reszty danych.

## Konsekwencje

### Pozytywne

- Jeden format odtwarzany w całej macierzy i w Cordovie. Według researchu 8-minutowe nagranie to ~3,8 MB zamiast ~7,6 MB dla oryginalnego MP3 stereo. Wynik trzeba zmierzyć na pliku testowym, nie przyjmować z researchu.
- Konwersja nie obciąża `api`. Awaria ffmpeg nie kładzie bazy.
- Brak nowej biblioteki odtwarzacza ani nowej zależności npm w workerze.

### Negatywne / koszty

- **Nowa usługa w compose** i nowy obraz `ordynariat-media-worker`. Wpisany do `infra/docker/images.md`, release i skryptów deployu. Digest bazy jak w `push-worker`.
- **Licencja ffmpeg (ustalone 2026-12-05):** pakiet Alpine `ffmpeg` w obrazie `ordynariat-media-worker` to build **GPLv3**: `ffmpeg -buildconf` pokazuje `--enable-gpl --enable-version3` oraz `libx264`, `libx265`. Zakładany w researchu build LGPL nie jest tym, co dostaje obraz. Worker uruchamia ffmpeg jako osobny proces (`execFile`), bez linkowania z kodem aplikacji, ale **publikacja obrazu rozprowadza binaria GPL** (wymagane informacje o licencji i dostęp do źródeł). Wybrano wariant (a) 2026-12-07: obraz zawiera `THIRD_PARTY_NOTICES.md` z informacją o GPLv3 i źródłach pakietu ffmpeg, więc publikacja obrazu nie jest zablokowana. Wariant (b) pozostaje opcją, gdyby właściciel chciał uniknąć GPL.
- **Pliki są treścią rekordu** (jak w ADR-0038). Usunięcie rekordu nie kasuje pliku `audio` od razu; sprząta to retencja plików PocketBase. Oryginał kasuje się kaskadowo.
- **64 kb/s mono** jest dobre dla mowy, nie dla muzyki. To świadomy kompromis.
- **Nowa zależność w SW:** `workbox-range-requests`. Kod SW nie wchodzi do initial JS strony.

### Neutralne

- Test na `tests/fixtures/audio/droga-krzyzowa-stacja-1.mp3` wymaga pliku spoza gita. CI używa krótkich próbek generowanych ffmpeg.
- Odtwarzanie i przewijanie offline na Safari iOS 17.2+ i w WebView Cordovy wymagają testu na urządzeniu. Nie da się tego w pełni zautomatyzować.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Opus w WebM | Safari od 17.4 i otwarte błędy WebKit 245428; poza macierzą 17.2+ |
| Ogg Opus | Safari nie odtwarza |
| MP3 bez konwersji | Oryginał ~127 kb/s stereo: dwa razy większy transfer offline; brak kontroli nad formatem przy różnych wejściach |
| Konwersja w kontenerze `api` | ffmpeg konkuruje z bazą o 512 MB; ryzyko OOM dla całej bazy |
| Konwersja w przeglądarce (ffmpeg.wasm) | Ciężki bundle łamie budżet initial JS < 250 kB (AGENTS.md § 8.4) i zależy od urządzenia |
| Oryginał jako pole `source` na `recordings` | `viewRule` nie chroni pojedynczego pola; pielgrzym czytający rekord dostałby też oryginał (chroniony token nie zmienia tego) |
| Nagrania jako `pilgrimage_documents` | Pole `file` już przyjmuje audio (migracja 1751006700), ale brak kategorii, kolejności, konwersji i stanów `pending/ready` |
| Chroniony token także dla audio | Token wygasa w trakcie długiego odtwarzania i zmienia URL, więc psuje Range i klucz cache offline |
| Cache „przy okazji” odtwarzania | Przeglądarka dostaje tylko kawałki 206; pełnego pliku nie ma w cache |
| Precache nagrań | Podbija instalację SW o wszystkie pliki; pobranie ma być wyborem użytkownika |
| Biblioteka playera (howler.js, wavesurfer) | Natywny `HTMLAudioElement` wystarcza do play/pauza, przewijania i prędkości; o jedną zależność mniej |

## Otwarte pytania do zatwierdzenia

1. Limity: oryginał do 200 MB (MIME z listy audio), audio do 100 MB. Wdrożone tak; do potwierdzenia przez właściciela.
2. Czy kategorie wspólne (`pilgrimage` puste) mają być widoczne dla wszystkich pielgrzymek. Wdrożone: tak, a zarządza nimi superadmin.
3. Osobny kontener `media-worker` w compose (wdrożone) zamiast procesu w `push-worker`. Do zatwierdzenia.
4. Audio publiczne po URL (pkt 9) zamiast tokenowanego. Do zatwierdzenia jako świadomy kompromis.
5. Issue #357 powołuje ADR-0012 jako wzorzec procesu roboczego. ADR-0012 dotyczy powiadomień push i trybu `injectManifest`; wzorzec usługi jest w `infra/docker/docker-compose.yml`. Do poprawy w issue albo w ADR przy zatwierdzeniu.

## Powiązane

- Issue [#357](https://github.com/pasjonatprogramowania/ordynariat-app/issues/357)
- [ADR-0005](0005-pwa-offline-first.md), [ADR-0012](0012-powiadomienia-push.md), [ADR-0028](0028-kontakty-i-dokumenty-pielgrzymki.md), [ADR-0038](0038-zalaczniki-file-upload.md), [ADR-0039](0039-macierz-wsparcia-przegladarek.md)
- Pliki: `infra/docker/docker-compose.yml` (wzorzec `push-worker`), `apps/api/hooks/recordingsScope.pb.js`, `apps/media-worker/`, `apps/web/src/pwa/sw.ts`, `apps/web/src/pwa/runtimeCaching.ts`, `apps/web/package.json`
