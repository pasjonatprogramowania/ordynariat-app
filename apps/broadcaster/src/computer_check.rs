//! Próba komputera przed mszą (issue #971): czy tłumaczenie lokalne nadąży za mową.
//!
//! Minuta francuskiej mowy idzie w czasie rzeczywistym przez ten sam tor co transmisja
//! ([`LiveBroadcast`]), tylko wyjście nigdzie nie wysyła dźwięku. Mowę czyta głos na procesor
//! (Supertonic zna francuski), więc próba nie potrzebuje nagrania ani pobierania.

use crate::capture::Resampler;
use crate::chunking::SAMPLE_RATE;
use crate::denoise::{DenoisedSource, Denoiser};
use crate::live::{LiveBroadcast, LiveMode, PcmSource};
use crate::local_adapters::Placement;
use crate::models::{LIGHT_TRANSLATOR, MODELS};
use crate::pipeline::{Engines, Languages, Tts};
use crate::session::BroadcastSlot;
use crate::session_log::{self, Row, State};
use crate::sink::{OUTPUT_SAMPLE_RATE, Sink, SinkError};
use serde::{Deserialize, Serialize};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::thread;
use std::time::{Duration, Instant};

/// Powód końca próby przerwanej przez użytkownika albo start transmisji.
pub const INTERRUPTED: &str = "Próba przerwana.";

/// Język mowy w próbie.
const SPEECH_LANG: &str = "fr";
/// Ile mowy co najmniej idzie przez tor.
const SPEECH_TIME: Duration = Duration::from_secs(60);
/// Przerwa między zdaniami: VAD ma na niej ciąć tak jak w kazaniu.
const PAUSE: Duration = Duration::from_millis(500);
/// Własny tekst projektu, bez praw osób trzecich. Bez `œ` i cudzysłowów, których głos nie zna.
const SENTENCES: &[&str] = &[
    "Bonjour à tous et bienvenue dans notre petite église de campagne.",
    "Ce matin, la pluie a cessé et les pèlerins sont arrivés à pied, un par un.",
    "Nous allons marcher ensemble pendant trois jours, sans nous presser.",
    "Le chemin monte doucement entre les vignes, puis il redescend vers la rivière.",
    "Prenez de l'eau, un chapeau et une veste chaude pour le soir.",
    "Quand quelqu'un est fatigué, nous l'attendons, car personne ne marche seul.",
    "À midi, nous partagerons le pain et le fromage sous les grands arbres.",
    "Celui qui écoute son voisin apprend aussi à mieux se connaître.",
    "Hier, une vieille dame nous a ouvert sa porte et nous a offert du café.",
    "Elle nous a dit que la joie grandit quand on la donne aux autres.",
    "Ce soir, nous chanterons dans la cour et nous remercierons nos hôtes.",
    "Demain, nous partirons tôt, avant la chaleur, avec beaucoup d'espérance.",
];
/// Ile razy najwyżej powtórzyć tekst, żeby wypełnić [`SPEECH_TIME`].
const MAX_REPEATS: usize = 3;

/// Najwyższe opóźnienie, przy którym komputer nadąża.
const KEEPS_UP_MS: u64 = 8_000;
/// O tyle musi urosnąć typowe opóźnienie między początkiem a końcem próby, żeby uznać je za
/// rosnące. Mniejsze różnice robi sama długość zdań.
const GROWTH_MS: u64 = 2_000;
/// Bez tylu przetłumaczonych zdań (i bez zgub) próba nic nie mówi o komputerze.
const MIN_SENTENCES: usize = 3;

/// Po końcu mowy VAD potrzebuje chwili ciszy, żeby zamknąć ostatnie zdanie.
const SETTLE: Duration = Duration::from_secs(3);
/// Najdłuższe czekanie na resztę: zdanie wypada po 20 s (ADR-0155), a potem gra jeszcze bufor.
const MAX_TAIL: Duration = Duration::from_secs(35);
/// Co ile próba sprawdza stan toru.
const POLL: Duration = Duration::from_millis(100);

