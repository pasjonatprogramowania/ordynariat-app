//! Krótkie porcje HLS dla trybu Tunel (ADR-0145, issue #878).
//!
//! Tymczasowy tunel Cloudflare wstrzymuje początek długiej odpowiedzi, a krótkie,
//! zamknięte odpowiedzi przepuszcza od razu. Dlatego gotowe ramki MP3 są tu dzielone
//! na porcje po ok. 2 s w kontenerze MPEG-TS (Chrome nie gra porcji w czystym MP3).

use std::collections::VecDeque;
use std::fmt::Write as _;
use std::sync::Arc;

/// Początek ramki strumienia: MPEG-2 Layer III, 64 kb/s, 24 kHz (ADR-0131).
const FRAME_HEADER: [u8; 3] = [0xFF, 0xF3, 0x84];
/// Długość ramki w bajtach i w taktach zegara 90 kHz (24 ms).
const FRAME_BYTES: usize = 192;
const FRAME_TICKS: u64 = 2160;
/// Ramki w jednej porcji: 84 × 24 ms = 2,016 s.
const SEGMENT_FRAMES: usize = 84;
const SEGMENT_SECONDS: &str = "2.016";
/// Sekundy na liście jako liczba całkowita (wymóg HLS).
const TARGET_SECONDS: u32 = 2;
/// Ile porcji pokazuje lista. Odtwarzacz zaczyna trzy porcje od końca.
const PLAYLIST_SEGMENTS: usize = 6;
/// Ile porcji trzyma pamięć: spóźniony odtwarzacz dostaje też te spoza listy.
const KEPT_SEGMENTS: usize = 12;

const TS_PACKET: usize = 188;
const AUDIO_PID: u16 = 0x100;
const PMT_PID: u16 = 0x1000;
/// Ramki w jednym pakiecie PES.
const PES_FRAMES: usize = 14;
/// Tablica programów: program 1 opisany w [`PMT_PID`].
const PAT: &[u8] = &[0, 0xB0, 13, 0, 1, 0xC1, 0, 0, 0, 1, 0xF0, 0];
/// Opis programu: jeden strumień typu 4 (dźwięk MPEG-2) w [`AUDIO_PID`].
const PMT: &[u8] = &[
    2, 0xB0, 18, 0, 1, 0xC1, 0, 0, 0xE1, 0, 0xF0, 0, 4, 0xE1, 0, 0xF0, 0,
];

/// Dzieli strumień MP3 na porcje i trzyma ostatnie z nich.
#[derive(Debug, Default)]
pub(crate) struct HlsSegmenter {
    /// Bajty, które nie tworzą jeszcze pełnej porcji; zaczynają się od pełnej ramki.
    pending: Vec<u8>,
    /// Ile bajtów z `pending` to już sprawdzone, pełne ramki.
    checked: usize,
    segments: VecDeque<Arc<[u8]>>,
    /// Numer następnej porcji; pierwsza na liście to `next - segments.len()`.
    next: u64,
    /// Licznik ciągłości pakietów dźwięku w MPEG-TS.
    continuity: u8,
}

impl HlsSegmenter {
    /// Dzielnik z trzema porcjami ciszy: kto wejdzie na samym początku, zaczyna od razu
    /// i ma pełny zapas. `silence` to pełne ramki w formacie strumienia.
    pub(crate) fn with_silence(silence: &[u8]) -> Self {
        let mut segmenter = Self::default();
        let wanted = 3 * SEGMENT_FRAMES * FRAME_BYTES;
        segmenter.push(&silence.repeat(wanted / silence.len()));
        segmenter
    }

    /// Dokłada bajty enkodera, pocięte w dowolnym miejscu.
    pub(crate) fn push(&mut self, bytes: &[u8]) {
        self.pending.extend_from_slice(bytes);
        while self.pending.len() >= self.checked + FRAME_BYTES {
            let rest = &self.pending[self.checked..];
            if rest.starts_with(&FRAME_HEADER) {
                self.checked += FRAME_BYTES;
            } else {
                // Nowy proces enkodera zaczyna w środku starej ramki: szukamy następnej.
                let skip = rest
                    .windows(FRAME_HEADER.len())
                    .position(|window| window == FRAME_HEADER)
                    .unwrap_or(rest.len() - (FRAME_HEADER.len() - 1));
                self.pending.drain(self.checked..self.checked + skip);
            }
            if self.checked == SEGMENT_FRAMES * FRAME_BYTES {
                let frames: Vec<u8> = self.pending.drain(..self.checked).collect();
                self.checked = 0;
                self.finish_segment(&frames);
            }
        }
    }

