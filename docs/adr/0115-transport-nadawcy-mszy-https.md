# ADR-0115: Transport nadawcy mszy: HTTPS do dedykowanego hosta ingest z TLS na Caddy

- **Status:** Proponowany
- **Data:** 2026-12-21
- **Zweryfikowano z kodem:** 2026-12-21
- **Decydenci:** agent (issue #662), do akceptacji właściciela w PR
- **Dotyczy:** [#662](https://github.com/pasjonatprogramowania/ordynariat-app/issues/662), [ADR-0105](0105-transmisja-tlumaczenia-mszy.md), [ADR-0109](0109-aplikacja-nadawcy-tauri-i-tryby-dystrybucji.md), `apps/broadcaster/src/sink.rs`, `apps/broadcaster/src/server_sink.rs`, `infra/caddy/Caddyfile`, `infra/icecast/icecast.xml`, `infra/docker/docker-compose.yml`, `docs/architecture/operacje.md`, `apps/broadcaster-desktop/`

## Kontekst

Nadawca mszy (`IcecastClient::connect` w `apps/broadcaster/src/sink.rs`) otwiera dziś **surowe
`TcpStream::connect`** do `host:port` i wysyła nieskończony `PUT /live/msza.mp3` z nagłówkiem
`Expect: 100-continue`, bez `Content-Length` i bez TLS. Token nadawcy (HMAC z
`POST /api/ordynariat/live-mass/broadcaster-token`) jedzie w `Authorization: Basic` jawnym tekstem,
a Icecast weryfikuje go przez `stream_auth` do PocketBase (`apps/api/hooks/liveMass.pb.js`,
`infra/icecast/icecast.xml`).

Domena aplikacji jest za proxy Cloudflare. Dla strumienia źródła oznacza to trzy problemy:

1. **Limit treści żądania 100 MB** w Cloudflare (plan Free/Pro) — przy 64 kb/s to ok. 3,5 h; dłuższa
   msza zostaje ucięta.
2. **Buforowanie żądań** przez Cloudflare opóźnia dźwięk i zrywa strumień, którego treść nigdy się
   nie kończy.
3. **`Expect: 100-continue`** w połączeniu z proxy dokłada rundę negocjacji i bywa ignorowane albo
   opóźnione; nadawca czeka na odpowiedź, zanim wyśle dźwięk.

Dodatkowo jawny token w sieci publicznej jest niedopuszczalny (AGENTS.md § 5).

Ograniczenia:

- Icecast 2.4.4 to jedyna usługa strumienia; nie chcemy nowej usługi, jeśli da się bez niej.
- W repozytorium wolno użyć tylko crate'ów już obecnych w `Cargo.lock` (zasada zadania i
  `deny.toml`); `rustls` **nie** jest w `Cargo.lock`, `native-tls 0.2.18` jest (przez `ureq 3.6`).
- `Caddyfile` ma już wzorzec jednej witryny sterowanej zmienną (`{$APP_ADDRESS:http://localhost}`).

## Decyzja

Przyjmujemy **dedykowany host ingest z TLS terminowanym w Caddy, poza proxy Cloudflare**, oraz
**strumieniowy `PUT` z ramowaniem `Content-Length` po TLS** w kliencie Rust.

### 1. Host ingest

- Nowa zmienna środowiska **`INGEST_ADDRESS`** (np. `ingest.ordynariat.pl`), w Caddyfile jako
  `{$INGEST_ADDRESS:ingest.localhost}` (domyślna wartość tylko dla dev/testów; `ingest.localhost`
  dostaje certyfikat wewnętrznego CA Caddy).
- Rekord DNS `ingest.<domena>` ustawiamy **bez proxy Cloudflare** („szara chmurka”, DNS only),
  żeby strumień źródła szedł prosto do Caddy na serwerze. Słuchacze dalej używają głównej domeny
  przez Cloudflare (`/live/msza.mp3`) — bez zmian.
- W `infra/docker/docker-compose.yml` do usługi `caddy` dochodzi
  `INGEST_ADDRESS: '${INGEST_ADDRESS:-ingest.localhost}'`.

### 2. Caddy

Nowa witryna w `infra/caddy/Caddyfile` (bez `encode`, bez stron statusu, bez logu dostępu):

```caddyfile
{$INGEST_ADDRESS:ingest.localhost} {
	@source {
		method PUT
		path /live/msza.mp3
	}
	handle @source {
		uri strip_prefix /live
		reverse_proxy icecast:8000 {
			flush_interval -1
		}
	}
	respond 404
}
```

- Caddy pobiera i odnawia certyfikat ACME sam (port 80/443 są publiczne na serwerze).
- `flush_interval -1` wyłącza buforowanie odpowiedzi; żądanie jest strumieniowane domyślnie
  (bez `request_buffers`).
- Opcja globalna `servers { enable_full_duplex }`: bez niej Caddy (serwer HTTP/1.1 w Go) nie
  wysyła nagłówków odpowiedzi, dopóki czyta ciało żądania. Przy niekończącym się `PUT` nadawca
  nigdy nie dostawał `200` ani `401` i kończył limitem czasu. Potwierdzone na żywo (Caddy 2.11.9 i
  Icecast z compose): bez opcji limit czasu, z opcją `401` dla złego tokenu i połączenie w ok.
  150 ms dla dobrego. Opcja działa na wszystkie witryny HTTP/1.1; dokumentacja Caddy oznacza ją
  jako eksperymentalną, więc przy podnoszeniu wersji Caddy trzeba powtórzyć test ingest.
- Brak dyrektywy `log` = brak dziennika dostępu z nagłówkiem `Authorization`.
- Icecast pozostaje w sieci Dockera (`icecast:8000`), bez nowych portów na hoście.

### 3. Klient w `apps/broadcaster`

- **Schemat adresu** (`IcecastAddress::parse`): `https://` = TLS + domyślny port 443; `http://` i
  adres bez schematu (`host:port`) tylko dla `127.0.0.1`, `localhost`, `::1` (testy i dev) —
  inny host z `http://` kończy się `SinkError::Io` z czytelnym komunikatem o wymaganym `https://`.
- **TLS:** `native-tls` (już w `Cargo.lock` jako zależność `ureq`), z systemowym magazynem zaufania;
  testy wstrzykują własny certyfikat root przez
  `IcecastClient::connect_with_root_certificate(..., Some(pem))`. Nie dodajemy `rustls` ani `rcgen`.
- **Ramowanie strumienia:** nagłówek `Content-Length: 9223372036854775807` (`i64::MAX`,
  `STREAM_CONTENT_LENGTH`) zamiast `Transfer-Encoding: chunked`. Uzasadnienie: Icecast 2.4.4 nie
  dekoduje chunked dla źródła (czyta surowe bajty przez `client_read_bytes`), a Caddy nie potrafi
  wysłać do upstreamu żądania HTTP/1.0, więc chunked dotarłby do Icecasta jako tekstowe prefiksy
  w strumieniu MP3. `Content-Length` jest przez Icecast ignorowany (potwierdzone w źródłach
  `httpp.c`, `connection.c`, `source.c` wersji 2.4.4), a Go/Caddy strumieniuje treść bez buforowania.
  Połączenie kończy się zamknięciem (stop nadawania albo zerwanie), nie końcem treści.
- **Bez `Expect: 100-continue`** i bez `Transfer-Encoding`.
- **Nagłówki żądania źródła:** `PUT {path} HTTP/1.1`, `Host`, `Authorization: Basic
  base64("source:" + token)`, `Content-Type`, `Content-Length`, `Ice-Public: 0`,
  `Ice-Name: Msza na zywo`, `Ice-Genre: voice|machine` (ADR-0107).
- **Token** pochodzi z `SecretString` (magazyn sekretów systemu); nigdy do `Debug`/`Display`,
  logów, `settings.json` ani URL.
- **Błędy i ponawianie** (`ServerSink`): `401` zawsze, a `403` przy pierwszym połączeniu →
  `SinkError::Rejected` bez ponawiania, z czytelnym komunikatem (`SinkError::user_message()`: nieprawidłowy lub wygasły token nadawcy /
  zajęty punkt transmisji). Po zerwaniu trwającej
  transmisji `403` (Icecast trzyma stare źródło ok. 10 s) i `5xx` są ponawiane. Inne błędy sieci → ponowne połączenie z wykładniczym backoffem
  **1 s, 2 s, 4 s, 8 s, 16 s, 30 s, 30 s…** (`backoff_delay`), maksymalnie `max_reconnects` prób;
  usypiacz jest wstrzykiwany (`Sleeper`, w testach bez prawdziwego czekania).
- Publiczny interfejs zostaje: `Sink`, `IcecastTarget`, `IcecastClient::connect/write_chunk`,
  `ServerSink::new`; dochodzi tylko `IcecastAddress`, `connect_with_root_certificate`,
  `SinkError::user_message`, `Sleeper`/`ThreadSleeper` i `ServerSink::with_sleeper`.

### 4. Aplikacja desktop

- `Settings.server_url: Option<String>` z `#[serde(default)]` (stare pliki ustawień działają),
  zapis w `settings.json`; token nadal wyłącznie w pęku kluczy.
- Pole **„Adres serwera nadawczego”** (`input type="url"`, `autocomplete="off"`, 16 px, cel dotyku
  44 px) w sekcji „Dystrybucja”, obok „Adres aplikacji pielgrzyma”.
- Walidacja przy zapisie i starcie trybu Serwer (`validate_server_url`): `https://`, wyjątek
  `http://localhost`/`127.0.0.1` do testów; zły adres daje komunikat w GUI.
- Ten ADR nie podłącza toru audio do `BroadcastController::start()` — to issue #661.

## Konsekwencje

### Pozytywne

- Strumień nie przechodzi przez Cloudflare, więc nie ma limitu 100 MB, buforowania ani negocjacji
  `100-continue`.
- Token i dźwięk jadą przez TLS; certyfikat jest automatyczny i odnawiany przez Caddy.
- Zero nowych usług i obrazów Docker: ta sama Caddy, ten sam Icecast, tylko nowa witryna.
- Brak nowych zależności Rust: `native-tls` już jest w drzewie przez `ureq`.
- Ponowne łączenie z backoffem zamiast natychmiastowej pętli nie zalewa serwera przy awarii.

### Negatywne / koszty

- Rekord `ingest.<domena>` bez proxy ujawnia adres IP originu dla tego hosta (Cloudflare nie
  ukrywa go już dla ingestu). To świadomy koszt; reszta ruchu dalej jest za Cloudflare.
- Caddy staje się pojedynczym punktem awarii źródła (już jest dla ruchu HTTP).
- `Content-Length: i64::MAX` to obejście braku chunked; przy zerwaniu Caddy/Go może zapisać
  w logach „body length mismatch” albo „unexpected EOF” (bez danych użytkownika). Upgrade do
  czystego chunked wymaga wsparcia w Icecaście (nowa wersja) albo mostka (alternatywa b).
- Backoff do 30 s oznacza kilkunastosekundową przerwę w dźwięku przy dłuższej awarii sieci.
- `native-tls` na Linuksie wymaga OpenSSL (już budowany dla `ureq`), a na Windows Schannel.

### Neutralne

- Ścieżka źródła (`/live/msza.mp3`, po stripie `/msza.mp3`) i uwierzytelnianie przez `stream_auth`
  do PocketBase pozostają bez zmian; zmienia się tylko transport.
- `INGEST_ADDRESS` nieustawiony w produkcji daje `ingest.localhost` z certyfikatem wewnętrznym
  Caddy (działa tylko lokalnie) — operator musi ustawić prawdziwą domenę, podobnie jak
  `APP_ADDRESS`.
- Testy TLS używają certyfikatu self-signed z `tests/fixtures/tls/` (ważnego 100 lat), zamiast
  generowania w teście (`rcgen` nie jest w `Cargo.lock`).

## Rozważone alternatywy

| Alternatywa | Dlaczego odrzucona |
| --- | --- |
| (b) WebSocket `wss://` przez Cloudflare do mostka po stronie serwera | Brak limitu treści, ale nowa usługa do napisania i utrzymania (mostek WS → Icecast), ping co < 100 s i kolejny kontener; więcej ruchomych części niż jedna witryna Caddy. Zostaje jako ścieżka na przyszłość, gdyby TLS na Caddy okazał się niewygodny. |
| (c) Chunked HTTPS `PUT` przez proxy Cloudflare z rotacją połączenia przed 100 MB | Cloudflare buforuje żądanie i ogranicza treść; rotacja co ~100 MB gubi fragmenty dźwięku i wymaga skomplikowanego stanu. |
| (d) Chunked bezpośrednio do Icecasta za Caddy | Icecast 2.4.4 nie dekoduje chunked dla źródła (surowy `read` w `client_read_bytes`), więc prefiksy `hex\r\n` trafiłyby do strumienia MP3. |
| (e) HTTP/1.0 do upstreamu (dechunk po stronie Caddy) | Caddy obsługuje dla upstreamu tylko HTTP/1.1, 2, h2c i 3 (dokumentacja `reverse_proxy`); HTTP/1.0 nie jest opcją. |
| (f) Natywny TLS Icecasta z certyfikatem współdzielonym z Caddy | Icecast wczytuje certyfikat przy starcie, a Caddy trzyma go w wewnętrznym magazynie z nazwami ACME; odnowienie wymagałoby restartu Icecasta w trakcie mszy i kruchego montowania wolumenu. |
| (g) `rustls` + `webpki-roots` zamiast `native-tls` | `rustls` nie jest w `Cargo.lock`; zasada zadania i minimalizm zabraniają dokładania crate'ów, gdy `native-tls` już jest w drzewie i daje weryfikację certyfikatu i nazwy hosta. |
| (h) Zostawić surowy `TcpStream` i `Expect: 100-continue` | Jawny token w sieci publicznej i zerwanie po 100 MB przez Cloudflare. |

## Powiązane

- Issues: [#662](https://github.com/pasjonatprogramowania/ordynariat-app/issues/662), [#661](https://github.com/pasjonatprogramowania/ordynariat-app/issues/661) (podłączenie toru audio), [#583](https://github.com/pasjonatprogramowania/ordynariat-app/issues/583)
- Dokumentacja: `docs/architecture/operacje.md` § 2.11, `apps/broadcaster/README.md`, `apps/broadcaster-desktop/README.md`
- Kod: `apps/broadcaster/src/sink.rs`, `apps/broadcaster/src/server_sink.rs`, `infra/caddy/Caddyfile`