/// Wynik próby.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Verdict {
    /// Nadąża.
    KeepsUp,
    /// Na granicy.
    Borderline,
    /// Nie nadąża.
    TooSlow,
}

impl Verdict {
    /// Nazwa wyniku dla nadawcy.
    pub fn title(self) -> &'static str {
        match self {
            Self::KeepsUp => "Nadąża",
            Self::Borderline => "Na granicy",
            Self::TooSlow => "Nie nadąża",
        }
    }

    /// Co nadawca ma zrobić.
    pub fn advice(self) -> &'static str {
        match self {
            Self::KeepsUp => {
                "Możesz tłumaczyć lokalnie. Na czas mszy podłącz zasilacz: na baterii i po \
                 rozgrzaniu laptop zwalnia."
            }
            Self::Borderline => {
                "Zamknij inne programy, podłącz zasilacz i powtórz próbę. Na baterii i po \
                 rozgrzaniu laptop zwalnia."
            }
            Self::TooSlow => {
                "Użyj trybu online. Tryb online kosztuje i wysyła dźwięk mszy na zewnątrz, do \
                 usług w internecie. Jeśli laptop pracował na baterii, podłącz zasilacz i \
                 powtórz próbę."
            }
        }
    }
}

/// Pomiary z jednej próby.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct Measurement {
    /// Od końca mowy do pierwszego dźwięku tłumaczenia (ADR-0155), kolejne zdania.
    pub latencies_ms: Vec<u64>,
    /// Zdania, których słuchacz by nie usłyszał.
    pub lost: u64,
    /// Czas mowy i praca każdego etapu nad nią, łącznie.
    pub speech_ms: u64,
    pub stt_ms: u64,
    pub mt_ms: u64,
    pub tts_ms: u64,
}

impl Measurement {
    /// Najwyższe opóźnienie w próbie.
    pub fn max_latency_ms(&self) -> u64 {
        self.latencies_ms.iter().copied().max().unwrap_or(0)
    }

    /// Ocena próby; `None`, gdy zdań było za mało, żeby coś powiedzieć.
    pub fn verdict(&self) -> Option<Verdict> {
        if self.lost > 0 {
            return Some(Verdict::TooSlow);
        }
        if self.latencies_ms.len() < MIN_SENTENCES {
            return None;
        }
        Some(if self.grows() {
            Verdict::TooSlow
        } else if self.max_latency_ms() > KEEPS_UP_MS {
            Verdict::Borderline
        } else {
            Verdict::KeepsUp
        })
    }

    /// Porównuje środkowe opóźnienie pierwszej i ostatniej tercji zdań: jedno długie zdanie
    /// ani rozgrzewka silników nie udają wtedy wzrostu.
    fn grows(&self) -> bool {
        let third = self.latencies_ms.len() / 3;
        let middle = |part: &[u64]| {
            let mut part = part.to_vec();
            part.sort_unstable();
            part.get(part.len() / 2).copied().unwrap_or(0)
        };
        let start = middle(&self.latencies_ms[..third]);
        let end = middle(&self.latencies_ms[self.latencies_ms.len() - third..]);
        end >= start + GROWTH_MS
    }
}

/// Modele i podział pracy, których dotyczy wynik; inny odcisk znaczy, że wynik jest nieaktualny.
pub fn fingerprint(placement: Placement) -> String {
    let translator = match placement {
        Placement { large_mt: true, .. } => "mt-large",
        Placement { light_mt: true, .. } => LIGHT_TRANSLATOR,
        _ => "mt",
    };
    let used = |key: &str| match key {
        "asr" => placement.stt_on_gpu,
        "asr-cpu" | "asr-cpu-audio" => !placement.stt_on_gpu,
        "tts" | "tts-codec" => placement.tts_on_gpu,
        "mt" | "mt-large" | LIGHT_TRANSLATOR => key == translator,
        _ if key.starts_with("cpu-voice") => !placement.tts_on_gpu,
        _ => true,
    };
    let models: Vec<String> = MODELS
        .iter()
        .filter(|model| used(model.key))
        .map(|model| format!("{}={}", model.key, &model.sha256[..12]))
        .collect();
    format!("{} mt_on_gpu={}", models.join(" "), placement.mt_on_gpu)
}

