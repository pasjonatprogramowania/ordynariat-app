//! Stałe części mszy z oficjalnym polskim tekstem zamiast tłumaczenia modelu (ADR-0137).
//!
//! Rozpoznany fragment dopasowujemy do ciągu słów modlitwy i oddajemy polskie wiersze, które
//! obejmuje. Czego nie da się dopasować, tłumaczy model.

use crate::glossary::{is_language, normalize};
use std::sync::LazyLock;

/// Jaka część słów fragmentu może się różnić od modlitwy.
const MAX_MISMATCH: f32 = 0.3;

/// Krótszy fragment bez ciągu dalszego musi co do słowa być całym wierszem modlitwy:
/// „les péchés du monde” pada też w kazaniu.
const MIN_LOOSE_WORDS: usize = 6;

struct Line {
    /// Pozycje pierwszego słowa wiersza i pierwszego słowa po nim.
    start: usize,
    end: usize,
    polish: &'static str,
}

#[derive(Default)]
struct Prayer {
    words: Vec<String>,
    lines: Vec<Line>,
}

static MASS: LazyLock<Vec<Prayer>> = LazyLock::new(|| {
    let mut prayers: Vec<Prayer> = Vec::new();
    for line in include_str!("../data/mass-fr-pl.tsv").lines() {
        if line.starts_with("## ") {
            prayers.push(Prayer::default());
        } else if let (false, Some((french, polish)), Some(prayer)) = (
            line.starts_with('#'),
            line.split_once('\t'),
            prayers.last_mut(),
        ) {
            let start = prayer.words.len();
            prayer.words.extend(tokens(french));
            prayer.lines.push(Line {
                start,
                end: prayer.words.len(),
                polish,
            });
        }
    }
    prayers
});

fn tokens(text: &str) -> Vec<String> {
    normalize(text)
        .split_whitespace()
        .map(str::to_string)
        .collect()
}

/// Gdzie skończył się poprzedni dopasowany fragment.
#[derive(Clone, Copy)]
struct Place {
    prayer: usize,
    /// Pierwsze słowo po fragmencie.
    word: usize,
    /// Pierwszy wiersz, którego jeszcze nie powiedzieliśmy.
    line: usize,
}

/// Rozpoznaje stałe części mszy we fragmentach podawanych po kolei.
#[derive(Default)]
pub struct FixedTexts {
    place: Option<Place>,
}

struct Match {
    prayer: usize,
    start: usize,
    end: usize,
    cost: usize,
    continues: bool,
}

impl FixedTexts {
    /// Oficjalny polski tekst fragmentu; `None`, gdy to nie jest stała część mszy.
    ///
    /// Pusty tekst znaczy, że wiersz padł już przy poprzednim fragmencie.
    pub fn translate(&mut self, text: &str, from: &str, to: &str) -> Option<String> {
        let place = self.place.take();
        if !is_language(from, "fr") || !is_language(to, "pl") {
            return None;
        }
        let words = tokens(text);
        let found = find(&words, place)?;
        let lines = &MASS[found.prayer].lines;
        let first = match place {
            Some(place) if found.continues => place.line,
            _ => 0,
        };
        let covered = |line: &Line| {
            found
                .end
                .min(line.end)
                .saturating_sub(found.start.max(line.start))
        };
        // Jedno słowo z następnego wiersza to jeszcze nie powód, żeby go mówić.
        let mut spoken: Vec<usize> = (first..lines.len())
            .filter(|&index| covered(&lines[index]) * 3 > lines[index].end - lines[index].start)
            .collect();
        if spoken.is_empty() {
            spoken.extend((first..lines.len()).find(|&index| covered(&lines[index]) > 0));
        }
        self.place = Some(Place {
            prayer: found.prayer,
            word: found.end,
            line: spoken.last().map_or(first, |last| last + 1),
        });
        Some(
            spoken
                .iter()
                .map(|&index| lines[index].polish)
                .collect::<Vec<_>>()
                .join(" "),
        )
    }
}

/// Najlepsze dopasowanie; przy tym samym koszcie wygrywa dalszy ciąg poprzedniego fragmentu.
fn find(words: &[String], place: Option<Place>) -> Option<Match> {
    if words.is_empty() {
        return None;
    }
    let mut best: Option<Match> = None;
    for (index, prayer) in MASS.iter().enumerate() {
        let next = place
            .filter(|place| place.prayer == index)
            .map(|place| place.word);
        for (start, end, cost) in spans(words, &prayer.words) {
            // Słowo na styku fragmentów bywa rozpoznane dwa razy albo wcale.
            let continues = next.is_some_and(|word| start.abs_diff(word) <= 1);
            let whole_lines = prayer.lines.iter().any(|line| line.start == start)
                && prayer.lines.iter().any(|line| line.end == end);
            let allowed = if continues || words.len() >= MIN_LOOSE_WORDS {
                (words.len() as f32 * MAX_MISMATCH) as usize
            } else if whole_lines {
                0
            } else {
                continue;
            };
            let better = best
                .as_ref()
                .is_none_or(|best| (cost, !continues) < (best.cost, !best.continues));
            if cost <= allowed && better {
                best = Some(Match {
                    prayer: index,
                    start,
                    end,
                    cost,
                    continues,
                });
            }
        }
    }
    best
}

