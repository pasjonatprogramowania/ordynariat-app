//! Słowniczek liturgiczny dla lokalnego tłumacza (ADR-0130).
//!
//! Do modelu idą tylko zwroty, które padły w wypowiedzi: małe modele gubią się
//! w długich listach.

use std::sync::LazyLock;

static FR_PL: LazyLock<Vec<(&str, &str)>> = LazyLock::new(|| {
    let mut terms: Vec<(&str, &str)> = include_str!("../data/glossary-fr-pl.tsv")
        .lines()
        .filter(|line| !line.starts_with('#'))
        .filter_map(|line| line.split_once('\t'))
        .collect();
    // Najdłuższe najpierw: „couché dans une mangeoire” ma wygrać z „une mangeoire”.
    terms.sort_by_key(|(source, _)| std::cmp::Reverse(source.chars().count()));
    terms
});

/// Zwroty ze słowniczka obecne w wypowiedzi, w kolejności od najdłuższego.
///
/// Zwrot zawarty w już znalezionym dłuższym jest pomijany. Dla innej pary języków niż
/// francuski → polski lista jest pusta.
pub fn matching_terms(text: &str, source: &str, target: &str) -> Vec<(&'static str, &'static str)> {
    if !is_language(source, "fr") || !is_language(target, "pl") {
        return Vec::new();
    }
    let mut rest = normalize(text);
    let mut found = Vec::new();
    for (phrase, translation) in FR_PL.iter() {
        let needle = normalize(phrase);
        if rest.contains(&needle) {
            // Dwie spacje rozdzielają resztę, żeby nie skleić zwrotu z sąsiednich słów.
            rest = rest.replace(&needle, "  ");
            found.push((*phrase, *translation));
        }
    }
    found
}

pub(crate) fn is_language(tag: &str, code: &str) -> bool {
    tag.split(['-', '_'])
        .next()
        .is_some_and(|primary| primary.eq_ignore_ascii_case(code))
}

/// Małe litery, bez znaków przestankowych, ze spacją na obu końcach (granice słów).
pub(crate) fn normalize(text: &str) -> String {
    let words: String = text
        .to_lowercase()
        .replace('œ', "oe")
        .replace('æ', "ae")
        .chars()
        .map(|letter| {
            if letter.is_alphanumeric() {
                letter
            } else {
                ' '
            }
        })
        .collect();
    let joined = words.split_whitespace().collect::<Vec<_>>().join(" ");
    format!(" {joined} ")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn polish(text: &str) -> Vec<&'static str> {
        matching_terms(text, "fr", "pl")
            .into_iter()
            .map(|(_, translation)| translation)
            .collect()
    }

    #[test]
    fn gospel_phrase_gets_the_church_wording() {
        assert_eq!(
            polish("car il n'y avait pas de place pour eux dans la salle commune."),
            ["gospodzie"]
        );
    }

    #[test]
    fn longer_phrase_hides_the_shorter_one_inside_it() {
        assert_eq!(
            polish("Vous trouverez un nouveau-né emmailloté et couché dans une mangeoire."),
            ["leżące w żłobie", "owinięte w pieluszki"]
        );
    }

    #[test]
    fn matches_whole_words_regardless_of_case_apostrophe_and_ligature() {
        assert_eq!(polish("L’Agneau de Dieu"), ["Baranek Boży"]);
        assert_eq!(polish("Élevons notre coeur."), ["w górę serca"]);
        assert!(polish("Les autels et la crècherie").is_empty());
    }

    #[test]
    fn words_with_a_second_meaning_are_left_to_the_model() {
        for text in [
            "Rassemblement dans l'enceinte du sanctuaire.",
            "La Nativité de la Vierge Marie.",
            "Cette parole du Seigneur nous invite à la joie.",
        ] {
            assert!(polish(text).is_empty(), "{text}");
        }
        assert_eq!(
            polish("Marie, qui était enceinte"),
            ["która była brzemienna"]
        );
    }

    /// Bez słowniczka oba modele mówiły „Wykład z Księgi…” (ADR-0142).
    #[test]
    fn readings_are_announced_with_church_words() {
        for (text, expected) in [
            ("Lecture du livre du prophète Isaïe.", "Czytanie z Księgi"),
            (
                "Lecture de la lettre de saint Paul, apôtre à Tite.",
                "Czytanie z Listu",
            ),
            (
                "Lecture de la première lettre de saint Jean",
                "Czytanie z Pierwszego Listu",
            ),
            (
                "Lecture des Actes des Apôtres",
                "Czytanie z Dziejów Apostolskich",
            ),
            (
                "Évangile de Jésus-Christ selon saint Luc",
                "Słowa Ewangelii według świętego",
            ),
        ] {
            let terms = matching_terms(text, "fr", "pl");
            assert_eq!(terms.len(), 1, "{text}: {terms:?}");
            assert_eq!(terms[0].1, expected, "{text}");
        }
    }

    #[test]
    fn other_language_pairs_have_no_glossary() {
        assert!(matching_terms("une mangeoire", "fr", "en").is_empty());
        assert!(matching_terms("une mangeoire", "it", "pl").is_empty());
        assert_eq!(matching_terms("une mangeoire", "fr-FR", "pl-PL").len(), 1);
    }

    #[test]
    fn file_has_no_broken_or_repeated_rows() {
        let rows: Vec<&str> = include_str!("../data/glossary-fr-pl.tsv")
            .lines()
            .filter(|line| !line.starts_with('#'))
            .collect();
        assert_eq!(rows.len(), FR_PL.len(), "wiersz bez tabulatora");
        let mut keys: Vec<String> = FR_PL.iter().map(|(source, _)| normalize(source)).collect();
        assert!(FR_PL.iter().all(|(source, target)| {
            !source.trim().is_empty() && !target.trim().is_empty() && !target.contains('\t')
        }));
        keys.sort();
        keys.dedup();
        assert_eq!(keys.len(), FR_PL.len(), "powtórzony zwrot");
    }
}