    fn finish_segment(&mut self, frames: &[u8]) {
        let segment = self.mux(frames);
        self.segments.push_back(segment.into());
        self.next += 1;
        if self.segments.len() > KEPT_SEGMENTS {
            self.segments.pop_front();
        }
    }

    /// Lista porcji (`.m3u8`); `None`, zanim powstanie pierwsza.
    pub(crate) fn playlist(&self) -> Option<String> {
        let count = self.segments.len().min(PLAYLIST_SEGMENTS);
        if count == 0 {
            return None;
        }
        let first = self.next - count as u64;
        let mut list = format!(
            "#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:{TARGET_SECONDS}\n\
             #EXT-X-MEDIA-SEQUENCE:{first}\n"
        );
        for number in first..self.next {
            let _ = writeln!(list, "#EXTINF:{SEGMENT_SECONDS},\n{number}.ts");
        }
        Some(list)
    }

    /// Porcja o podanym numerze, jeśli jest jeszcze w pamięci.
    pub(crate) fn segment(&self, number: u64) -> Option<Arc<[u8]>> {
        let first = self.next - self.segments.len() as u64;
        let index = usize::try_from(number.checked_sub(first)?).ok()?;
        self.segments.get(index).cloned()
    }

    /// Pakuje ramki jednej porcji w MPEG-TS.
    fn mux(&mut self, frames: &[u8]) -> Vec<u8> {
        let table_counter = (self.next & 0x0F) as u8;
        let mut out = Vec::with_capacity(frames.len() + frames.len() / 10);
        push_table(&mut out, 0, table_counter, PAT);
        push_table(&mut out, PMT_PID, table_counter, PMT);
        let mut ticks = self.next * SEGMENT_FRAMES as u64 * FRAME_TICKS;
        for group in frames.chunks(PES_FRAMES * FRAME_BYTES) {
            self.push_pes(&mut out, ticks, group);
            ticks += (group.len() / FRAME_BYTES) as u64 * FRAME_TICKS;
        }
        out
    }

    /// Dopisuje jeden pakiet PES ze znacznikiem czasu, pocięty na pakiety TS.
    fn push_pes(&mut self, out: &mut Vec<u8>, ticks: u64, frames: &[u8]) {
        // Pole czasu ma 33 bity i przekręca się po 26 godzinach.
        let pts = ticks & 0x1_FFFF_FFFF;
        let length = (frames.len() + 8) as u16;
        let mut pes = vec![0, 0, 1, 0xC0];
        pes.extend(length.to_be_bytes());
        pes.extend([
            0x80,
            0x80,
            5,
            0x21 | ((pts >> 29) as u8 & 0x0E),
            (pts >> 22) as u8,
            (pts >> 14) as u8 | 1,
            (pts >> 7) as u8,
            (pts << 1) as u8 | 1,
        ]);
        pes.extend_from_slice(frames);

        let mut rest = pes.as_slice();
        let mut start = true;
        while !rest.is_empty() {
            // Pierwszy pakiet niesie zegar programu (PCR) równy czasowi dźwięku.
            let mut adaptation = if start {
                vec![
                    0x50,
                    (pts >> 25) as u8,
                    (pts >> 17) as u8,
                    (pts >> 9) as u8,
                    (pts >> 1) as u8,
                    ((pts & 1) as u8) << 7 | 0x7E,
                    0,
                ]
            } else {
                Vec::new()
            };
            let space = |adaptation: &[u8]| match adaptation.len() {
                0 => TS_PACKET - 4,
                used => TS_PACKET - 5 - used,
            };
            let missing = space(&adaptation).saturating_sub(rest.len());
            // Krótszą resztę dopełnia pole adaptacji: bajt długości, flagi i wypełniacz.
            let length_only = missing == 1 && adaptation.is_empty();
            if missing > 1 && adaptation.is_empty() {
                adaptation.push(0);
                adaptation.resize(missing - 1, 0xFF);
            } else if !adaptation.is_empty() {
                adaptation.resize(adaptation.len() + missing, 0xFF);
            }
            let has_adaptation = length_only || !adaptation.is_empty();
            out.extend([
                0x47,
                (AUDIO_PID >> 8) as u8 | if start { 0x40 } else { 0 },
                AUDIO_PID as u8,
                if has_adaptation { 0x30 } else { 0x10 } | self.continuity,
            ]);
            self.continuity = (self.continuity + 1) & 0x0F;
            if has_adaptation {
                out.push(adaptation.len() as u8);
                out.extend(&adaptation);
            }
            let used = 4 + usize::from(has_adaptation) + adaptation.len();
            let (now, later) = rest.split_at(TS_PACKET - used);
            out.extend_from_slice(now);
            rest = later;
            start = false;
        }
    }
}