/// Dla każdego końca w modlitwie: najtańszy ciąg słów `(początek, koniec, różnice)`.
fn spans(words: &[String], prayer: &[String]) -> Vec<(usize, usize, usize)> {
    // Komórka: (różnice, początek ciągu); przy remisie dłuższy ciąg.
    let mut row: Vec<(usize, usize)> = (0..=prayer.len()).map(|start| (0, start)).collect();
    for word in words {
        let mut diagonal = row[0];
        row[0].0 += 1;
        for (j, expected) in prayer.iter().enumerate() {
            let replaced = (diagonal.0 + usize::from(word != expected), diagonal.1);
            diagonal = row[j + 1];
            row[j + 1] = replaced
                .min((diagonal.0 + 1, diagonal.1))
                .min((row[j].0 + 1, row[j].1));
        }
    }
    row.into_iter()
        .enumerate()
        .filter(|&(end, (_, start))| end > start)
        .map(|(end, (cost, start))| (start, end, cost))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn say(fragments: &[&str]) -> Vec<Option<String>> {
        let mut texts = FixedTexts::default();
        fragments
            .iter()
            .map(|fragment| texts.translate(fragment, "fr", "pl"))
            .collect()
    }

    fn joined(fragments: &[&str]) -> String {
        say(fragments)
            .into_iter()
            .map(|text| text.expect("stała część mszy"))
            .filter(|text| !text.is_empty())
            .collect::<Vec<_>>()
            .join(" ")
    }

    #[test]
    fn every_line_has_both_languages() {
        for (index, line) in include_str!("../data/mass-fr-pl.tsv").lines().enumerate() {
            let parts: Vec<&str> = line.split('\t').collect();
            assert!(
                line.starts_with('#') || (parts.len() == 2 && parts.iter().all(|p| !p.is_empty())),
                "wiersz {}",
                index + 1
            );
        }
        assert!(MASS.iter().all(|prayer| !prayer.lines.is_empty()));
    }

    #[test]
    fn a_misheard_prayer_still_gets_the_official_words() {
        assert_eq!(
            say(&["Prenez et mangez-en tous, ceci est mon corps livrer pour vous."]),
            [Some(
                "Bierzcie i jedzcie z tego wszyscy: to jest bowiem Ciało moje, które za was będzie wydane."
                    .to_string()
            )]
        );
    }

    #[test]
    fn cutting_a_prayer_anywhere_loses_and_repeats_nothing() {
        for prayer in MASS.iter() {
            let whole = prayer
                .lines
                .iter()
                .map(|line| line.polish)
                .collect::<Vec<_>>()
                .join(" ");
            if prayer.words.len() < 2 * MIN_LOOSE_WORDS {
                continue;
            }
            for cut in MIN_LOOSE_WORDS..prayer.words.len() {
                let (before, after) = prayer.words.split_at(cut);
                assert_eq!(
                    joined(&[&before.join(" "), &after.join(" ")]),
                    whole,
                    "{cut}"
                );
            }
        }
    }

    #[test]
    fn a_repeated_call_is_said_again() {
        let call = "Seigneur, prends pitié.";
        assert_eq!(
            say(&[call, call]),
            vec![Some("Panie, zmiłuj się nad nami.".to_string()); 2]
        );
    }

    #[test]
    fn a_sermon_that_quotes_a_few_words_goes_to_the_model() {
        assert_eq!(
            say(&[
                "les péchés du monde",
                "Le Seigneur est avec nous.",
                "La paix du Seigneur",
                "Dieu le Père a tant aimé le monde qu'il a donné son Fils unique.",
                "et paix sur la terre à tous les peuples blessés par la guerre",
                "",
            ]),
            vec![None; 6]
        );
    }

    #[test]
    fn a_short_ending_belongs_to_the_prayer_only_right_after_it() {
        let ending = "règne vienne";
        assert_eq!(say(&[ending]), [None]);
        assert_eq!(
            joined(&[
                "Notre Père, qui es aux cieux, que ton nom soit sanctifié, que ton",
                ending
            ]),
            "Ojcze nasz, któryś jest w niebie, święć się imię Twoje, przyjdź królestwo Twoje,"
        );
        assert_eq!(
            say(&[
                "Notre Père, qui es aux cieux, que ton nom soit sanctifié, que ton",
                "Mes amis",
                ending
            ])[1..],
            [None, None]
        );
    }

    #[test]
    fn other_languages_are_left_to_the_model() {
        let mut texts = FixedTexts::default();
        assert_eq!(texts.translate("Et avec votre esprit.", "fr", "en"), None);
        assert_eq!(texts.translate("Et avec votre esprit.", "it", "pl"), None);
        assert!(
            texts
                .translate("Et avec votre esprit.", "fr-FR", "pl-PL")
                .is_some()
        );
    }
}
