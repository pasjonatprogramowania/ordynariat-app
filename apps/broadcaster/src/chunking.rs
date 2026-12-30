//! Cięcie dźwięku na wypowiedzi (VAD) przed STT.
//!
//! Port algorytmu z `packages/shared/src/liveTranslation.ts` (stan z `2743d87`,
//! ADR-0070): próg RMS z adaptacyjnym poziomem szumu, pre-roll, ogon ciszy i twardy
//! limit długości segmentu. Te same przypadki testowe co `liveTranslation.spec.ts`.
//!
//! Odstępstwa od portu 1:1 ustalone w ADR-0121 pkt 7: koniec zdania po 400 ms
//! ciszy, segment najwyżej 5 s, a przy twardym limicie cięcie wypada w najcichszym
//! miejscu (reszta przechodzi do następnego segmentu bez zgubionych próbek).
//! Silniki lokalne mają własne progi: [`VadOptions::local`] (ADR-0130).

use std::collections::VecDeque;

/// Częstotliwość próbkowania wejścia potoku (mono).
pub const SAMPLE_RATE: u32 = 16_000;
/// Rozmiar ramki: 1024 próbki = 64 ms.
pub const FRAME_SAMPLES: usize = 1024;

/// Ile ms przed twardym cięciem szukać najcichszej ramki.
const FORCED_CUT_SEARCH_MS: u32 = 600;
/// Najkrótsza mowa (ms), która tuż po krótkiej pauzie liczy się jako dalszy ciąg zdania.
const MIN_CONTINUATION_MS: u32 = 150;

/// Parametry detekcji mowy.
#[derive(Clone, Copy, Debug, PartialEq)]
pub struct VadOptions {
    /// Próg RMS dla mowy; podnoszony przez adaptacyjny poziom szumu.
    pub speech_threshold: f32,
    /// Mnożnik lokalnego poziomu szumu, poniżej którego ramka jest ciszą.
    pub noise_multiplier: f32,
    /// Cisza kończąca segment (ms).
    pub silence_hold_ms: u32,
    /// Segment z krótszą mową (ms) czeka na dłuższą ciszę; 0 wyłącza tę regułę.
    pub short_speech_ms: u32,
    /// Cisza kończąca segment krótszy niż `short_speech_ms` (ms).
    pub short_silence_hold_ms: u32,
    /// Najkrótszy segment, który warto transkrybować (ms).
    pub min_speech_ms: u32,
    /// Twardy limit długości segmentu (ms) — chroni opóźnienie kolejki.
    pub max_segment_ms: u32,
    /// Bufor sprzed detekcji mowy, żeby nie uciąć pierwszej sylaby (ms).
    pub pre_roll_ms: u32,
    /// Ile ciszy zostawić na końcu segmentu (ms).
    pub tail_silence_ms: u32,
}

impl Default for VadOptions {
    fn default() -> Self {
        Self {
            speech_threshold: 0.012,
            noise_multiplier: 2.5,
            silence_hold_ms: 400,
            short_speech_ms: 0,
            short_silence_hold_ms: 0,
            min_speech_ms: 500,
            max_segment_ms: 5000,
            pre_roll_ms: 300,
            tail_silence_ms: 160,
        }
    }
}

impl VadOptions {
    /// Podział dla silników lokalnych (ADR-0130): mówca robi pauzy w środku zdania,
    /// a strzępy po kilka słów tłumaczą się źle, więc krótki fragment czeka dłużej.
    pub fn local() -> Self {
        Self {
            max_segment_ms: 9000,
            silence_hold_ms: 300,
            short_speech_ms: 2500,
            short_silence_hold_ms: 1000,
            ..Self::default()
        }
    }

    /// Cisza (w próbkach), która kończy segment z podaną ilością mowy.
    fn silence_hold(&self, speech_samples: usize) -> usize {
        let hold = if speech_samples < ms_to_samples(self.short_speech_ms) {
            self.short_silence_hold_ms
        } else {
            self.silence_hold_ms
        };
        ms_to_samples(hold)
    }
}