/// Dopisuje pakiet TS z tablicą i jej sumą kontrolną.
fn push_table(out: &mut Vec<u8>, pid: u16, counter: u8, table: &[u8]) {
    let end = out.len() + TS_PACKET;
    out.extend([
        0x47,
        0x40 | (pid >> 8) as u8,
        pid as u8,
        0x10 | counter,
        0, // tablica zaczyna się od razu
    ]);
    out.extend_from_slice(table);
    out.extend(crc32_mpeg(table).to_be_bytes());
    out.resize(end, 0xFF);
}

/// CRC-32/MPEG-2: wielomian 0x04C11DB7, bez odwracania bitów.
fn crc32_mpeg(bytes: &[u8]) -> u32 {
    bytes.iter().fold(u32::MAX, |crc, byte| {
        (0..8).fold(crc ^ (u32::from(*byte) << 24), |crc, _| {
            (crc << 1) ^ if crc >> 31 == 1 { 0x04C1_1DB7 } else { 0 }
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frame(fill: u8) -> Vec<u8> {
        let mut frame = vec![fill; FRAME_BYTES];
        frame[..3].copy_from_slice(&FRAME_HEADER);
        frame
    }

    /// Wyjmuje dźwięk z porcji i sprawdza liczniki ciągłości.
    fn demux(segment: &[u8], counter: &mut Option<u8>) -> (Vec<u8>, Vec<u64>) {
        let (mut audio, mut times) = (Vec::new(), Vec::new());
        for packet in segment.chunks(TS_PACKET) {
            assert_eq!((packet.len(), packet[0]), (TS_PACKET, 0x47));
            let pid = u16::from(packet[1] & 0x1F) << 8 | u16::from(packet[2]);
            if pid != AUDIO_PID {
                continue;
            }
            let next = packet[3] & 0x0F;
            assert!(counter.is_none_or(|last| (last + 1) & 0x0F == next));
            *counter = Some(next);
            let skip = if packet[3] & 0x20 != 0 {
                5 + usize::from(packet[4])
            } else {
                4
            };
            let mut payload = &packet[skip..];
            if packet[1] & 0x40 != 0 {
                assert_eq!(payload[..4], [0, 0, 1, 0xC0]);
                let p: Vec<u64> = payload[9..14].iter().map(|b| u64::from(*b)).collect();
                times.push(
                    (p[0] >> 1 & 7) << 30 | p[1] << 22 | (p[2] >> 1) << 15 | p[3] << 7 | p[4] >> 1,
                );
                payload = &payload[14..];
            }
            audio.extend_from_slice(payload);
        }
        (audio, times)
    }

    #[test]
    fn checksum_matches_the_known_value() {
        assert_eq!(crc32_mpeg(b"123456789"), 0x0376_E6E7);
    }

    #[test]
    fn segments_carry_every_frame_with_continuous_time() {
        let mut segmenter = HlsSegmenter::default();
        let input: Vec<u8> = (0..SEGMENT_FRAMES * 3)
            .flat_map(|n| frame(n as u8))
            .collect();
        for part in input.chunks(777) {
            segmenter.push(part);
        }
        let (mut audio, mut times, mut counter) = (Vec::new(), Vec::new(), None);
        for number in 0..3 {
            let segment = segmenter.segment(number).expect("porcja");
            let (part, stamps) = demux(&segment, &mut counter);
            audio.extend(part);
            times.extend(stamps);
        }
        assert_eq!(audio, input);
        let step = PES_FRAMES as u64 * FRAME_TICKS;
        assert_eq!(times, (0..18).map(|n| n * step).collect::<Vec<_>>());
    }

    #[test]
    fn padding_fits_every_payload_length() {
        // Każda reszta z dzielenia na pakiety, także jeden wolny bajt.
        for length in 1..=2 * TS_PACKET {
            let mut segmenter = HlsSegmenter::default();
            let mut out = Vec::new();
            segmenter.push_pes(&mut out, 0, &vec![7; length]);
            let (audio, _) = demux(&out, &mut None);
            assert_eq!(audio, vec![7; length], "długość {length}");
        }
    }

    #[test]
    fn bytes_without_a_frame_do_not_pile_up() {
        let mut segmenter = HlsSegmenter::default();
        segmenter.push(&[0; 100_000]);
        assert!(segmenter.pending.len() < FRAME_BYTES);
        assert!(segmenter.playlist().is_none());
    }
}
