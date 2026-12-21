//! Filtr transkryptu przed tłumaczeniem (issue #670, część B).
//!
//! Śpiew, organy i cisza w kościele dają w STT transkrypty, które nie są mową do
//! przetłumaczenia: znaczniki muzyki, powtórzenia jednego słowa albo halucynacje
//! modelu. Odrzucenie ich przed MT/TTS oszczędza API i chroni lektora przed
//! mówieniem treści, której nikt nie wypowiedział.

/// Znaczniki muzyki, ciszy i oklasków wstawiane przez modele STT.
pub const MUSIC_MARKERS: &[&str] = &[
    "[music]",
    "(music)",
    "[muzyka]",
    "[cisza]",
    "[silence]",
    "[applause]",
    "[blank_audio]",
    "♪",
    "♫",
];

/// Typowe halucynacje Whispera na ciszy (porównanie bez wielkości liter, prefiks).
pub const HALLUCINATIONS: &[&str] = &[
    "dziękuję za uwagę",
    "napisy wykonane przez",
    "subtitles by",
    "thank you for watching",
];

/// Od jak wielu powtórzeń jednego słowa transkrypt uznajemy za niebędący mową.
pub const MIN_REPEATED_WORDS: usize = 3;

/// Czy transkrypt zawiera treść do tłumaczenia.
///
/// Odrzuca pusty tekst, same białe znaki/interpunkcję, znaczniki muzyki i ciszy,
/// wyłącznie powtarzane jedno słowo oraz typowe halucynacje Whispera.
pub fn is_meaningful_transcript(text: &str) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return false;
    }
    let lower = trimmed.to_lowercase();

    // Znaczniki muzyki/ciszy zostają usunięte; sam szum interpunkcyjny to jeszcze nie mowa.
    let mut rest = lower.clone();
    for marker in MUSIC_MARKERS {
        rest = rest.replace(marker, " ");
    }
    if !rest
        .split_whitespace()
        .any(|token| token.chars().any(char::is_alphanumeric))
    {
        return false;
    }

    if HALLUCINATIONS
        .iter()
        .any(|phrase| lower.starts_with(phrase))
    {
        return false;
    }

    let words: Vec<String> = lower
        .split_whitespace()
        .map(|word| {
            word.trim_matches(|c: char| !c.is_alphanumeric())
                .to_lowercase()
        })
        .filter(|word| !word.is_empty())
        .collect();
    if words.len() >= MIN_REPEATED_WORDS && words.iter().all(|word| *word == words[0]) {
        return false;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ordinary_speech_passes() {
        assert!(is_meaningful_transcript("Bóg jest z nami."));
        assert!(is_meaningful_transcript("Amen."));
    }

    #[test]
    fn markers_and_hallucinations_are_rejected() {
        assert!(!is_meaningful_transcript("[Music]"));
        assert!(!is_meaningful_transcript("Dziękuję za uwagę."));
        assert!(!is_meaningful_transcript("amen amen amen"));
    }
}