fn ms_to_samples(ms: u32) -> usize {
    (f64::from(ms) / 1000.0 * f64::from(SAMPLE_RATE)).round() as usize
}

fn frames_for(samples: usize) -> usize {
    samples.div_ceil(FRAME_SAMPLES).max(1)
}

fn frame_rms(frame: &[f32]) -> f32 {
    if frame.is_empty() {
        return 0.0;
    }
    let sum: f64 = frame.iter().map(|s| f64::from(*s) * f64::from(*s)).sum();
    (sum / frame.len() as f64).sqrt() as f32
}

/// Ramka wypowiedzi i głośność, po której poznajemy w niej mowę.
#[derive(Clone, Debug)]
struct Part {
    samples: Vec<f32>,
    loudness: f32,
}

/// Stan detektora mowy dla jednego strumienia wejściowego.
#[derive(Debug)]
pub struct Vad {
    options: VadOptions,
    noise_floor: f32,
    active: bool,
    pre_roll: VecDeque<Part>,
    parts: Vec<Part>,
    samples: usize,
    speech_samples: usize,
    silence_samples: usize,
    /// Reszta po twardym cięciu: kontynuacja zdania, której nie wolno zgubić
    /// przez `min_speech_ms`.
    carried: bool,
    /// Ile próbek ciszy może jeszcze minąć, żeby następna mowa była dalszym ciągiem
    /// zdania zamkniętego krótką pauzą.
    continuation_window: usize,
    /// Segment zaczął się w tym oknie, więc nawet jedno słowo trafia do STT.
    continuation: bool,
}

impl Default for Vad {
    fn default() -> Self {
        Self::new(VadOptions::default())
    }
}

impl Vad {
    /// Nowy detektor z podanymi parametrami.
    pub fn new(options: VadOptions) -> Self {
        Self {
            options,
            noise_floor: 0.003,
            active: false,
            pre_roll: VecDeque::new(),
            parts: Vec::new(),
            samples: 0,
            speech_samples: 0,
            silence_samples: 0,
            carried: false,
            continuation_window: 0,
            continuation: false,
        }
    }

    /// Liczba ramek w pre-rollu (diagnostyka i testy).
    pub fn pre_roll_frames(&self) -> usize {
        self.pre_roll.len()
    }

    /// Próbki ciszy w trwającym segmencie (diagnostyka i testy).
    pub fn silence_samples(&self) -> usize {
        self.silence_samples
    }

    /// Czy detektor jest w trakcie otwartego segmentu mowy (diagnostyka i test mikrofonu).
    pub fn is_active(&self) -> bool {
        self.active
    }

    /// Długość otwartego segmentu: tyle ostatnich próbek leży za granicą ostatnio oddanego.
    pub(crate) fn open_samples(&self) -> usize {
        self.samples
    }

    /// Ile ostatnich próbek (z `upcoming` jeszcze niepodanymi) może po twardym cięciu trafić do
    /// następnego segmentu. Zero, dopóki segment nie zbliży się do `max_segment_ms`.
    pub(crate) fn undecided_samples(&self, upcoming: usize) -> usize {
        if !self.active {
            return 0;
        }
        // Najwcześniejsze cięcie: ostatnia pełna ramka przed limitem minus okno szukania.
        let decided = ms_to_samples(self.options.max_segment_ms)
            .saturating_sub(ms_to_samples(FORCED_CUT_SEARCH_MS) + FRAME_SAMPLES);
        (self.samples + upcoming).saturating_sub(decided)
    }

    /// Porzuca trwający segment razem z buforem sprzed mowy; poziom szumu zostaje.
    pub(crate) fn reset_segment(&mut self) {
        self.active = false;
        self.parts.clear();
        self.samples = 0;
        self.speech_samples = 0;
        self.silence_samples = 0;
        self.carried = false;
        self.continuation_window = 0;
        self.continuation = false;
        self.pre_roll.clear();
    }

