//! Wspólne rozpoznanie dwóch kolejnych fragmentów mowy (ADR-0136).
//!
//! Fragment jest cięty w połowie zdania, więc samotne słowo bywa źle słyszane („dignes” jako
//! „dînia”). Whisper dostaje dlatego także dźwięk poprzedniego fragmentu, a stąd bierzemy
//! tylko słowa, które doszły.

/// Jaka część słów poprzedniego fragmentu może się różnić po ponownym rozpoznaniu.
/// Powyżej nie wiadomo, gdzie kończy się stary tekst.
const MAX_MISMATCH: f32 = 0.34;

/// Słowa z `combined`, które doszły po `previous`; `None`, gdy nie da się znaleźć granicy
/// albo nic nie doszło.
pub fn new_words(previous: &str, combined: &str) -> Option<String> {
    let old = tokens(previous);
    if old.is_empty() {
        return None;
    }
    let words: Vec<&str> = combined.split_whitespace().collect();
    // Każdy człon pamięta słowo, z którego pochodzi („qu'il” to dwa człony jednego słowa).
    let heard: Vec<(String, usize)> = words
        .iter()
        .enumerate()
        .flat_map(|(index, word)| tokens(word).into_iter().map(move |token| (token, index)))
        .collect();

    // Odległość edycyjna całego starego tekstu od każdego początku nowego.
    let mut row: Vec<usize> = (0..=heard.len()).collect();
    for (i, old_token) in old.iter().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, (token, _)) in heard.iter().enumerate() {
            let replaced = diagonal + usize::from(token != old_token);
            diagonal = row[j + 1];
            row[j + 1] = replaced.min(diagonal + 1).min(row[j] + 1);
        }
    }
    let cost = row.iter().copied().min()?;
    let earliest = row.iter().position(|&other| other == cost)?;
    // Przy remisie późniejsza granica: ostatnie słowo, usłyszane teraz inaczej, nie wraca drugi raz.
    let end = row.iter().rposition(|&other| other == cost)?;
    // Większy rozrzut znaczy, że koniec starego tekstu zniknął: nie wiadomo, co jest nowe.
    if end - earliest > 1 {
        return None;
    }
    if cost as f32 > old.len() as f32 * MAX_MISMATCH {
        return None;
    }
    let first_new = end.checked_sub(1).map_or(0, |last| heard[last].1 + 1);
    let rest = words[first_new..].join(" ");
    (!tokens(&rest).is_empty()).then_some(rest)
}

/// Człony tekstu małymi literami, bez interpunkcji i apostrofów.
fn tokens(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|token| !token.is_empty())
        .map(str::to_string)
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn returns_only_the_words_after_the_previous_fragment() {
        assert_eq!(
            new_words(
                "A garantir à chacun des conditions d'existence",
                "à garantir à chacun des conditions d’existence dignes."
            )
            .as_deref(),
            Some("dignes.")
        );
    }

    #[test]
    fn a_word_heard_differently_the_second_time_is_not_repeated() {
        assert_eq!(
            new_words(
                "Dieu décide d'intervenir dans l'histoire, dans la salle connue.",
                "Dieu décide d'intervenir dans l'histoire, dans la salle commune. Comment ne pas penser"
            )
            .as_deref(),
            Some("Comment ne pas penser")
        );
    }

    #[test]
    fn an_elided_word_is_never_cut_in_half() {
        assert_eq!(
            new_words("la paix aux hommes", "la paix aux hommes qu'il aime.").as_deref(),
            Some("qu'il aime.")
        );
    }

    #[test]
    fn gives_up_when_the_boundary_is_uncertain_or_nothing_is_new() {
        let previous = "Aujourd'hui vous aimez un Sauveur";
        assert_eq!(new_words(previous, "Il fait nuit dans les champs"), None);
        assert_eq!(new_words(previous, previous), None);
        // Koniec poprzedniego tekstu był zmyślony, więc nie zabieramy za niego nowych słów.
        assert_eq!(
            new_words(
                "Le Seigneur soit avec vous tous. Merci à tous.",
                "Le Seigneur soit avec vous tous. Ne craignez pas la lumière de Noël."
            ),
            None
        );
        assert_eq!(new_words(previous, ""), None);
        assert_eq!(new_words("", "Frères et sœurs"), None);
        assert_eq!(new_words("♪ …", "Frères et sœurs"), None);
    }
}