/// Mowa próby (16 kHz mono) przeczytana głosem `voice`.
pub fn prepare_speech(voice: &mut dyn Tts, cancel: &AtomicBool) -> Result<Vec<f32>, String> {
    let wanted = SPEECH_TIME.as_secs() as usize * OUTPUT_SAMPLE_RATE as usize;
    let pause = PAUSE.as_millis() as usize * OUTPUT_SAMPLE_RATE as usize / 1000;
    let mut speech = Vec::with_capacity(wanted);
    for sentence in SENTENCES.iter().cycle().take(SENTENCES.len() * MAX_REPEATS) {
        if speech.len() >= wanted {
            break;
        }
        if cancel.load(Ordering::SeqCst) {
            return Err(INTERRUPTED.to_string());
        }
        let audio = voice
            .synthesize(sentence, SPEECH_LANG)
            .map_err(|error| error.to_string())?;
        speech.extend(audio);
        speech.resize(speech.len() + pause, 0.0);
    }
    if speech.len() < wanted {
        return Err("Głos nie przygotował mowy do próby.".to_string());
    }
    let mut resampler = Resampler::to_rate(OUTPUT_SAMPLE_RATE, 1, SAMPLE_RATE)
        .map_err(|error| error.to_string())?;
    let mut out = Vec::new();
    resampler.process_f32(&speech, &mut out);
    Ok(out)
}

/// Mowa podawana w tempie czasu rzeczywistego, jak z mikrofonu; po niej płynie cisza.
struct TimedSpeech {
    speech: Vec<f32>,
    started: Option<Instant>,
    given: usize,
}

impl PcmSource for TimedSpeech {
    fn read(&mut self, max: usize) -> Vec<f32> {
        let started = *self.started.get_or_insert_with(Instant::now);
        let due = (started.elapsed().as_secs_f64() * f64::from(SAMPLE_RATE)) as usize;
        let count = due.saturating_sub(self.given).min(max);
        // Porcje od 20 ms, jak z karty dźwiękowej.
        if count < SAMPLE_RATE as usize / 50 {
            return Vec::new();
        }
        let end = (self.given + count).min(self.speech.len());
        let mut samples = self.speech[self.given.min(end)..end].to_vec();
        samples.resize(count, 0.0);
        self.given += count;
        samples
    }

    fn error(&self) -> Option<String> {
        None
    }
}

/// Wyjście próby: nikt nie słucha, więc dźwięk znika.
struct Nowhere;

impl Sink for Nowhere {
    fn send(&mut self, _pcm: &[f32]) -> Result<(), SinkError> {
        Ok(())
    }
}

/// To, co próba przepuszcza przez tor.
pub struct Trial {
    /// Te same silniki, których użyje transmisja.
    pub engines: Engines,
    /// Filtr szumu trybu lokalnego (ADR-0130).
    pub denoiser: Option<Denoiser>,
    pub target_lang: String,
    /// Mowa 16 kHz mono, zwykle z [`prepare_speech`].
    pub speech: Vec<f32>,
}

impl Trial {
    /// Jak długo trwa mowa.
    pub fn speech_time(&self) -> Duration {
        Duration::from_secs_f64(self.speech.len() as f64 / f64::from(SAMPLE_RATE))
    }
}