    /// Zwraca gotowy segment (bez ogona ciszy) i czyści stan aktywnego segmentu.
    fn emit_segment(&mut self) -> Option<Vec<f32>> {
        let trim = self
            .silence_samples
            .saturating_sub(ms_to_samples(self.options.tail_silence_ms));
        let total = self.samples.saturating_sub(trim);
        // Reszta po twardym cięciu to kontynuacja zaakceptowanego zdania, ale tylko
        // gdy ma mowę: sama cisza nie idzie do STT.
        let worth = self.speech_samples >= ms_to_samples(self.options.min_speech_ms)
            || (self.carried && self.speech_samples > 0)
            || (self.continuation && self.speech_samples >= ms_to_samples(MIN_CONTINUATION_MS));
        let segment = worth.then(|| {
            let mut out = Vec::with_capacity(total);
            for part in &self.parts {
                if out.len() >= total {
                    break;
                }
                let take = part.samples.len().min(total - out.len());
                out.extend_from_slice(&part.samples[..take]);
            }
            out
        });

        // Ogon ciszy zostaje jako pre-roll następnego segmentu.
        let keep = frames_for(ms_to_samples(self.options.pre_roll_ms));
        let tail: VecDeque<Part> = self.parts[self.parts.len().saturating_sub(keep)..]
            .iter()
            .cloned()
            .collect();
        let window = if segment.is_some() {
            ms_to_samples(self.options.short_silence_hold_ms).saturating_sub(self.silence_samples)
        } else {
            0
        };
        self.reset_segment();
        self.continuation_window = window;
        self.pre_roll = tail;
        segment
    }

    /// Twarde cięcie po przekroczeniu `max_segment_ms`.
    ///
    /// Emituje początek segmentu do najcichszej ramki z ostatnich
    /// [`FORCED_CUT_SEARCH_MS`], a resztę (razem z bieżącą ramką) przenosi do
    /// następnego segmentu: bez nakładania, bez zgubionych i zdublowanych próbek.
    fn force_cut(&mut self, frame: Part, threshold: f32) -> Vec<Vec<f32>> {
        let window = ms_to_samples(FORCED_CUT_SEARCH_MS);
        let mut seen = 0usize;
        let mut quietest = f32::INFINITY;
        let mut cut = 1usize;
        for (index, part) in self.parts.iter().enumerate().rev() {
            if part.loudness < quietest {
                quietest = part.loudness;
                cut = index + 1;
            }
            seen += part.samples.len();
            if seen >= window {
                break;
            }
        }
        let carried: Vec<Part> = self.parts.split_off(cut);
        let mut segment = Vec::new();
        for part in self.parts.drain(..) {
            segment.extend(part.samples);
        }
        self.parts = carried;
        self.parts.push(frame);
        self.samples = self.parts.iter().map(|part| part.samples.len()).sum();
        self.speech_samples = 0;
        self.silence_samples = 0;
        // `silence_samples` to cisza na końcu segmentu (jak w `push_frame`,
        // która zeruje ją przy mowie): liczy się tylko nieprzerwany ogon.
        let mut trailing = true;
        for part in self.parts.iter().rev() {
            if part.loudness >= threshold {
                self.speech_samples += part.samples.len();
                trailing = false;
            } else if trailing {
                self.silence_samples += part.samples.len();
            }
        }
        self.carried = true;
        self.pre_roll.clear();
        vec![segment]
    }

    /// Przetwarza jedną ramkę. Zwraca zero lub więcej ukończonych segmentów mowy.
    pub fn push_frame(&mut self, frame: &[f32]) -> Vec<Vec<f32>> {
        self.push_frame_with_voice(frame, frame)
    }

