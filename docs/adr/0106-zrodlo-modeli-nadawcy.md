# ADR-0106: Źródło modeli nadawcy — nasze lustro (serwer/R2) z zapasem Hugging Face

- **Status:** Proponowany
- **Data:** 2026-12-18
- **Zweryfikowano z kodem:** 2026-12-18
- **Decydenci:** agent (issue #595), do akceptacji właściciela w PR
- **Dotyczy:** [#595](https://github.com/pasjonatprogramowania/ordynariat-app/issues/595), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0082](0082-lustro-modeli-i-wybor-zrodla.md), [ADR-0098](0098-lustro-modeli-r2-i-fallback-workers-ai.md), [ADR-0073](0073-pobieranie-modeli-offline-w-tle.md), `apps/broadcaster/src/models.rs`, `infra/models/manifest.txt`, `infra/scripts/sync-models-r2.mjs`

## Kontekst

ADR-0105 (pkt 4 „poza tym ADR”) zakłada, że aplikacja nadawcy (`apps/broadcaster`) w trybie
lokalnym pobiera pliki modeli bezpośrednio z Hugging Face. W dniu mszy to pojedynczy punkt
zawodności: limit prędkości HF dla niezalogowanych klientów, awaria HF albo zmiana pliku pod
`main` (nadawca i lustro pobrałyby różne bajty). Nadawca pobiera cztery pliki Q8_0 o łącznym
rozmiarze **3,45 GB** (686 MB + 1909 MB + 538 MB + 319 MB), więc pobranie trwa minuty, a
bez wznowienia każde zerwanie łącza zaczyna je od zera.

W repo już jest infrastruktura lustra: kontener `models` dociąga pliki z `infra/models/manifest.txt`
(ADR-0082) pod `/models/<repo>/<plik>` (dla rewizji innej niż `main`:
`/models/<repo>@<rewizja>/<plik>`), a `infra/scripts/sync-models-r2.mjs` wgrywa je do Cloudflare R2
(ADR-0098, custom domain). ADR-0105 pkt 4 wymienia lustro `/models` i R2 jako „poza tym ADR, osobne
zadanie, wymaga decyzji właściciela”. To zadanie **zachowuje** lustro i używa go jako pierwszego
źródła modeli nadawcy.

Ograniczenia:

- rdzeń nadawcy (Rust, edition 2024) miał dotąd **zero zależności**; std nie ma TLS ani SHA-256;
- `apps/broadcaster/deny.toml` pozwala tylko na licencje permisywne (MIT, Apache-2.0, BSD, ISC,
  Unicode-3.0, Zlib) i wyłącznie crates.io;
- testy nie mogą łączyć się z siecią (lokalny serwer HTTP w teście);
- pliki > 512 MB nie mieszczą się w cache CDN Free (ADR-0098) — R2 serwuje je bezpośrednio.

## Decyzja

Przyjmujemy **nasze lustro (serwer `/models` i/lub R2) jako pierwsze źródło modeli nadawcy, z
Hugging Face jako zapasem**, z pobieraniem do `<plik>.part`, wznawianiem przez `Range`,
anulowaniem sterowanym flagą atomową i weryfikacją SHA-256 przed zmianą nazwy.

1. **Manifest modeli nadawcy:** stała `MODELS` w `apps/broadcaster/src/models.rs` (4 wpisy):
   rola (asr / mt / tts / tts-codec), repozytorium HF, **rewizja przypięta do commita** (nie
   `main`), nazwa pliku, rozmiar w bajtach, SHA-256 z HF LFS (`lfs.oid`).
   - `cstr/nemotron-3.5-asr-streaming-0.6b-GGUF`, rewizja `7b663a85f616d612dc52e07fe804c1557fd7bcf5`,
     `nemotron-3.5-asr-streaming-0.6b-q8_0.gguf`, 686 164 384 B
   - `tencent/Hy-MT2-1.8B-GGUF`, rewizja `6c541cd9ceb0f6ae60efb2c29fb597a498203db1`,
     `Hy-MT2-1.8B-Q8_0.gguf`, 1 908 528 192 B
   - `BricksDisplay/Chatterbox-Multilingual-TTS-GGUF`, rewizja `fe6b7d973a511d869b2a11ccd1d06d3d2483f0b3`,
     `chatterbox-mtl-q8_0.gguf`, 537 750 272 B, i `codec-q8_0.gguf`, 318 985 600 B
   Te same cztery pliki z rewizjami są dopisane na końcu `infra/models/manifest.txt` (sekcja
   „Nadawca transmisji (ADR-0106), Q8_0”), więc lustro i R2 mają klucze
   `<repo>@<rewizja>/<plik>`.
2. **Wybór źródła:** najpierw lustro z `BROADCASTER_MODEL_MIRROR_URL` (np. `https://models.example.org`
   dla R2 albo `https://serwer.example.org/models`); pusta zmienna = brak lustra, pobieramy od razu
   z HF. Każdy błąd lustra (połączenie, timeout, odpowiedź HTTP inna niż oczekiwana, niezgodny
   rozmiar/zakres nagłówków, niezgodny SHA-256 pobranych bajtów) przełącza na to samo pobranie
   z `https://huggingface.co/<repo>/resolve/<rewizja>/<plik>` (`BROADCASTER_MODEL_HF_URL` nadpisuje
   bazę w testach). Nie robimy pomiaru prędkości jak w ADR-0082 pkt 4 — nadawca pobiera cztery
   duże pliki raz na komputer, więc pierwszeństwo lustra jest regułą, a nie wyścigiem; odejście od
   pkt 4 ADR-0082 zapisujemy świadomie dla aplikacji nadawcy.
3. **Zachowanie `/models`:** lustro `/models` na serwerze (ADR-0082) **zostaje** i jest jednym z
   dopuszczalnych adresów `BROADCASTER_MODEL_MIRROR_URL`; to zmiana względem ADR-0105 pkt 4
   („poza tym ADR”), gdzie mogło zniknąć. R2 (ADR-0098) zostaje jako drugi adres lustra, ale pliki
   nadawcy wgrywa się do niego inaczej niż dotychczasowe (pkt 7).
4. **Pobieranie** (`download_model` w `models.rs`):
   - katalog docelowy wybiera wywołujący; plik roboczy to `<plik>.part`;
   - jeśli plik docelowy już istnieje, pobieranie jest pomijane (nazwa docelowa powstaje tylko po
     weryfikacji, więc istniejący plik jest z definicji kompletny);
   - wznowienie: `Range: bytes=<rozmiar .part>-`; odpowiedź `206` dopisuje resztę tylko po zgodzie
     `Content-Range` (start = offset, total = rozmiar z manifestu), inaczej jest odrzucana;
     `200` (serwer ignoruje Range) odtwarza plik od zera, ale przy istniejącym `.part` musi mieć
     `Content-Length` równy rozmiarowi z manifestu — `200` bez `Content-Length` jest odrzucane,
     żeby nie obciąć postępu przed weryfikacją; `.part` większy niż rozmiar z manifestu jest kasowany;
     `416` przy istniejącym `.part` oznacza „kompletny” i przechodzi do weryfikacji; kompletny
     `.part` (offset = rozmiar) nie wysyła żadnego żądania HTTP;
   - zatrzymaj / wznów = flaga `AtomicBool` sprawdzana przed żądaniem, między porcjami 64 KB
     i w pętli liczenia SHA-256; anulowanie zostawia `.part` do wznowienia i zwraca błąd `Cancelled`;
     plik częściowy nigdy nie jest zwracany jako gotowy;
   - po każdym źródle liczony jest SHA-256 pliku `.part` (może więc być policzony dwa razy, gdy
     lustro zawiedzie); niezgodność → usunięcie `.part` i próba kolejnego źródła, a gdy żadne nie
     zgodzi się z manifestem → błąd `Checksum` (bez zmiany nazwy);
   - zgoda → atomowa zmiana nazwy `.part` → plik docelowy;
   - postęp: wywołanie zwrotne dostaje `Progress { klucz, źródło, pobrane, rozmiar }` (ETA liczy UI).
5. **Klient HTTPS: `ureq` 3.6 (`default-features = false, features = ["native-tls-no-default"]`)
   i `sha2` 0.10.** Uzasadnienie:
   - std nie ma TLS, a własna implementacja TLS to ryzyko bezpieczeństwa i tysiące linii kodu;
   - `ureq` z domyślnym `rustls` ciągnie `aws-lc-sys` (build C/asm) i `webpki-roots` z licencją
     `CDLA-Permissive-2.0`, której nie ma na liście `deny.toml`; `platform-verifier` dokłada
     `rustls-platform-verifier` + `webpki-root-certs` (to samo CDLA) i `jni`;
   - wariant `native-tls-no-default` używa systemowego TLS (SChannel na Windows, Security.framework
     na macOS, OpenSSL na Linux przez `openssl-sys`), ma licencje MIT/Apache-2.0 i przechodzi
     `cargo deny` **bez zmiany listy dozwolonych licencji**; cały graf to ok. 34 crates;
   - `sha2` (MIT/Apache-2.0) zamiast własnej implementacji SHA-256 — mniej kodu, standardowa,
     testowana kryptografia; katalogi `deny.toml` bez zmian.
   - Koszt Linux: build ze źródeł wymaga nagłówków OpenSSL (`libssl-dev`); na `ubuntu-latest` w
     GitHub Actions są dostępne, użytkownicy dostaną gotowe binaria.
6. **Timeouty na każde żądanie:** połączenie 5 s, odpowiedź 5 s, przerwa między porcjami 5 s;
   brak globalnego limitu czasu (plik 1,9 GB), więc wolne łącze nie przerywa pobrania, ale
   zawieszone źródło przełącza na zapas. Żadnego pobierania kodu w runtime — tylko pliki modeli.
7. **Koszt R2:** 4 pliki to 3,45 GB; z dotychczasowym lustrem 4,13 GB daje ok. 7,58 GB, czyli
   mieści się w darmowych 10 GB-month. Egress w R2 jest darmowy. Limit cache CDN Free 512 MB na
   plik oznacza, że **3 z 4 plików** (686, 1909, 538 MB) nie są cache’owane na brzegu, 319 MB
   `codec` mieści się w cache. Operacje Class B: jedno `GET` na plik (+ jedno na wznowienie).
   **Wgrywanie:** `infra/scripts/sync-models-r2.mjs` używa `wrangler r2 object put`, a Wrangler
   przyjmuje pliki do **315 MB** (dokumentacja Cloudflare R2 „Upload objects”); wszystkie 4 pliki
   nadawcy są większe (319, 538, 686 i 1909 MB). Pliki > 300 MiB wgrywamy więc multipartem przez
   S3 API R2 (`rclone copyto <plik> r2:<bucket>/<klucz>` albo `aws s3 cp` z endpointem R2);
   skrypt wranglerowy zostaje dla mniejszych plików lustra. Do czasu wgrania do R2 źródłem modeli
   nadawcy jest `/models` naszego serwera (pkt 3).

## Konsekwencje

### Pozytywne
- Nadawca pobiera modele z naszego lustra (R2 ma darmowy egress), a HF jest tylko zapasem —
  brak zależności od limitów HF w dniu mszy.
- Rewizje przypięte do commitów i SHA-256 z LFS dają powtarzalne pobranie: zmiana pliku pod
  `main` w HF nie psuje nadawcy.
- Przerwane pobieranie wznawia się od offsetu (`Range`), więc 1,9 GB nie idzie od zera.
- Plik częściowy i plik z złą sumą nigdy nie dostają nazwy docelowej — silnik nie wczyta połowy.

### Negatywne / koszty
- Pierwszy raz w `apps/broadcaster` wchodzą zależności (`ureq`, `sha2` i ich graf) — build
  zdalny zamiast zerowego; na Linux wymagane nagłówki OpenSSL przy budowie ze źródeł.
- R2: 3 z 4 plików nie korzystają z cache CDN (limit 512 MB), więc każde pobranie nadawcy to
  ruch z R2 bezpośrednio (egress nadal darmowy, ale wolniejszy dla odległych klientów).
- Różnica względem ADR-0082 pkt 4: bez pomiaru prędkości źródła — lustro wygrywa zawsze, gdy
  odpowiada poprawnie; jeśli lustro jest wolniejsze od HF, nadawca i tak z niego pobiera.
- SHA-256 całego pliku (do 1,9 GB) liczone po każdym źródle, więc przy nieudanym lustrze dwa razy
  — kilka sekund na słabszym CPU.
- Kontener `models` dociąga przy starcie dodatkowe ~3,45 GB (4 pliki nadawcy) z Hugging Face, gdy
  `MODELS_SYNC_ENABLED` nie jest wyłączone (domyślnie włączone) — koszt dysku i czasu startu serwera.

### Neutralne
- Format `infra/models/manifest.txt` i `sync.sh` bez zmian; nowe wpisy to zwykłe wiersze
  `<repo> <plik> <rewizja>`. `sync-models-r2.mjs` (Wrangler) obsługuje pliki do 315 MB, większe
  wgrywa się multipartem (pkt 7).
- `/models` zostaje na serwerze (ADR-0082); R2 (ADR-0098) nadal serwuje lustro.
- Testy używają lokalnego serwera HTTP (bez TLS) na `127.0.0.1:0`; TLS sprawdza się dopiero w
  realnym pobraniu.

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| Tylko Hugging Face (stan ADR-0105 pkt 4) | Awaria lub limit HF w dniu mszy odcina nadawcę; lustro i R2 już istnieją. |
| Własny klient HTTPS na `TcpStream` | Std nie ma TLS; samodzielna implementacja TLS to ryzyko bezpieczeństwa i tysiące linii kodu. |
| `ureq` z domyślnym `rustls` | Ciągnie `aws-lc-sys` i `webpki-roots` (CDLA-Permissive-2.0 poza `deny.toml`); `platform-verifier` dokłada `jni` i to samo CDLA. |
| `reqwest` | Dużo większy graf zależności i czas kompilacji niż `ureq`; potrzebujemy jednego `GET` z `Range`. |
| Własna implementacja SHA-256 | Zbędny kod kryptograficzny, gdy `sha2` jest mały i na liście licencji. |
| Pomiar prędkości jak w ADR-0082 pkt 4 | Dodatkowy kod i dwa żądania przed każdym plikiem; reguła „lustro → HF” wystarcza dla czterech dużych plików pobieranych raz. |
| Tylko R2 (usunąć `/models` z serwera) | Wdrożenia bez R2 i sieć lokalna mogą wskazać `/models`; zostawiamy oba adresy. |

## Powiązane

- Issues: #595, #583
- Dokumentacja: `apps/broadcaster/README.md`, `infra/models/README.md`
- Infrastruktura lustra: `infra/models/manifest.txt`, `infra/models/sync.sh`, `infra/scripts/sync-models-r2.mjs`
