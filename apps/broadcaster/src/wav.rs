//! Minimalny czytnik WAV (PCM 16-bit mono) — test 10 s, nagrania wzorcowe i testy potoku.

/// Dźwięk mono jako próbki `f32` w zakresie [-1, 1].
#[derive(Debug, Clone, PartialEq)]
pub struct Mono {
    /// Częstotliwość próbkowania (Hz).
    pub sample_rate: u32,
    /// Próbki.
    pub samples: Vec<f32>,
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

/// Parsuje plik WAV PCM16 mono; inne formaty to błąd z opisem.
pub fn parse_pcm16_mono(bytes: &[u8]) -> Result<Mono, String> {
    if bytes.get(0..4) != Some(b"RIFF") || bytes.get(8..12) != Some(b"WAVE") {
        return Err("to nie jest plik WAV".into());
    }
    let mut at = 12;
    let mut format: Option<(u16, u16, u32, u16)> = None;
    while let (Some(id), Some(size)) = (bytes.get(at..at + 4), u32_at(bytes, at + 4)) {
        let body = at + 8;
        // Strumieniowany WAV nie zna długości danych: czytamy do końca bufora.
        let size = if id == b"data" && size == u32::MAX {
            bytes.len() - body
        } else {
            size as usize
        };
        let end = body
            .checked_add(size)
            .filter(|end| *end <= bytes.len())
            .ok_or("ucięty fragment pliku")?;
        match id {
            b"fmt " => {
                let field = |offset| u16_at(bytes, body + offset).ok_or("ucięty nagłówek fmt");
                format = Some((
                    field(0)?,
                    field(2)?,
                    u32_at(bytes, body + 4).ok_or("ucięty nagłówek fmt")?,
                    field(14)?,
                ));
            }
            b"data" => {
                let (tag, channels, sample_rate, bits) = format.ok_or("brak nagłówka fmt")?;
                if tag != 1 || channels != 1 || bits != 16 {
                    return Err(format!(
                        "wymagany PCM16 mono, jest format {tag}, kanały {channels}, bity {bits}"
                    ));
                }
                let samples = bytes[body..end]
                    .as_chunks::<2>()
                    .0
                    .iter()
                    .map(|s| f32::from(i16::from_le_bytes(*s)) / 32768.0)
                    .collect();
                return Ok(Mono {
                    sample_rate,
                    samples,
                });
            }
            _ => {}
        }
        at = end + (size & 1);
    }
    Err("brak danych audio".into())
}

/// Zapisuje PCM16 mono (fikstury testowe, eksport podglądu).
pub fn encode_pcm16_mono(audio: &Mono) -> Vec<u8> {
    let data_len = (audio.samples.len() * 2) as u32;
    let mut out = Vec::with_capacity(44 + data_len as usize);
    out.extend_from_slice(b"RIFF");
    out.extend_from_slice(&(36 + data_len).to_le_bytes());
    out.extend_from_slice(b"WAVEfmt ");
    out.extend_from_slice(&16u32.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&1u16.to_le_bytes());
    out.extend_from_slice(&audio.sample_rate.to_le_bytes());
    out.extend_from_slice(&(audio.sample_rate * 2).to_le_bytes());
    out.extend_from_slice(&2u16.to_le_bytes());
    out.extend_from_slice(&16u16.to_le_bytes());
    out.extend_from_slice(b"data");
    out.extend_from_slice(&data_len.to_le_bytes());
    for s in &audio.samples {
        let v = (s.clamp(-1.0, 1.0) * 32767.0).round() as i16;
        out.extend_from_slice(&v.to_le_bytes());
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn round_trip_keeps_rate_and_samples() {
        let audio = Mono {
            sample_rate: 16_000,
            samples: vec![0.0, 0.5, -0.5, 0.25],
        };
        let parsed = parse_pcm16_mono(&encode_pcm16_mono(&audio)).unwrap();
        assert_eq!(parsed.sample_rate, 16_000);
        for (a, b) in parsed.samples.iter().zip(&audio.samples) {
            assert!((a - b).abs() < 1e-4);
        }
    }

    #[test]
    fn rejects_non_wav_and_truncated_input() {
        assert!(parse_pcm16_mono(b"not a wav file").is_err());
        let mut bytes = encode_pcm16_mono(&Mono {
            sample_rate: 16_000,
            samples: vec![0.1; 100],
        });
        bytes.truncate(60);
        assert!(parse_pcm16_mono(&bytes).is_err());
    }

    /// `tts-server` strumieniuje WAV, więc nie zna długości i wpisuje `0xFFFF_FFFF`.
    #[test]
    fn streamed_wav_with_unknown_length_reads_to_the_end() {
        let audio = Mono {
            sample_rate: 24_000,
            samples: vec![0.25; 50],
        };
        let mut bytes = encode_pcm16_mono(&audio);
        bytes[4..8].copy_from_slice(&u32::MAX.to_le_bytes());
        bytes[40..44].copy_from_slice(&u32::MAX.to_le_bytes());
        let parsed = parse_pcm16_mono(&bytes).unwrap();
        assert_eq!(parsed.sample_rate, 24_000);
        assert_eq!(parsed.samples.len(), 50);
    }

    #[test]
    fn rejects_stereo() {
        let mut bytes = encode_pcm16_mono(&Mono {
            sample_rate: 16_000,
            samples: vec![0.0; 4],
        });
        bytes[22] = 2;
        assert!(parse_pcm16_mono(&bytes).unwrap_err().contains("kanały 2"));
    }
}