    /// Jak [`Self::push_frame`], ale mowę poznaje po `voice`: samym głosie z tej samej chwili,
    /// bez szumu, który został w `frame`.
    pub fn push_frame_with_voice(&mut self, frame: &[f32], voice: &[f32]) -> Vec<Vec<f32>> {
        if frame.is_empty() {
            return Vec::new();
        }
        let threshold = self
            .options
            .speech_threshold
            .max(self.noise_floor * self.options.noise_multiplier);
        let rms = frame_rms(voice);
        let part = Part {
            samples: frame.to_vec(),
            loudness: rms,
        };

        if !self.active {
            if rms < threshold {
                self.continuation_window = self.continuation_window.saturating_sub(frame.len());
                self.noise_floor = self.noise_floor * 0.92 + rms * 0.08;
                self.pre_roll.push_back(part);
                let max_pre_roll = frames_for(ms_to_samples(self.options.pre_roll_ms));
                while self.pre_roll.len() > max_pre_roll {
                    self.pre_roll.pop_front();
                }
                return Vec::new();
            }
            self.active = true;
            self.continuation = self.continuation_window > 0;
            self.parts = self.pre_roll.drain(..).collect();
            self.parts.push(part);
            self.samples = self.parts.iter().map(|part| part.samples.len()).sum();
            self.speech_samples = frame.len();
            self.silence_samples = 0;
            return Vec::new();
        }

        if self.samples + frame.len() > ms_to_samples(self.options.max_segment_ms) {
            return self.force_cut(part, threshold);
        }

        self.parts.push(part);
        self.samples += frame.len();
        if rms >= threshold {
            self.silence_samples = 0;
            self.speech_samples += frame.len();
        } else {
            self.silence_samples += frame.len();
        }

        if self.silence_samples >= self.options.silence_hold(self.speech_samples) {
            return self.emit_segment().into_iter().collect();
        }
        Vec::new()
    }

