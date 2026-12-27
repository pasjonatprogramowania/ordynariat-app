//! Pacer wyjścia trybu maszynowego: TTS w tempie 1× real-time i cisza keep-alive.
//!
//! Potok jest sterowany zdarzeniami, więc pacer nic nie usypia: [`Pacer::tick`] dostaje
//! bieżący czas zegara i zwraca porcje, których czas już nadszedł. Gdy kolejka TTS jest
//! pusta, porcje wypełnia cisza — dzięki temu do Icecasta i przeglądarki płyną ciągłe
//! ramki MP3 także podczas przerw w mowie (issue #668).

use std::collections::VecDeque;
use std::time::Duration;

/// Domyślny limit kolejki TTS: 10 s PCM (powyżej najstarsze próbki odpadają).
const DEFAULT_MAX_QUEUE_SECONDS: usize = 10;

/// Najwięcej porcji wypuszczanych w jednym `tick` po przestoju; starsze terminy przepadają.
///
/// 20 porcji (2 s) pokrywa zwykły czas pracy silników online bez dziury w strumieniu,
/// a mieści się w kanale słuchacza tunelu (32 porcje, `tunnel.rs`).
const MAX_CATCH_UP_FRAMES: u32 = 20;

/// Zaległość (s), od której głos przyspiesza, i ta, przy której mówi najszybciej (ADR-0132).
const SPEED_UP_FROM_SECONDS: f32 = 3.0;
const FULL_SPEED_SECONDS: f32 = 7.0;
/// Największe przyspieszenie: 0,25 = mowa o 25% szybsza.
const MAX_SPEED_UP: f32 = 0.25;

/// Wypuszcza PCM w tempie zegara: najpierw bufor TTS, potem cisza.
///
/// Przy dużej zaległości wycina z mowy krótkie kawałki, więc głos przyspiesza bez zmiany
/// wysokości, zamiast tracić zdania.
#[derive(Debug)]
pub struct Pacer {
    frame_samples: usize,
    frame: Duration,
    max_queue: usize,
    sample_rate: usize,
    /// Ile próbek trzeba jeszcze wyciąć, żeby utrzymać tempo wynikające z zaległości.
    to_skip: f32,
    next_at: Option<Duration>,
    queue: VecDeque<f32>,
    fed: u64,
    dropped: u64,
    silence_frames: u64,
    late_frames: u64,
}

impl Pacer {
    /// Pacer porcji `frame_ms` milisekund przy `sample_rate` Hz.
    pub fn new(sample_rate: u32, frame_ms: u32) -> Self {
        let sample_rate = sample_rate.max(1);
        let frame_ms = frame_ms.max(1);
        Self {
            frame_samples: ((u64::from(sample_rate) * u64::from(frame_ms)) / 1000).max(1) as usize,
            frame: Duration::from_millis(u64::from(frame_ms)),
            max_queue: sample_rate as usize * DEFAULT_MAX_QUEUE_SECONDS,
            sample_rate: sample_rate as usize,
            to_skip: 0.0,
            next_at: None,
            queue: VecDeque::new(),
            fed: 0,
            dropped: 0,
            silence_frames: 0,
            late_frames: 0,
        }
    }

    /// Zmienia limit kolejki TTS w próbkach (nadmiar najstarszych odpadnie).
    pub fn with_max_queue(mut self, samples: usize) -> Self {
        self.max_queue = samples.max(1);
        self
    }

    /// Długość jednej porcji w próbkach.
    pub fn frame_samples(&self) -> usize {
        self.frame_samples
    }

    /// Próbki TTS czekające na wypuszczenie.
    pub fn pending_samples(&self) -> usize {
        self.queue.len()
    }

    /// Próbki TTS przyjęte od początku pracy. Miejsce w tym liczniku wskazuje początek albo
    /// koniec zdania; [`Self::left_samples`] mówi, czy już wyszło.
    pub fn fed_samples(&self) -> u64 {
        self.fed
    }

    /// Próbki TTS, których nie ma już w kolejce: wypuszczone, wycięte przy przyspieszaniu
    /// albo odrzucone.
    pub fn left_samples(&self) -> u64 {
        self.fed - self.queue.len() as u64
    }

    /// Ile próbek zmieści się jeszcze bez odrzucania najstarszych.
    pub fn free_samples(&self) -> usize {
        self.max_queue.saturating_sub(self.queue.len())
    }

    /// Próbki TTS pominięte przez limit kolejki.
    pub fn dropped_samples(&self) -> u64 {
        self.dropped
    }

    /// Porcje (w całości albo w części) dopełnione ciszą keep-alive.
    pub fn silence_frames(&self) -> u64 {
        self.silence_frames
    }