/// Przepuszcza mowę przez tor transmisji i mierzy każde zdanie.
///
/// Czasy etapów i zguby pochodzą z dziennika sesji, więc wywołujący zaczyna go przed próbą.
/// `on_progress` dostaje, ile mowy już poszło.
pub fn run(
    slot: &BroadcastSlot,
    trial: Trial,
    cancel: &AtomicBool,
    mut on_progress: impl FnMut(Duration),
) -> Result<Measurement, String> {
    let speech_time = trial.speech_time();
    let Trial {
        engines,
        denoiser,
        target_lang,
        speech,
    } = trial;
    let source = Box::new(TimedSpeech {
        speech,
        started: None,
        given: 0,
    });
    let live = LiveBroadcast::start(
        slot,
        move || {
            Ok(match denoiser {
                Some(filter) => Box::new(DenoisedSource::new(source, filter)),
                None => source,
            })
        },
        LiveMode::Machine {
            engines,
            languages: Languages {
                source: SPEECH_LANG.to_string(),
                target: target_lang,
            },
            streaming: None,
        },
        Nowhere,
        Arc::new(AtomicBool::new(false)),
        // Osobna flaga: transmisja ustawia ją także sama, a `cancel` mówi, że to użytkownik.
        Arc::new(AtomicBool::new(false)),
    )?;
    let started = Instant::now();
    let result = loop {
        if cancel.load(Ordering::SeqCst) {
            break Err(INTERRUPTED.to_string());
        }
        let snapshot = live.snapshot();
        if snapshot.finished {
            break Err(snapshot
                .error
                .unwrap_or_else(|| "Próba zakończyła się nieoczekiwanie.".to_string()));
        }
        let elapsed = started.elapsed();
        on_progress(elapsed.min(speech_time));
        if elapsed >= speech_time + SETTLE {
            let rows = session_log::rows();
            let waiting = rows
                .iter()
                .any(|row| unheard(row) || row.state == State::Playing);
            if !waiting || elapsed >= speech_time + MAX_TAIL {
                break measure(&rows, live.latencies_ms(), snapshot.dropped);
            }
        }
        thread::sleep(POLL);
    };
    live.stop();
    result
}

/// Czy zdanie nadal czeka na któryś etap.
fn unheard(row: &Row) -> bool {
    matches!(
        row.state,
        State::Caught | State::Heard | State::Translated | State::Voiced
    )
}

