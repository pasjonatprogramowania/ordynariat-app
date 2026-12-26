//! Filtr transkryptu przed tłumaczeniem (issue #670, część B).
//!
//! Śpiew, organy i cisza w kościele dają w STT transkrypty, które nie są mową do
//! przetłumaczenia: znaczniki muzyki, powtórzenia jednego słowa albo halucynacje
//! modelu. Odrzucenie ich przed MT/TTS oszczędza API i chroni lektora przed
//! mówieniem treści, której nikt nie wypowiedział.

/// Typowe halucynacje Whispera na ciszy: cały transkrypt równy frazie
/// (bez wielkości liter i interpunkcji na końcach) — z dalszą treścią to mowa.
pub const HALLUCINATIONS: &[&str] = &["dziękuję za uwagę", "thank you for watching", "choir sings"];

/// Halucynacje-podpisy: zaczynają transkrypt i nigdy nie otwierają mowy w kościele.
pub const HALLUCINATION_PREFIXES: &[&str] = &[
    "napisy wykonane przez",
    "subtitles by",
    "sous-titrage",
    "sous-titres",
];

/// Aklamacje liturgiczne powtarzane trzykrotnie (Sanctus) — nie są szumem.
pub const LITURGICAL_REPEATS: &[&str] = &["święty", "holy", "sanctus", "santo", "saint"];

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

    // Opis dźwięku w nawiasie („[Music]”, „(singing)”) i sama interpunkcja to jeszcze nie mowa.
    let mut brackets = 0_u32;
    let spoken = lower.chars().any(|letter| {
        match letter {
            '(' | '[' => brackets += 1,
            ')' | ']' => brackets = brackets.saturating_sub(1),
            _ => {}
        }
        brackets == 0 && letter.is_alphanumeric()
    });
    // Niedomknięty nawias to raczej urwana mowa niż opis.
    if !spoken && brackets == 0 {
        return false;
    }

    // Cały transkrypt to jedna fraza halucynacji, także powtórzona kilka razy.
    let only_hallucination = lower
        .split(['.', '!', '?', '…'])
        .map(|part| part.trim_matches(|c: char| !c.is_alphanumeric()))
        .filter(|part| !part.is_empty())
        .all(|part| HALLUCINATIONS.contains(&part));
    if only_hallucination
        || HALLUCINATION_PREFIXES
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
    let repeated_noise = words.len() >= MIN_REPEATED_WORDS
        && words.iter().all(|word| *word == words[0])
        && !LITURGICAL_REPEATS.contains(&words[0].as_str());
    !repeated_noise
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

    #[test]
    fn descriptions_of_sounds_are_not_speech() {
        for text in [
            "(singing in foreign language)",
            "[Chant]",
            "CHOIR SINGS",
            "Sous-titrage ST' 501",
            "♪ ♪ (musique) ♪",
        ] {
            assert!(!is_meaningful_transcript(text), "{text}");
        }
        for text in [
            "Amen (tous).",
            "INRI",
            "Dio è con noi.",
            "(Il Signore sia con voi",
        ] {
            assert!(is_meaningful_transcript(text), "{text}");
        }
    }
}