    /// Porcje zegara pominięte po przestoju (np. wolnym silniku), zamiast nadrabiać je burstem.
    pub fn late_frames(&self) -> u64 {
        self.late_frames
    }

    /// Dokłada PCM TTS; ponad limit najstarsze próbki odpadają.
    pub fn feed(&mut self, pcm: &[f32]) {
        self.queue.extend(pcm.iter().copied());
        self.fed += pcm.len() as u64;
        while self.queue.len() > self.max_queue {
            self.queue.pop_front();
            self.dropped += 1;
        }
    }

    /// Odrzuca czekający bufor TTS (pauza); próbki trafiają do licznika pominięć.
    ///
    /// Zwraca liczbę odrzuconych próbek. Cisza keep-alive płynie dalej.
    pub fn discard(&mut self) -> usize {
        let discarded = self.queue.len();
        self.dropped += discarded as u64;
        self.queue.clear();
        discarded
    }

    /// Porcje należne do czasu `now`: TTS, a po nim cisza keep-alive.
    ///
    /// Pierwsze wywołanie tylko zakotwicza zegar — nic nie wypuszcza.
    pub fn tick(&mut self, now: Duration) -> Vec<Vec<f32>> {
        let mut at = match self.next_at {
            Some(at) => at,
            None => {
                self.next_at = Some(now + self.frame);
                return Vec::new();
            }
        };
        // Po przestoju (silnik zablokował pętlę) nie nadrabiamy zaległych sekund
        // burstem: przesuwamy kotwicę i liczymy pominięte porcje.
        let catch_up = self.frame * MAX_CATCH_UP_FRAMES;
        if now >= at + catch_up {
            let behind = now - at;
            let due = (behind.as_nanos() / self.frame.as_nanos()) as u64 + 1;
            let keep = u64::from(MAX_CATCH_UP_FRAMES);
            self.late_frames += due - keep;
            at = now - self.frame * (MAX_CATCH_UP_FRAMES - 1);
        }
        let mut frames = Vec::new();
        while at <= now {
            let mut frame = Vec::with_capacity(self.frame_samples);
            let mut padded = false;
            for _ in 0..self.frame_samples {
                self.speed_up();
                match self.queue.pop_front() {
                    Some(sample) => frame.push(sample),
                    None => {
                        frame.push(0.0);
                        padded = true;
                    }
                }
            }
            if padded {
                self.silence_frames += 1;
            }
            frames.push(frame);
            at += self.frame;
        }
        self.next_at = Some(at);
        frames
    }

    /// Wycina kawałek mowy, gdy uzbiera się go dość. Woła się przed każdą próbką i za każdym
    /// razem liczy zaległość od nowa, więc tempo nadąża za nagłym przyrostem.
    fn speed_up(&mut self) {
        let waiting = self.queue.len() as f32 / self.sample_rate as f32;
        let urgency =
            (waiting - SPEED_UP_FROM_SECONDS) / (FULL_SPEED_SECONDS - SPEED_UP_FROM_SECONDS);
        if urgency <= 0.0 {
            self.to_skip = 0.0;
            return;
        }
        self.to_skip += MAX_SPEED_UP * urgency.min(1.0);
        if self.to_skip >= self.longest_splice() as f32 {
            self.to_skip -= self.splice() as f32;
        }
    }

    /// Najdłuższy wycinany kawałek: 20 ms.
    fn longest_splice(&self) -> usize {
        self.sample_rate / 50
    }

    /// Usuwa z początku kolejki 5-20 ms i łączy brzegi przejściem 10 ms. Długość dobiera tak,
    /// żeby fala po obu stronach pasowała (wielokrotność okresu głosu), więc nie słychać trzasku.
    fn splice(&mut self) -> usize {
        let (shortest, longest) = (self.sample_rate / 200, self.longest_splice());
        let overlap = self.sample_rate / 100;
        let head: Vec<f32> = self.queue.iter().take(longest + overlap).copied().collect();
        let similarity = |skip: usize| {
            let next = &head[skip..skip + overlap];
            let dot: f32 = head.iter().zip(next).map(|(a, b)| a * b).sum();
            let energy: f32 = next.iter().map(|b| b * b).sum();
            dot / (energy + 1e-9).sqrt()
        };
        let mut skip = longest;
        let mut best = similarity(longest);
        for candidate in shortest..longest {
            let score = similarity(candidate);
            if score > best {
                (skip, best) = (candidate, score);
            }
        }
        for (i, sample) in self.queue.iter_mut().skip(skip).take(overlap).enumerate() {
            let fade = (i + 1) as f32 / (overlap + 1) as f32;
            *sample = head[i] * (1.0 - fade) + *sample * fade;
        }
        self.queue.drain(..skip);
        skip
    }
}