    /// Kończy sesję: zwraca trwający segment, jeśli ma sensowną długość.
    pub fn flush(&mut self) -> Vec<Vec<f32>> {
        if !self.active {
            self.reset_segment();
            return Vec::new();
        }
        self.emit_segment().into_iter().collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Fala o zadanym RMS (amplituda = RMS * sqrt(2)).
    fn frame(rms: f32) -> Vec<f32> {
        let amplitude = rms * std::f32::consts::SQRT_2;
        (0..FRAME_SAMPLES)
            .map(|i| (i as f32 / 7.0).sin() * amplitude)
            .collect()
    }

    fn push_seconds(vad: &mut Vad, rms: f32, seconds: f32) -> Vec<Vec<f32>> {
        let frames = (seconds * SAMPLE_RATE as f32 / FRAME_SAMPLES as f32).round() as usize;
        let f = frame(rms);
        (0..frames).flat_map(|_| vad.push_frame(&f)).collect()
    }

    fn secs(segment: &[f32]) -> f32 {
        segment.len() as f32 / SAMPLE_RATE as f32
    }

    #[test]
    fn noise_left_in_the_sound_does_not_hide_the_end_of_a_sentence() {
        let mut vad = Vad::new(VadOptions::local());
        let noisy = [0.08_f32; FRAME_SAMPLES];
        let mut segments = Vec::new();
        for (loudness, frames) in [(0.08, 47), (0.001, 7)] {
            for _ in 0..frames {
                segments.extend(vad.push_frame_with_voice(&noisy, &[loudness; FRAME_SAMPLES]));
            }
        }
        assert_eq!(segments.len(), 1);
        // Do rozpoznania idzie dźwięk razem z szumem, a nie sam głos.
        assert!(segments[0].iter().all(|sample| *sample == 0.08));
    }

    #[test]
    fn short_phrase_waits_for_a_longer_pause_and_a_long_one_does_not() {
        let mut vad = Vad::new(VadOptions::local());
        // Mówca urywa po 1,5 s, milczy 0,8 s i kończy zdanie: to jedna wypowiedź.
        assert!(push_seconds(&mut vad, 0.08, 1.5).is_empty());
        assert!(push_seconds(&mut vad, 0.001, 0.8).is_empty());
        assert!(push_seconds(&mut vad, 0.08, 3.0).is_empty());
        let joined = push_seconds(&mut vad, 0.001, 0.4);
        assert_eq!(joined.len(), 1);
        assert!(secs(&joined[0]) > 5.0, "{}", secs(&joined[0]));

        // Krótka odpowiedź wychodzi po sekundzie ciszy.
        assert!(push_seconds(&mut vad, 0.08, 1.0).is_empty());
        assert!(push_seconds(&mut vad, 0.001, 0.9).is_empty());
        assert_eq!(push_seconds(&mut vad, 0.001, 0.2).len(), 1);
    }

    #[test]
    fn local_phrase_of_three_seconds_ends_at_a_short_pause() {
        let mut vad = Vad::new(VadOptions::local());
        assert!(push_seconds(&mut vad, 0.08, 3.0).is_empty());
        assert_eq!(push_seconds(&mut vad, 0.001, 0.4).len(), 1);

        // Przy 2,2 s mowy ta sama pauza jeszcze nie dzieli zdania.
        assert!(push_seconds(&mut vad, 0.08, 2.2).is_empty());
        assert!(push_seconds(&mut vad, 0.001, 0.4).is_empty());
    }

    #[test]
    fn single_word_right_after_a_short_pause_is_not_lost() {
        let mut vad = Vad::new(VadOptions::local());
        push_seconds(&mut vad, 0.08, 3.0);
        assert_eq!(push_seconds(&mut vad, 0.001, 0.4).len(), 1);
        // Słowo 0,3 s tuż po pauzie kończy zdanie, choć samo jest krótsze niż 0,5 s.
        assert!(push_seconds(&mut vad, 0.08, 0.3).is_empty());
        assert_eq!(push_seconds(&mut vad, 0.001, 1.1).len(), 1);

        // Ten sam dźwięk po dłuższej ciszy to trzask, tak jak dotąd.
        push_seconds(&mut vad, 0.001, 2.0);
        push_seconds(&mut vad, 0.08, 0.3);
        assert!(push_seconds(&mut vad, 0.001, 1.1).is_empty());

        // Krótka pauza, która się przeciągnęła ponad sekundę, też kończy zdanie.
        push_seconds(&mut vad, 0.08, 3.0);
        assert_eq!(push_seconds(&mut vad, 0.001, 0.4).len(), 1);
        push_seconds(&mut vad, 0.001, 1.0);
        push_seconds(&mut vad, 0.08, 0.3);
        assert!(push_seconds(&mut vad, 0.001, 1.1).is_empty());

        // Pojedyncza ramka tuż po zdaniu też jest trzaskiem.
        push_seconds(&mut vad, 0.08, 3.0);
        assert_eq!(push_seconds(&mut vad, 0.001, 0.4).len(), 1);
        push_seconds(&mut vad, 0.08, 0.064);
        assert!(push_seconds(&mut vad, 0.001, 1.1).is_empty());
    }

    #[test]
    fn silence_yields_no_segment() {
        let mut vad = Vad::default();
        assert!(push_seconds(&mut vad, 0.001, 5.0).is_empty());
        assert!(vad.flush().is_empty());
    }

    #[test]
    fn speech_segment_after_400ms_silence_with_pre_roll() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.001, 0.5);
        let during = push_seconds(&mut vad, 0.08, 1.2);
        assert!(during.is_empty());
        // 0,45 s ciszy domyka segment tylko przy nowym domyślnym progu 400 ms.
        let after = push_seconds(&mut vad, 0.001, 0.45);
        assert_eq!(after.len(), 1);
        let s = secs(&after[0]);
        assert!((1.1..2.5).contains(&s), "{s}");
    }

    #[test]
    fn rejects_click_shorter_than_500ms() {
        let mut vad = Vad::default();
        let during = push_seconds(&mut vad, 0.08, 0.25);
        let after = push_seconds(&mut vad, 0.001, 1.0);
        assert!(during.is_empty() && after.is_empty());
    }

    #[test]
    fn splits_long_speech_into_segments_up_to_5s() {
        let mut vad = Vad::default();
        let segments = push_seconds(&mut vad, 0.08, 10.0);
        assert!(!segments.is_empty());
        for segment in &segments {
            assert!(secs(segment) <= 5.1);
        }
    }

    #[test]
    fn forced_cut_keeps_every_sample_of_a_long_phrase() {
        let mut vad = Vad::default();
        let mut segments = push_seconds(&mut vad, 0.08, 5.3);
        segments.extend(vad.flush());
        let total: usize = segments.iter().map(Vec::len).sum();
        let pushed = (5.3 * SAMPLE_RATE as f32 / FRAME_SAMPLES as f32).round() as usize;
        assert_eq!(
            total,
            pushed * FRAME_SAMPLES,
            "żadna próbka mowy nie może zginąć"
        );
    }

    #[test]
    fn forced_cut_lands_on_the_quietest_frame_and_carries_the_rest() {
        let mut vad = Vad::new(VadOptions {
            max_segment_ms: 2000,
            min_speech_ms: 1000,
            ..VadOptions::default()
        });
        assert!(push_seconds(&mut vad, 0.08, 1.8).is_empty());
        assert!(vad.push_frame(&frame(0.001)).is_empty());
        assert!(push_seconds(&mut vad, 0.08, 0.128).is_empty());
        // Ta ramka przekracza 2 s i wymusza cięcie na cichej ramce sprzed chwili.
        let cut = vad.push_frame(&frame(0.08));
        assert_eq!(cut.len(), 1);
        assert_eq!(
            cut[0].len(),
            29 * FRAME_SAMPLES,
            "cięcie ma wypaść na najcichszej ramce, nie na końcu segmentu"
        );
        // Reszta po cięciu (192 ms mowy) jest krótsza niż min_speech_ms, ale
        // jest kontynuacją zdania, więc nie może zginąć.
        let rest = push_seconds(&mut vad, 0.001, 0.5);
        assert_eq!(
            rest.len(),
            1,
            "reszta po cięciu wypadła przez min_speech_ms"
        );
    }

    #[test]
    fn forced_cut_counts_only_trailing_silence_in_the_remainder() {
        let mut vad = Vad::new(VadOptions {
            max_segment_ms: 2000,
            min_speech_ms: 100,
            silence_hold_ms: 150,
            tail_silence_ms: 160,
            ..VadOptions::default()
        });
        // 24 ramki mowy, najcichsza ramka (miejsce cięcia), potem przeplatane
        // mowa i cisza: cisza nie tworzy ogona dłuższego niż próg, ale w reszcie
        // po cięciu jest jej sporo między mową. Ostatnia ramka wymusza cięcie.
        for _ in 0..24 {
            assert!(vad.push_frame(&frame(0.08)).is_empty());
        }
        assert!(vad.push_frame(&frame(0.0001)).is_empty());
        for _ in 0..3 {
            assert!(vad.push_frame(&frame(0.08)).is_empty());
            assert!(vad.push_frame(&frame(0.001)).is_empty());
        }
        let cut = vad.push_frame(&frame(0.08));
        assert_eq!(cut.len(), 1, "twarde cięcie");
        // Reszta po cięciu: [mowa, cisza, mowa, cisza, mowa, cisza, mowa].
        // Cisza liczy się tylko na końcu, więc po 3 cichych ramkach wolno
        // uciąć najwyżej ogon ciszy, nigdy mowy z reszty.
        assert!(vad.push_frame(&frame(0.001)).is_empty());
        assert!(vad.push_frame(&frame(0.001)).is_empty());
        let after = vad.push_frame(&frame(0.001));
        assert_eq!(after.len(), 1, "segment po 3 cichych ramkach");
        assert_eq!(
            after[0].len(),
            9 * FRAME_SAMPLES + FRAME_SAMPLES / 2,
            "ucięta tylko cisza ogona, nie mowa z reszty"
        );
    }

    #[test]
    fn forced_cut_remainder_without_speech_is_not_emitted() {
        let mut vad = Vad::new(VadOptions {
            max_segment_ms: 2000,
            min_speech_ms: 1000,
            silence_hold_ms: 150,
            ..VadOptions::default()
        });
        // 30 ramek mowy (1,92 s), potem cisza: cięcie wypada tuż przed ciszą,
        // a reszta to już czysta cisza.
        for _ in 0..30 {
            assert!(vad.push_frame(&frame(0.08)).is_empty());
        }
        let mut segments = Vec::new();
        for _ in 0..6 {
            segments.extend(vad.push_frame(&frame(0.001)));
        }
        assert_eq!(segments.len(), 1, "tylko segment z mową, bez ciszy do STT");
    }

    #[test]
    fn continuous_12s_signal_is_cut_into_segments_up_to_5s() {
        let mut vad = Vad::default();
        let mut segments = push_seconds(&mut vad, 0.08, 12.0);
        segments.extend(vad.flush());
        assert_eq!(segments.len(), 3, "12 s przy limicie 5 s to trzy segmenty");
        for segment in &segments {
            let seconds = secs(segment);
            assert!(seconds <= 5.1, "{seconds}");
        }
    }

    #[test]
    fn flush_returns_ongoing_speech_on_stop() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.08, 1.5);
        let segments = vad.flush();
        assert_eq!(segments.len(), 1);
        assert!(secs(&segments[0]) > 1.0);
    }

    #[test]
    fn single_click_is_not_emitted_even_with_pre_roll_and_tail() {
        let mut vad = Vad::default();
        push_seconds(&mut vad, 0.001, 0.5);
        assert!(vad.push_frame(&frame(0.08)).is_empty());
        assert!(push_seconds(&mut vad, 0.001, 0.7).is_empty());
    }

    #[test]
    fn forced_split_drops_old_pre_roll_and_counts_opening_silence() {
        let mut vad = Vad::new(VadOptions {
            max_segment_ms: 2000,
            min_speech_ms: 100,
            ..VadOptions::default()
        });
        assert!(push_seconds(&mut vad, 0.08, 2.0).is_empty());
        let split = vad.push_frame(&frame(0.001));
        assert_eq!(split.len(), 1);
        assert_eq!(vad.pre_roll_frames(), 0);
        assert_eq!(vad.silence_samples(), FRAME_SAMPLES);
    }

    /// Próbki uznane za rozstrzygnięte nigdy nie przechodzą do następnego segmentu, gdziekolwiek
    /// wypadnie najcichsza ramka, a czekanie zaczyna się dopiero blisko limitu i jest krótkie.
    #[test]
    fn decided_samples_never_move_to_the_next_segment() {
        for quiet in 0..80 {
            let mut vad = Vad::default();
            let mut decided = 0;
            let mut total = 0;
            let segment = (0..)
                .find_map(|index| {
                    let rms = if index == quiet { 0.03 } else { 0.08 };
                    let segment = vad.push_frame(&frame(rms)).pop();
                    if segment.is_none() {
                        total += FRAME_SAMPLES;
                        let undecided = vad.undecided_samples(0);
                        assert!(undecided <= ms_to_samples(700), "{undecided}");
                        assert!(undecided == 0 || total > ms_to_samples(4300));
                        decided = total - undecided;
                    }
                    segment
                })
                .expect("twarde cięcie");
            assert!(segment.len() >= decided, "{quiet}: {decided}");
            assert_eq!(segment.len() + vad.open_samples(), total + FRAME_SAMPLES);
        }
    }

    #[test]
    fn segments_never_overlap_and_keep_order() {
        let mut vad = Vad::default();
        let mut all = Vec::new();
        for _ in 0..3 {
            all.extend(push_seconds(&mut vad, 0.001, 0.7));
            all.extend(push_seconds(&mut vad, 0.08, 1.0));
        }
        all.extend(push_seconds(&mut vad, 0.001, 0.7));
        assert_eq!(all.len(), 3);
        for segment in &all {
            assert!((0.9..2.0).contains(&secs(segment)));
        }
    }

    /// Sprawdza jeden układ mowy i ciszy; `runs` to na przemian długości mowy i ciszy w ramkach.
    /// Próbka z `ramp` ma wartość swojej pozycji, więc z segmentu widać, skąd pochodzi.
    fn check_runs(options: VadOptions, ramp: &[f32], runs: &[usize]) {
        let mut vad = Vad::new(options);
        let mut spans: Vec<(usize, usize)> = Vec::new();
        let mut speech: Vec<(usize, usize)> = Vec::new();
        let mut position = 0;
        let mut record = |segments: Vec<Vec<f32>>| {
            for segment in segments {
                let start = segment[0] as usize;
                let in_order = segment.iter().zip(start..).step_by(101);
                for (sample, expected) in in_order {
                    assert_eq!(*sample as usize, expected, "dziura w segmencie: {runs:?}");
                }
                spans.push((start, start + segment.len()));
            }
        };
        for (index, frames) in runs.iter().enumerate() {
            let loudness = if index % 2 == 0 { 0.08 } else { 0.001 };
            if index % 2 == 0 {
                speech.push((position, position + frames * FRAME_SAMPLES));
            }
            for _ in 0..*frames {
                let frame = &ramp[position..position + FRAME_SAMPLES];
                record(vad.push_frame_with_voice(frame, &[loudness]));
                position += FRAME_SAMPLES;
            }
        }
        record(vad.flush());

        let holds_speech = |from: usize, to: usize| {
            speech
                .iter()
                .any(|(start, end)| from.max(*start) < to.min(*end))
        };
        for pair in spans.windows(2) {
            assert!(pair[0].1 <= pair[1].1, "zła kolejność: {runs:?} {spans:?}");
            // Cisza sprzed mowy może się powtórzyć, mowa nigdy.
            assert!(
                !holds_speech(pair[1].0, pair[0].1),
                "mowa rozpoznana dwa razy: {runs:?} {spans:?}"
            );
        }
        let worth = ms_to_samples(options.min_speech_ms);
        for (start, end) in speech.iter().filter(|(start, end)| end - start >= worth) {
            let mut heard = *start;
            for (from, to) in &spans {
                if *from <= heard {
                    heard = heard.max(*to);
                }
            }
            assert!(heard >= *end, "zgubiona mowa: {runs:?} {spans:?}");
        }
    }

    /// Wszystkie układy trzech wypowiedzi i dwóch przerw (ADR-0161): długości leżą po obu
    /// stronach progów pauzy, najkrótszej mowy i twardego cięcia.
    #[test]
    fn no_arrangement_of_speech_and_silence_loses_or_repeats_speech() {
        const SPEECH: [usize; 4] = [2, 9, 41, 150];
        const SILENCE: [usize; 4] = [1, 5, 8, 20];
        let ramp: Vec<f32> = (0..490 * FRAME_SAMPLES).map(|at| at as f32).collect();
        for options in [VadOptions::default(), VadOptions::local()] {
            for first in SPEECH {
                for gap in SILENCE {
                    for second in SPEECH {
                        for pause in SILENCE {
                            for third in SPEECH {
                                check_runs(options, &ramp, &[first, gap, second, pause, third]);
                            }
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn empty_frame_is_ignored() {
        let mut vad = Vad::default();
        assert!(vad.push_frame(&[]).is_empty());
    }
}