/// Składa pomiar z dziennika; zdanie, które nie doczekało głosu do końca próby, jest zgubione.
fn measure(rows: &[Row], latencies_ms: Vec<u64>, dropped: u64) -> Result<Measurement, String> {
    let failed = || rows.iter().filter(|row| row.state == State::Failed);
    if latencies_ms.is_empty()
        && dropped == 0
        && let Some(row) = failed().next()
    {
        // Zepsuty silnik to nie to samo co wolny komputer.
        return Err(format!("Silnik nie działa: {}", row.note));
    }
    let lost = rows
        .iter()
        .filter(|row| unheard(row) || matches!(row.state, State::Dropped | State::Failed))
        .count() as u64;
    let total = |time: fn(&Row) -> u64| rows.iter().map(time).sum();
    Ok(Measurement {
        latencies_ms,
        lost: lost.max(dropped),
        speech_ms: total(|row| row.speech_ms),
        stt_ms: total(|row| row.stt_ms),
        mt_ms: total(|row| row.mt_ms),
        tts_ms: total(|row| row.tts_ms),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(latencies_ms: &[u64], lost: u64) -> Measurement {
        Measurement {
            latencies_ms: latencies_ms.to_vec(),
            lost,
            ..Measurement::default()
        }
    }

    /// Trzy zapisane przebiegi (dane przykładowe): stały, wysoki bez wzrostu i rosnący.
    #[test]
    fn three_recorded_runs_give_three_verdicts() {
        let steady = [
            5_900, 4_300, 5_100, 3_800, 4_700, 5_400, 4_100, 4_900, 5_200, 4_400, 4_600, 5_000,
        ];
        let high = [
            8_100, 9_200, 7_600, 8_800, 9_500, 7_900, 8_600, 9_100, 8_300, 9_400, 8_000, 8_900,
        ];
        let growing = [
            4_800, 6_900, 8_200, 10_100, 11_700, 13_000, 14_600, 16_100, 17_900, 19_200,
        ];
        assert_eq!(run(&steady, 0).verdict(), Some(Verdict::KeepsUp));
        assert_eq!(run(&high, 0).verdict(), Some(Verdict::Borderline));
        assert_eq!(run(&growing, 0).verdict(), Some(Verdict::TooSlow));
    }

    #[test]
    fn a_lost_sentence_means_too_slow_even_with_low_latency() {
        assert_eq!(run(&[3_000; 10], 1).verdict(), Some(Verdict::TooSlow));
        assert_eq!(run(&[], 4).verdict(), Some(Verdict::TooSlow));
    }

    #[test]
    fn the_limit_is_eight_seconds_inclusive() {
        assert_eq!(run(&[8_000; 6], 0).verdict(), Some(Verdict::KeepsUp));
        assert_eq!(run(&[8_001; 6], 0).verdict(), Some(Verdict::Borderline));
    }

    #[test]
    fn growth_below_the_limit_is_still_too_slow() {
        let growing = [1_500, 2_200, 3_000, 3_900, 4_700, 5_600, 6_400, 7_300];
        assert_eq!(run(&growing, 0).verdict(), Some(Verdict::TooSlow));
    }

    #[test]
    fn a_slow_first_sentence_is_not_growth_and_one_long_sentence_does_not_decide() {
        assert_eq!(
            run(&[7_500, 3_000, 3_100, 2_900, 3_000, 3_200], 0).verdict(),
            Some(Verdict::KeepsUp)
        );
        assert_eq!(
            run(
                &[
                    3_000, 3_100, 2_900, 3_000, 3_200, 3_000, 3_100, 3_000, 7_000
                ],
                0
            )
            .verdict(),
            Some(Verdict::KeepsUp)
        );
    }

    #[test]
    fn too_few_sentences_give_no_verdict() {
        assert_eq!(run(&[], 0).verdict(), None);
        assert_eq!(run(&[3_000, 3_000], 0).verdict(), None);
    }

    fn placement() -> Placement {
        Placement {
            stt_on_gpu: false,
            tts_on_gpu: false,
            mt_on_gpu: false,
            large_mt: false,
            light_mt: false,
            shared_memory: false,
            integrated: None,
        }
    }

    #[test]
    fn the_fingerprint_names_only_the_models_in_use() {
        let processor = fingerprint(placement());
        assert!(processor.contains("asr-cpu=") && processor.contains("cpu-voice-text="));
        assert!(!processor.contains("tts=") && !processor.contains("mt-large="));
        let changes = [
            Placement {
                mt_on_gpu: true,
                ..placement()
            },
            Placement {
                tts_on_gpu: true,
                ..placement()
            },
            Placement {
                light_mt: true,
                ..placement()
            },
            Placement {
                mt_on_gpu: true,
                large_mt: true,
                ..placement()
            },
        ];
        for changed in changes {
            assert_ne!(fingerprint(changed), processor, "{changed:?}");
        }
    }

    /// Głos o podanej długości zdania, który pamięta język.
    struct FakeVoice {
        seconds: usize,
        languages: Vec<String>,
    }

    impl Tts for FakeVoice {
        fn synthesize(
            &mut self,
            _text: &str,
            lang: &str,
        ) -> Result<Vec<f32>, crate::pipeline::EngineError> {
            self.languages.push(lang.to_string());
            Ok(vec![0.1; self.seconds * OUTPUT_SAMPLE_RATE as usize])
        }
    }

    #[test]
    fn prepared_speech_is_about_a_minute_of_french() {
        let mut voice = FakeVoice {
            seconds: 4,
            languages: Vec::new(),
        };
        let speech = prepare_speech(&mut voice, &AtomicBool::new(false)).unwrap();
        let seconds = speech.len() / SAMPLE_RATE as usize;
        assert!((60..66).contains(&seconds), "{seconds}");
        assert!(voice.languages.iter().all(|lang| lang == "fr"));
    }

    #[test]
    fn a_silent_voice_or_a_cancel_ends_the_preparation() {
        let mut voice = FakeVoice {
            seconds: 0,
            languages: Vec::new(),
        };
        assert!(prepare_speech(&mut voice, &AtomicBool::new(false)).is_err());
        let read = voice.languages.len();
        assert_eq!(
            prepare_speech(&mut voice, &AtomicBool::new(true)),
            Err(INTERRUPTED.to_string())
        );
        assert_eq!(voice.languages.len(), read);
    }
}
