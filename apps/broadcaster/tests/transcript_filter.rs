//! Filtr transkryptu przed tłumaczeniem (issue #670, część B): odrzuca ciszę,
//! znaczniki muzyki, powtórzenia jednego słowa i halucynacje Whispera.

use broadcaster::transcript_filter::is_meaningful_transcript;

#[test]
fn normal_polish_sentences_pass() {
    for text in [
        "Bóg jest z nami.",
        "Pan z wami.",
        "Idźcie w pokoju Chrystusa.",
        "Śpiewajmy: Alleluja!",
        "Pierwsze czytanie z Księgi Psalmów.",
        // Krótkie, prawdziwe odpowiedzi liturgiczne zostają (jedno słowo).
        "Amen.",
        "Alleluja.",
    ] {
        assert!(is_meaningful_transcript(text), "odrzucono: {text}");
    }
}

#[test]
fn empty_whitespace_and_punctuation_are_rejected() {
    for text in ["", "   ", "...", "?!", "…", "♪ ♪"] {
        assert!(!is_meaningful_transcript(text), "przeszło: {text:?}");
    }
}

#[test]
fn music_and_silence_markers_are_rejected() {
    for text in [
        "[music]",
        "[Music]",
        "(music)",
        "[muzyka]",
        "[cisza]",
        "[silence]",
        "♪",
        "♫",
        "[applause]",
        "[BLANK_AUDIO]",
        "[Music] ♪",
    ] {
        assert!(!is_meaningful_transcript(text), "przeszło: {text}");
    }
}

#[test]
fn repeated_single_word_is_rejected() {
    for text in ["amen amen amen amen", "la la la la", "La La La"] {
        assert!(!is_meaningful_transcript(text), "przeszło: {text}");
    }
}

#[test]
fn whisper_hallucinations_are_rejected() {
    for text in [
        "Dziękuję za uwagę.",
        "Napisy wykonane przez Fundację X",
        "Subtitles by the community",
        "Thank you for watching.",
    ] {
        assert!(!is_meaningful_transcript(text), "przeszło: {text}");
    }
}

#[test]
fn two_repetitions_still_pass() {
    // Próg powtórzeń to ≥ 3: podwójne „amen” może być prawdziwą odpowiedzią.
    assert!(is_meaningful_transcript("amen amen"));
}

#[test]
fn real_speech_after_closing_phrase_passes() {
    // Halucynacja to sama fraza; ta sama fraza z dalszą treścią jest mową.
    assert!(is_meaningful_transcript(
        "Dziękuję za uwagę, a teraz zapraszam na procesję."
    ));
}

#[test]
fn sanctus_acclamation_passes() {
    // „Święty, Święty, Święty” to prawdziwa aklamacja (VAD może ją wyciąć osobno).
    assert!(is_meaningful_transcript("Święty, Święty, Święty"));
    assert!(is_meaningful_transcript("Holy, Holy, Holy"));
    assert!(is_meaningful_transcript("Santo, Santo, Santo"));
    assert!(is_meaningful_transcript("Saint ! Saint ! Saint"));
}

#[test]
fn repeated_closing_hallucination_is_rejected() {
    // Whisper na długiej ciszy powtarza tę samą frazę kilka razy.
    for text in [
        "Dziękuję za uwagę. Dziękuję za uwagę.",
        "Thank you for watching! Thank you for watching.",
    ] {
        assert!(!is_meaningful_transcript(text), "przeszło: {text}");
    }
}
