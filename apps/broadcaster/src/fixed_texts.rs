//! Stałe części mszy z oficjalnym polskim tekstem zamiast tłumaczenia modelu (ADR-0137, ADR-0149).
//!
//! Rozpoznany fragment dopasowujemy do ciągu słów modlitwy i oddajemy polskie wiersze, które
//! obejmuje. Czego nie da się dopasować, tłumaczy model.

use crate::glossary::{is_language, normalize};
use crate::pipeline::{EngineError, Translator};
use std::sync::LazyLock;
use std::time::{Duration, Instant};

/// Jaka część słów może się różnić, gdy fragment jest dalszym ciągiem modlitwy.
const MISMATCH_INSIDE: f32 = 0.3;

/// Na ile słów przypada jedna dozwolona różnica, gdy nie wiemy jeszcze, że trwa modlitwa.
const WORDS_PER_MISMATCH: usize = 8;

/// Krótszy fragment bez ciągu dalszego musi co do słowa być całym wierszem modlitwy:
/// „les péchés du monde” pada też w kazaniu.
const MIN_LOOSE_WORDS: usize = 6;

/// W dłuższych modlitwach krótki fragment rozpoznajemy tylko na początku: „le Fils unique
/// de Dieu” to także zwykłe słowa kazania.
const DIALOGUE_LINES: usize = 6;

/// Po dłuższej przerwie fragment nie jest dalszym ciągiem modlitwy.
const CONTINUE_WITHIN: Duration = Duration::from_secs(15);

/// Ile słów długiej modlitwy może przepaść przed fragmentem, który ją podejmuje (ADR-0149).
const SKIPPED_WORDS: usize = 8;

/// To samo, gdy poprzedni fragment nie pasował i przepadł cały.
const SKIPPED_WORDS_LOST: usize = 24;

/// Najdłuższa źle usłyszana końcówka wiersza („le Père de Lucie”).
const MAX_TAIL_WORDS: usize = 4;

const NEGATIONS: [&str; 6] = ["ne", "n", "pas", "jamais", "rien", "non"];

/// Słowa ustanowienia (ADR-0141): wezwanie i rdzeń.
const INSTITUTION: [(&str, &str); 2] = [
    ("prenez et mangez en tous", "ceci est mon corps"),
    (
        "prenez et buvez en tous car",
        "ceci est la coupe de mon sang",
    ),
];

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

/// Ten sam układ dla każdego języka. Język wykryty przez Whispera nie zawęża szukania:
/// łacinę podpisuje on jako włoski, hiszpański albo angielski (ADR-0145).
const TEXTS: [&str; 3] = [
    include_str!("../data/mass-fr-pl.tsv"),
    include_str!("../data/mass-it-pl.tsv"),
    include_str!("../data/mass-la-pl.tsv"),
];

static MASS: LazyLock<Vec<Prayer>> = LazyLock::new(|| {
    let mut prayers: Vec<Prayer> = Vec::new();
    for line in TEXTS.iter().flat_map(|text| text.lines()) {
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
        // Whisper często pomija „ô” w „Ô Christ, prends pitié”.
        .filter(|word| *word != "ô")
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
    at: Instant,
    /// Ostatni fragment nie pasował; następny musi wyraźnie podjąć modlitwę (ADR-0149).
    lost: bool,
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
    /// Zapomina miejsce w modlitwie, np. po pauzie transmisji.
    pub fn reset(&mut self) {
        self.place = None;
    }

    /// Oficjalny polski tekst fragmentu; `None`, gdy to nie jest stała część mszy.
    ///
    /// Pusty tekst znaczy, że wiersz padł już przy poprzednim fragmencie.
    pub fn translate(&mut self, text: &str, to: &str, now: Instant) -> Option<String> {
        let place = self
            .place
            .take()
            .filter(|place| now.saturating_duration_since(place.at) <= CONTINUE_WITHIN);
        if !is_language(to, "pl") {
            return None;
        }
        if tokens(text).is_empty() {
            self.place = place;
            return None;
        }
        let interrupted = place;
        let place = place.filter(|place| !place.lost);
        // Zdanie po zdaniu: „Seigneur, prends pitié.” powtarza kapłan i lud w jednym fragmencie.
        let mut reached = place;
        let sentences: Option<Vec<String>> = text
            .split_inclusive(['.', '!', '?'])
            .map(tokens)
            .filter(|words| !words.is_empty())
            .map(|words| {
                let (polish, after) = say(&words, reached, now)?;
                reached = Some(after);
                Some(polish)
            })
            .collect();
        let polish = match sentences {
            Some(sentences) if !sentences.is_empty() => join(sentences),
            _ => {
                let words = tokens(text);
                let found = say(&words, place, now)
                    .or_else(|| say(&institution(&words, place)?, place, now))
                    .or_else(|| resume(&words, interrupted?, now));
                let Some((polish, after)) = found else {
                    self.place = place
                        .filter(|place| is_long(&MASS[place.prayer]))
                        .map(|place| Place {
                            at: now,
                            lost: true,
                            ..place
                        });
                    return None;
                };
                reached = Some(after);
                polish
            }
        };
        self.place = reached;
        Some(polish)
    }
}

fn join(texts: Vec<String>) -> String {
    texts
        .into_iter()
        .filter(|text| !text.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

/// Fragment słów ustanowienia z poprawionymi przesłyszeniami obok rdzenia (ADR-0141).
fn institution(words: &[String], place: Option<Place>) -> Option<Vec<String>> {
    INSTITUTION.iter().find_map(|(invitation, core)| {
        let [invitation, core] = [invitation, core].map(|text| tokens(text));
        let prayer = MASS
            .iter()
            .position(|prayer| prayer.words.starts_with(&invitation))?;
        let rest = &MASS[prayer].words[invitation.len() + core.len()..];
        let next = place
            .filter(|place| place.prayer == prayer)
            .map(|place| place.word);
        // „mangez” albo „buvez”; jedno słowo zapasu na to, które Whisper dopisał.
        let invites = |heard: &[String]| {
            heard.contains(&invitation[2]) && heard.len() <= invitation.len() + 1 && !denies(heard)
        };

        let Some(at) = words.windows(core.len()).position(|heard| heard == core) else {
            if invites(words) && words.ends_with(&invitation[3..5]) {
                return Some(invitation[..5].to_vec());
            }
            // Osobny fragment to może być już co innego, a krótkie „le” i „de” pasują do wszystkiego.
            let long = words.iter().filter(|word| word.len() > 3).count();
            let alike = words
                .iter()
                .zip(rest)
                .filter(|(heard, expected)| heard.len() > 3 && sounds_like(heard, expected))
                .count();
            let ends = next == Some(invitation.len() + core.len())
                && sounds_like(words.first()?, rest.first()?)
                && alike > 0
                && alike * 2 >= long;
            return ends.then(|| ending(words, rest)).flatten();
        };
        let (before, tail) = (&words[..at], &words[at + core.len()..]);
        // „car” bywa dopiero w tym fragmencie.
        let invited = next.is_some_and(|word| (5..=invitation.len()).contains(&word));
        if !invites(before) && !(invited && before.len() <= 1 && !denies(before)) {
            return None;
        }
        let invitation = if invited { Vec::new() } else { invitation };
        let tail = ending(tail, rest).unwrap_or_else(|| tail.to_vec());
        Some([invitation, core, tail].concat())
    })
}

/// Słowa modlitwy, które kapłan powiedział po rdzeniu; `None`, gdy to coś innego.
fn ending(tail: &[String], rest: &[String]) -> Option<Vec<String>> {
    if tail.is_empty() {
        return Some(Vec::new());
    }
    if denies(tail) {
        return None;
    }
    // Nad chlebem zostają trzy słowa („livré pour vous”), więc krótki koniec to one.
    if rest.len() <= 3 && tail.len() <= rest.len() + 1 {
        return Some(rest.to_vec());
    }
    let alike = tail
        .iter()
        .zip(rest)
        .filter(|(heard, expected)| sounds_like(heard, expected))
        .count();
    (tail.len() <= rest.len() && alike * 2 >= tail.len()).then(|| rest[..tail.len()].to_vec())
}

fn denies(words: &[String]) -> bool {
    negations(words) > 0
}

/// Polski tekst słów i miejsce, w którym się skończyły.
fn say(words: &[String], place: Option<Place>, now: Instant) -> Option<(String, Place)> {
    let mut answers = find(words, place).into_iter().map(|found| {
        let answer = lines_of(&found, place, now);
        (found, answer)
    });
    let (found, answer) = answers.next()?;
    // Równie dobre, a inne teksty („selon saint…” bez imienia) zostawiamy modelowi.
    let ambiguous = (found.cost > 0 || words.len() >= MIN_LOOSE_WORDS)
        && answers.any(|(_, (polish, _))| polish != answer.0);
    (!ambiguous).then_some(answer)
}

fn lines_of(found: &Match, place: Option<Place>, now: Instant) -> (String, Place) {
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
    let after = Place {
        prayer: found.prayer,
        word: found.end,
        line: spoken.last().map_or(first, |last| last + 1),
        at: now,
        lost: false,
    };
    let polish = spoken
        .iter()
        .map(|&index| lines[index].polish.to_string())
        .collect();
    (join(polish), after)
}

fn is_long(prayer: &Prayer) -> bool {
    prayer.lines.len() > DIALOGUE_LINES
}

/// Dalszy ciąg długiej modlitwy mimo obcych słów w środku (ADR-0149).
fn resume(words: &[String], place: Place, now: Instant) -> Option<(String, Place)> {
    let prayer = &MASS[place.prayer];
    if !is_long(prayer) || (place.lost && words.len() < MIN_LOOSE_WORDS) {
        return None;
    }
    let skipped = if place.lost {
        SKIPPED_WORDS_LOST
    } else if words.len() >= MIN_LOOSE_WORDS {
        SKIPPED_WORDS
    } else {
        1
    };
    let found = |start, end, cost| Match {
        prayer: place.prayer,
        start,
        end,
        cost,
        continues: true,
    };
    let rest = &prayer.words[place.word..];
    if let Some(line) = prayer.lines.iter().find(|line| line.end > place.word)
        && line.start < place.word
        && !place.lost
        && (3..=MAX_TAIL_WORDS.min(line.end - place.word)).contains(&words.len())
        && words[..2] == rest[..2]
        && !denies(words)
    {
        // Źle usłyszany koniec zaczętego wiersza: „le Père de Lucie”.
        return Some(lines_of(&found(place.word, line.end, 0), Some(place), now));
    }
    // Słowo na styku fragmentów bywa rozpoznane dwa razy.
    let (cost, start, end) = spans(words, &prayer.words)
        .into_iter()
        .filter(|(start, ..)| (place.word..=place.word + skipped + 1).contains(&(start + 1)))
        .map(|(start, end, cost)| (cost, start, end))
        .min()?;
    let expected = &prayer.words[start..end];
    // Obce słowa na brzegach to już wypowiedź kapłana, a nie przesłyszenie.
    let begins = words
        .iter()
        .take(2)
        .any(|word| expected.iter().take(2).any(|expected| expected == word));
    let whole = prayer.lines.iter().any(|line| line.end == end);
    let ends = words.last() == expected.last()
        && (whole || words.iter().rev().nth(1) == expected.iter().rev().nth(1));
    let fits = cost <= (words.len() as f32 * MISMATCH_INSIDE) as usize
        && words.len() <= expected.len() + 1
        && begins
        && ends
        && negations(words) == negations(expected);
    fits.then(|| lines_of(&found(start, end, cost), Some(place), now))
}

/// Najlepsze dopasowania, po jednym z modlitwy; dalszy ciąg poprzedniego fragmentu wygrywa sam.
fn find(words: &[String], place: Option<Place>) -> Vec<Match> {
    let mut best: Vec<Match> = Vec::new();
    for (index, prayer) in MASS.iter().enumerate() {
        let next = place
            .filter(|place| place.prayer == index)
            .map(|place| place.word);
        for (start, end, cost) in spans(words, &prayer.words) {
            // Słowo na styku fragmentów bywa rozpoznane dwa razy albo wcale.
            let continues = next.is_some_and(|word| {
                start == word || start == word + 1 || (start + 1 == word && words.len() > 1)
            });
            let allowed = if continues {
                (words.len() as f32 * MISMATCH_INSIDE) as usize
            } else if words.len() >= MIN_LOOSE_WORDS {
                // Jedno opuszczone słowo wolno zawsze.
                (words.len() / WORDS_PER_MISMATCH).max(1)
            } else if is_whole_lines(prayer, start, end) {
                0
            } else {
                continue;
            };
            let key = (cost, !continues);
            let old = best.first().map(|best| (best.cost, !best.continues));
            if cost > allowed
                || old.is_some_and(|old| {
                    key > old
                        || (key == old
                            && (continues || best.last().is_some_and(|last| last.prayer == index)))
                })
                || !is_faithful(words, &prayer.words[start..end])
            {
                continue;
            }
            if old != Some(key) {
                best.clear();
            }
            best.push(Match {
                prayer: index,
                start,
                end,
                cost,
                continues,
            });
        }
    }
    best
}

fn is_whole_lines(prayer: &Prayer, start: usize, end: usize) -> bool {
    (start == 0 || !is_long(prayer))
        && prayer.lines.iter().any(|line| line.start == start)
        && prayer.lines.iter().any(|line| line.end == end)
}

fn negations(words: &[String]) -> usize {
    words
        .iter()
        .filter(|word| NEGATIONS.contains(&word.as_str()))
        .count()
}

/// Czy fragment nie mówi nic ponad modlitwę: każde jego słowo stoi w niej w tej samej
/// kolejności, najwyżej źle usłyszane, a przeczeń jest tyle samo.
fn is_faithful(words: &[String], prayer: &[String]) -> bool {
    let mut expected = prayer.iter();
    negations(words) == negations(prayer)
        && words
            .iter()
            .all(|word| expected.any(|expected| sounds_like(word, expected)))
}

/// „livrer” to źle usłyszane „livré”, ale „croix” to już nie „foi”.
fn sounds_like(heard: &str, expected: &str) -> bool {
    let expected: Vec<char> = expected.chars().collect();
    let mut row: Vec<usize> = (0..=expected.len()).collect();
    for (i, letter) in heard.chars().enumerate() {
        let mut diagonal = row[0];
        row[0] = i + 1;
        for (j, other) in expected.iter().enumerate() {
            let replaced = diagonal + usize::from(letter != *other);
            diagonal = row[j + 1];
            row[j + 1] = replaced.min(diagonal + 1).min(row[j] + 1);
        }
    }
    row[expected.len()] * 2 <= expected.len().max(heard.chars().count())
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

/// Tłumacz, który zwraca oficjalny polski tekst stałych części mszy (FR/IT/LA → PL)
/// bez pytania modelu sieciowego (ADR-0137, ADR-0152).
pub struct FixedTextsTranslator<T> {
    inner: T,
    fixed: FixedTexts,
}

impl<T> FixedTextsTranslator<T> {
    /// Owija istniejący tłumacz dopasowaniem stałych części mszy.
    pub fn new(inner: T) -> Self {
        Self {
            inner,
            fixed: FixedTexts::default(),
        }
    }
}

impl<T: Translator> Translator for FixedTextsTranslator<T> {
    fn translate(&mut self, text: &str, from: &str, to: &str) -> Result<String, EngineError> {
        self.fixed.reset();
        if let Some(official) = self.fixed.translate(text, to, Instant::now()) {
            return Ok(official);
        }
        self.inner.translate(text, from, to)
    }

    fn translate_with_context(
        &mut self,
        text: &str,
        from: &str,
        to: &str,
        previous: &[String],
    ) -> Result<String, EngineError> {
        if previous.is_empty() {
            self.fixed.reset();
        }
        if let Some(official) = self.fixed.translate(text, to, Instant::now()) {
            return Ok(official);
        }
        self.inner.translate_with_context(text, from, to, previous)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn say(fragments: &[&str]) -> Vec<Option<String>> {
        let mut texts = FixedTexts::default();
        let now = Instant::now();
        fragments
            .iter()
            .map(|fragment| texts.translate(fragment, "pl", now))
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
        for (file, text) in TEXTS.iter().enumerate() {
            for (index, line) in text.lines().enumerate() {
                let parts: Vec<&str> = line.split('\t').collect();
                assert!(
                    line.starts_with('#')
                        || (parts.len() == 2 && parts.iter().all(|p| !p.is_empty())),
                    "plik {file}, wiersz {}",
                    index + 1
                );
            }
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
    fn misheard_words_of_institution_are_still_said_in_full() {
        let bread = "Bierzcie i jedzcie z tego wszyscy: to jest bowiem Ciało moje, które za was będzie wydane.";
        // Dokładny zapis z próby generalnej (#884).
        for heard in [
            &["et mangez-en tous,  ceci est mon corps,  libre et paix."][..],
            &[
                "Prenez et mangez-en tous,",
                "ceci est mon corps, libre et paix.",
            ],
            &["et mangez-en tous, ceci est mon corps,", "libre et paix."],
            &["et mangez-en tous,", "ceci est mon corps, libre et paix."],
            &[
                "Prenez et mangez-en tous,",
                "mangez-en tous, ceci est mon corps, libre et paix.",
            ],
        ] {
            assert_eq!(joined(heard), bread, "{heard:?}");
        }
        assert_eq!(
            joined(&["\"Prennez-les et buvez-en tous, car ceci est la coupe de mon sang,"]),
            "Bierzcie i pijcie z niego wszyscy: to jest bowiem kielich Krwi mojej"
        );
        let cup = "Bierzcie i pijcie z niego wszyscy: to jest bowiem kielich Krwi mojej \
                   nowego i wiecznego przymierza,";
        for heard in [
            &[
                "Prennez-les et buvez-en tous, car ceci est la coupe de mon sang, \
               le son de la lance nouvelle est éternelle",
            ][..],
            &[
                "Prenez et buvez-en tous, car",
                "ceci est la coupe de mon sang, les gens",
                "de l'Alliance nouvelle et éternelle,",
            ],
            &[
                "Prenez et buvez-en tous,",
                "car ceci est la coupe de mon sang, les gens",
                "de l'Alliance nouvelle et éternelle,",
            ],
        ] {
            assert_eq!(joined(heard), cup, "{heard:?}");
        }
    }

    #[test]
    fn nothing_said_after_the_words_of_institution_is_lost() {
        let bread = "Prenez et mangez-en tous, ceci est mon corps.";
        for own in ["Jésus se donne.", "Mes frères et sœurs"] {
            assert_eq!(say(&[bread, own])[1], None, "{own}");
        }
        let cup = "Prenez et buvez-en tous, car ceci est la coupe de mon sang.";
        for own in ["Les fidèles se lèvent.", "Le prêtre élève le calice."] {
            assert_eq!(say(&[cup, own])[1], None, "{own}");
        }
        assert_eq!(
            say(&[
                "Prenez et buvez-en tous, car ceci est la coupe de mon sang, \
                 voilà ce que Jésus nous dit ce soir"
            ]),
            [None]
        );
    }

    #[test]
    fn a_sermon_about_the_body_of_christ_goes_to_the_model() {
        assert_eq!(
            say(&[
                "ceci est mon corps, libre et paix",
                "Quand Jésus dit ceci est mon corps, il se donne.",
                "Prenez et mangez, ceci est mon corps, et chacun de nous est invité",
                "Prenez et mangez, ceci est mon corps, n'est pas un symbole",
                "Prenez et mangez, ceci est son corps, livré",
                "Vous ne mangez pas, ceci est mon corps",
            ]),
            vec![None; 6]
        );
    }

    #[test]
    fn one_word_that_was_not_heard_does_not_matter() {
        assert_eq!(
            joined(&["Par lui, avec lui, en lui."]),
            "Przez Chrystusa, z Chrystusem i w Chrystusie,"
        );
    }

    /// Dokładny zapis Składu Apostolskiego z próby 2026-12-27 (ADR-0149).
    const MISHEARD_CREED: [&str; 12] = [
        "Je crois en Dieu, le Père Tout-Puissant.",
        "Celle de la terre, et en Jésus-Christ, son Fils unique, notre Seigneur.",
        "qui a été conçu du Saint-Esprit et né de la terre de Marie.",
        "a souffert sous constilat, a été crucifié, est mort, a été enseveli.",
        "est descendu aux enfers. Le troisième jour, ressuscité les morts,",
        "est monté aussi, est assis à la gloite de Dieu.",
        "le Père de Lucie.",
        "d'où il viendra jusqu'à les vivants et les morts.",
        "Je croise l'Esprit Saint à la Sainte Église catholique.",
        "à la communion des saints, à la réunition des péchés.",
        "à la résurrection de la chambre.",
        "à la vie éternelle.",
    ];

    const CREED: &str = "Wierzę w Boga, Ojca wszechmogącego, Stworzyciela nieba i ziemi, \
        i w Jezusa Chrystusa, Syna Jego Jedynego, Pana naszego, który się począł z Ducha Świętego, \
        narodził się z Maryi Panny, umęczon pod Ponckim Piłatem, ukrzyżowan, umarł i pogrzebion, \
        zstąpił do piekieł, trzeciego dnia zmartwychwstał, wstąpił na niebiosa, \
        siedzi po prawicy Boga Ojca wszechmogącego, stamtąd przyjdzie sądzić żywych i umarłych. \
        Wierzę w Ducha Świętego, święty Kościół powszechny, Świętych obcowanie, \
        grzechów odpuszczenie, ciała zmartwychwstanie, żywot wieczny.";

    #[test]
    fn a_misheard_creed_is_said_whole_in_the_official_words() {
        assert_eq!(joined(&MISHEARD_CREED), CREED);
    }

    #[test]
    fn one_lost_fragment_does_not_end_a_long_prayer() {
        let mut heard = MISHEARD_CREED;
        heard[2] = "Merci beaucoup à tous.";
        let said = say(&heard);
        assert_eq!(said[2], None);
        assert!(said[3..].iter().all(Option::is_some), "{said:?}");
        heard[3] = "Bonne soirée à tous.";
        assert_eq!(say(&heard)[4], None, "drugi obcy fragment kończy modlitwę");
    }

    #[test]
    fn a_sermon_after_a_long_prayer_goes_to_the_model() {
        let begin = "Je crois en Dieu, le Père tout-puissant, créateur du ciel et de la terre.";
        for own in [
            "Frères et sœurs, Jésus Christ est notre Seigneur et notre ami.",
            "Nous croyons que Jésus est né de la Vierge Marie à Bethléem.",
            "Et en Jésus Christ, nous ne croyons pas assez, notre Seigneur",
            "le Père de Jacques",
        ] {
            assert_eq!(say(&[begin, own])[1], None, "{own}");
        }
    }

    #[test]
    fn own_words_joined_to_a_long_prayer_are_never_lost() {
        let creed = "Je crois en Dieu, le Père tout-puissant, créateur du ciel et de la terre. \
                     Et en Jésus Christ, son Fils unique, notre Seigneur,";
        let father = "Notre Père, qui es aux cieux, que ton nom soit sanctifié,";
        let bread = "Notre Père, qui es aux cieux, que ton nom soit sanctifié, que ton règne \
                     vienne, que ta volonté soit faite sur la terre comme au ciel.";
        let gloria = "Gloire à Dieu, au plus haut des cieux, et paix sur la terre aux hommes, \
                      qu'il aime.";
        for (begin, own) in [
            (
                bread,
                "Et ne nous laisse pas entrer en tentation, mais délivre-nous du Mal. Délivre-nous de tout mal,",
            ),
            (
                bread,
                "Donne-nous aujourd'hui notre pain de ce jour et pour nous",
            ),
            (
                bread,
                "Donne-nous aujourd'hui notre pain de ce jour. Merci à",
            ),
            (
                bread,
                "Donne-nous aujourd'hui notre pain de ce jour, pour nous tous",
            ),
            (
                bread,
                "Et ne nous laisse pas entrer en tentation, mais délivre-nous du Mal. Délivre-nous de tout",
            ),
            (
                bread,
                "Et ne nous laisse pas entrer en tentation, mais délivre-nous du Mal. Délivre-nous",
            ),
            (
                father,
                "que ton règne vienne, que ta volonté soit faite dans la famille.",
            ),
            (
                creed,
                "qui a été conçu du Saint-Esprit, est né de la Vierge Marie. C'est notre foi et",
            ),
            (
                creed,
                "Merci à tous. qui a été conçu du Saint-Esprit, est né de la Vierge Marie",
            ),
            (
                gloria,
                "Nous te louons, nous te bénissons, nous t'adorons. Asseyez-vous, mes amis.",
            ),
        ] {
            let said = say(&[begin, own]);
            assert!(said[0].is_some(), "{begin}");
            assert_eq!(said[1], None, "{own}");
        }
        for (line, own) in [
            (
                "Seigneur Dieu, Agneau de Dieu, le Fils du Père.",
                "Toi qui enlèves les péchés du monde, prends pitié des malades.",
            ),
            (
                "avec le Saint-Esprit, dans la gloire de Dieu le Père.",
                "Amen. Asseyez-vous, mes amis.",
            ),
            (
                "à la résurrection de la chair, à la vie éternelle.",
                "Amen. Frères et sœurs,",
            ),
        ] {
            assert_eq!(say(&[line, own])[1], None, "{own}");
            assert_eq!(say(&[&format!("{line} {own}")]), [None], "{own}");
        }
        assert_eq!(
            say(&[
                "Je crois en Dieu, le Père tout-puissant, créateur du ciel",
                "et la terre promise"
            ])[1],
            None
        );
        // Cięcie w środku wiersza nie może zmienić wyniku.
        for (cut, own) in [
            ("que ta volonté", "soit faite dans la famille."),
            (
                "que ta",
                "volonté soit accomplie dans chacune de nos familles",
            ),
        ] {
            let begin = format!("{father} que ton règne vienne, {cut}");
            assert_eq!(say(&[&begin, own])[1], None, "{own}");
        }
    }

    #[test]
    fn a_fragment_without_words_does_not_interrupt_a_prayer() {
        assert_eq!(
            say(&[
                "Notre Père, qui es aux cieux, que ton nom soit sanctifié, que ton",
                "...",
                "règne vienne"
            ])[2],
            Some(String::new())
        );
    }

    #[test]
    fn additional_prayers_are_known_in_every_language() {
        for (heard, polish) in [
            (
                "L'ange du Seigneur apporta l'annonce à Marie. Et elle conçut du Saint-Esprit.",
                "Anioł Pański zwiastował Pannie Maryi. I poczęła z Ducha Świętego.",
            ),
            (
                "Par le Christ, notre Seigneur.",
                "Przez Chrystusa, Pana naszego.",
            ),
            ("Acclamant la parole de Dieu.", "Oto słowo Pańskie."),
            (
                "Requiem aeternam dona eis, Domine, et lux perpetua luceat eis.",
                "Wieczny odpoczynek racz im dać, Panie, a światłość wiekuista niechaj im świeci.",
            ),
            (
                "Credo in Dio, Padre onnipotente, Creatore del cielo e della terra.",
                "Wierzę w Boga, Ojca wszechmogącego, Stworzyciela nieba i ziemi,",
            ),
            (
                "Sub tuum praesidium confugimus, sancta Dei Genetrix,",
                "Pod Twoją obronę uciekamy się, święta Boża Rodzicielko,",
            ),
            (
                "Âme du Christ, sanctifie-moi. Corps du Christ, sauve-moi.",
                "Duszo Chrystusowa, uświęć mnie. Ciało Chrystusowe, zbaw mnie.",
            ),
        ] {
            assert_eq!(joined(&[heard]), polish);
        }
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
            for cut in (MIN_LOOSE_WORDS..prayer.words.len()).step_by(3) {
                let (before, after) = prayer.words.split_at(cut);
                // Ofiarowanie chleba i wina zaczynają się od tych samych słów (FR/IT/LA):
                // cięcie przed „pain/vin” („pane/vino”, „panem/vinum”) jest świadomym remisem.
                let shares_offering_prefix = whole
                    .starts_with("Błogosławiony jesteś, Panie, Boże wszechświata")
                    && !before.iter().any(|w| {
                        matches!(
                            w.as_str(),
                            "pain" | "vin" | "pane" | "vino" | "panem" | "vinum"
                        )
                    });
                if shares_offering_prefix {
                    continue;
                }
                let parts = [before.join(" "), after.join(" ")];
                let refs = [parts[0].as_str(), parts[1].as_str()];
                let got = say(&refs);
                assert!(
                    got.iter().all(Option::is_some),
                    "cut={cut} whole={whole}\nparts={refs:?}\ngot={got:?}"
                );
                let text = got
                    .into_iter()
                    .flatten()
                    .filter(|t| !t.is_empty())
                    .collect::<Vec<_>>()
                    .join(" ");
                assert_eq!(text, whole, "cut={cut} whole={whole}");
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
                "Le Seigneur est avec vous.",
                "le Fils unique de Dieu",
                "Le Seigneur n'est pas avec vous.",
                "Je ne crois pas en un seul Dieu",
                "il ne viendra pas juger les vivants et les morts",
                "Saint Joseph, priez pour nous, pauvres pécheurs",
                "Il est grand le mystère de Noël",
                "Il est grand le mystère de la croix",
                "Que la joie du Seigneur soit toujours avec vous.",
                "Heureux les invités au repas des noces de Cana",
                "il est assis à la gauche du Père",
                "Je crois en l'Esprit Saint.",
            ]),
            vec![None; 18]
        );
    }

    #[test]
    fn a_prayer_joined_with_other_words_goes_whole_to_the_model() {
        let dialogue = "Le Seigneur soit avec vous. Et avec votre esprit. Élevons notre cœur. \
                        Nous le tournons vers le Seigneur.";
        assert_eq!(
            say(&[
                "Seigneur, je ne suis pas digne de te recevoir, mais dis seulement une parole \
                 et je serai guéri. La quête est pour les pauvres",
                "Acclamons la parole de Dieu. Louange à toi, Seigneur Jésus. Frères et sœurs",
                dialogue,
                "Rendons grâce au Seigneur notre Dieu. Cela est juste et bon. Vraiment, Père \
                 très saint, il est juste et bon",
            ])
            .iter()
            .map(Option::is_some)
            .collect::<Vec<_>>(),
            [false, false, true, false]
        );
    }

    #[test]
    fn other_words_after_a_prayer_are_not_taken_for_its_next_line() {
        let prayer = "Notre Père, qui es aux cieux, que ton nom soit sanctifié.";
        let own = "Que ton règne commence ici, que ta volonté soit faite dans la famille";
        assert_eq!(say(&[prayer, own])[1], None);
        assert_eq!(
            say(&["La paix soit avec vous.", "Et avec votre famille."])[1],
            None
        );
    }

    #[test]
    fn a_call_repeated_in_one_fragment_is_said_twice() {
        assert_eq!(
            joined(&[
                "Seigneur, prends pitié. Seigneur, prends pitié.",
                "Christ, prends pitié."
            ]),
            "Panie, zmiłuj się nad nami. Panie, zmiłuj się nad nami. Chryste, zmiłuj się nad nami."
        );
        assert_eq!(joined(&["Amen.", "Amen."]), "Amen. Amen.");
    }

    #[test]
    fn an_unclear_evangelist_is_left_to_the_model() {
        assert_eq!(say(&["Évangile de Jésus Christ selon saint"]), [None]);
        assert_eq!(
            joined(&["Évangile de Jésus Christ selon saint Marque."]),
            "Słowa Ewangelii według świętego Marka."
        );
    }

    #[test]
    fn a_long_silence_or_a_pause_ends_the_prayer() {
        let begin = "Notre Père, qui es aux cieux, que ton nom soit sanctifié, que ton";
        let start = Instant::now();
        let mut texts = FixedTexts::default();
        let hear = |texts: &mut FixedTexts, text, seconds| {
            texts.translate(text, "pl", start + Duration::from_secs(seconds))
        };
        assert!(hear(&mut texts, begin, 0).is_some());
        assert_eq!(hear(&mut texts, "règne vienne", 60), None);
        assert!(hear(&mut texts, begin, 61).is_some());
        texts.reset();
        assert_eq!(hear(&mut texts, "règne vienne", 62), None);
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
        let now = Instant::now();
        let mut say = |to| texts.translate("Et avec votre esprit.", to, now);
        assert_eq!(say("en"), None);
        assert!(say("pl-PL").is_some());
    }

    #[test]
    fn latin_and_italian_get_the_official_words() {
        for (fragments, polish) in [
            (
                &["In nomine Patris, et Filii, et Spiritus Sancti."][..],
                "W imię Ojca i Syna, i Ducha Świętego.",
            ),
            (
                &["Nel nome del Padre e del Figlio", "e dello Spirito Santo."],
                "W imię Ojca i Syna, i Ducha Świętego.",
            ),
            (
                &["Dominus vobiscum. Et cum spiritu tuo."],
                "Pan z wami. I z duchem twoim.",
            ),
            (
                &["Hoc est enim corpus meum, quod pro vobis tradetur."],
                "to jest bowiem Ciało moje, które za was będzie wydane.",
            ),
            (
                &[
                    "Prendete e mangiatene tutti, questo è il mio corpo.",
                    "offerto in sacrificio per voi.",
                ],
                "Bierzcie i jedzcie z tego wszyscy: to jest bowiem Ciało moje, które za was będzie wydane.",
            ),
        ] {
            assert_eq!(joined(fragments), polish);
        }
    }

    #[test]
    fn full_mass_texts_and_priest_prayers_from_953_match_in_fr_it_la() {
        for (fragments, polish) in [
            // Aklamacja wielkopostna przed Ewangelią (FR/IT/LA).
            (
                &["Gloire à toi, Roi des siècles."][..],
                "Chwała Tobie, Królu wieków.",
            ),
            (
                &["Gloria a te, Re dei secoli."],
                "Chwała Tobie, Królu wieków.",
            ),
            (
                &["Gloria tibi, Rex saeculorum."],
                "Chwała Tobie, Królu wieków.",
            ),
            // Warianty aklamacji po Ewangelii.
            (&["Gloire à toi, Christ."], "Chwała Tobie, Chryste."),
            (&["Gloria a te, Cristo."], "Chwała Tobie, Chryste."),
            (&["Gloria tibi, Christe."], "Chwała Tobie, Chryste."),
            // Modlitwa powszechna (FR/IT/LA).
            (
                &["Nous t'en prions.", "Écoute-nous, Seigneur."],
                "Ciebie prosimy. Wysłuchaj nas, Panie.",
            ),
            (
                &["Ti preghiamo.", "Ascoltaci, Signore."],
                "Ciebie prosimy. Wysłuchaj nas, Panie.",
            ),
            (
                &["Te rogamus.", "Exaudi nos, Domine."],
                "Ciebie prosimy. Wysłuchaj nas, Panie.",
            ),
            // Ofiarowanie chleba (FR/IT/LA).
            (
                &[
                    "Béni sois-tu, Seigneur, Dieu de l'univers, toi qui, par ta générosité, nous avons reçu le pain, fruit de la terre et du travail des hommes ; nous te l'apportons, pour qu'il devienne pour nous le pain de vie.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy chleb, który jest owocem ziemi i pracy rąk ludzkich; Tobie go przynosimy, aby stał się dla nas chlebem życia.",
            ),
            (
                &[
                    "Benedetto sei tu, Signore, Dio dell'universo: dalla tua bontà abbiamo ricevuto questo pane, frutto della terra e del lavoro dell'uomo; lo presentiamo a te, perché diventi per noi cibo di vita eterna.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy chleb, który jest owocem ziemi i pracy rąk ludzkich; Tobie go przynosimy, aby stał się dla nas chlebem życia.",
            ),
            (
                &[
                    "Benedictus es, Domine, Deus universi, quia de tua largitate accepimus panem, quem tibi offerimus, fructum terrae et operis manuum hominum, ut fiat nobis panis vitae.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy chleb, który jest owocem ziemi i pracy rąk ludzkich; Tobie go przynosimy, aby stał się dla nas chlebem życia.",
            ),
            // Ofiarowanie wina (FR/IT/LA).
            (
                &[
                    "Béni sois-tu, Seigneur, Dieu de l'univers, toi qui, par ta générosité, nous avons reçu le vin, fruit de la vigne et du travail des hommes ; nous te l'apportons, pour qu'il devienne pour nous la boisson spirituelle.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy wino, które jest owocem winnego krzewu i pracy rąk ludzkich; Tobie je przynosimy, aby stało się dla nas napojem duchowym.",
            ),
            (
                &[
                    "Benedetto sei tu, Signore, Dio dell'universo: dalla tua bontà abbiamo ricevuto questo vino, frutto della vite e del lavoro dell'uomo; lo presentiamo a te, perché diventi per noi bevanda di salvezza.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy wino, które jest owocem winnego krzewu i pracy rąk ludzkich; Tobie je przynosimy, aby stało się dla nas napojem duchowym.",
            ),
            (
                &[
                    "Benedictus es, Domine, Deus universi, quia de tua largitate accepimus vinum, quem tibi offerimus, fructum vitis et operis manuum hominum, ut fiat nobis potus spiritualis.",
                ],
                "Błogosławiony jesteś, Panie, Boże wszechświata, bo dzięki Twojej hojności otrzymaliśmy wino, które jest owocem winnego krzewu i pracy rąk ludzkich; Tobie je przynosimy, aby stało się dla nas napojem duchowym.",
            ),
            // Prefacja zwykła – początek (FR/IT/LA).
            (
                &[
                    "Vraiment, il est juste et bon de te rendre grâce, toujours et en tout lieu, à toi, Père saint, Dieu éternel et tout-puissant, par Jésus Christ, ton Fils bien-aimé.",
                ],
                "Zaprawdę godne to i sprawiedliwe, słuszne i zbawienne, abyśmy Tobie, Ojcze Święty, zawsze i wszędzie składali dziękczynienie przez umiłowanego Syna Twojego, Jezusa Chrystusa.",
            ),
            (
                &[
                    "È veramente cosa buona e giusta, nostro dovere e fonte di salvezza, rendere grazie sempre e in ogni luogo a te, Signore, Padre santo, Dio onnipotente ed eterno, per Cristo nostro Signore.",
                ],
                "Zaprawdę godne to i sprawiedliwe, słuszne i zbawienne, abyśmy Tobie, Ojcze Święty, zawsze i wszędzie składali dziękczynienie przez Chrystusa, Pana naszego.",
            ),
            (
                &[
                    "È veramente cosa buona e giusta, nostro dovere e fonte di salvezza, rendere grazie sempre e in ogni luogo a te, Signore, Padre santo, Dio onnipotente ed eterno,",
                    "per Cristo nostro Signore.",
                ],
                "Zaprawdę godne to i sprawiedliwe, słuszne i zbawienne, abyśmy Tobie, Ojcze Święty, zawsze i wszędzie składali dziękczynienie przez Chrystusa, Pana naszego.",
            ),
            (
                &[
                    "Vere dignum et iustum est, aequum et salutare, nos tibi semper et ubique gratias agere: Domine, sancte Pater, omnipotens aeterne Deus, per Christum Dominum nostrum.",
                ],
                "Zaprawdę godne to i sprawiedliwe, słuszne i zbawienne, abyśmy Tobie, Ojcze Święty, zawsze i wszędzie składali dziękczynienie przez Chrystusa, Pana naszego.",
            ),
            (
                &[
                    "Vere dignum et iustum est, aequum et salutare, nos tibi semper et ubique gratias agere: Domine, sancte Pater, omnipotens aeterne Deus,",
                    "per Christum Dominum nostrum.",
                ],
                "Zaprawdę godne to i sprawiedliwe, słuszne i zbawienne, abyśmy Tobie, Ojcze Święty, zawsze i wszędzie składali dziękczynienie przez Chrystusa, Pana naszego.",
            ),
            // Epikleza (II Modlitwa Eucharystyczna).
            (
                &[
                    "Sanctifie ces offrandes en répandant sur elles ton Esprit ; qu'elles deviennent ainsi le Corps et le Sang de Jésus, ton Fils, notre Seigneur.",
                ],
                "Uświęć te dary mocą Twojego Ducha, aby stały się dla nas Ciałem i Krwią naszego Pana Jezusa Chrystusa.",
            ),
            (
                &[
                    "Santifica questi doni con l'effusione del tuo Spirito, perché diventino il Corpo e il Sangue di Gesù Cristo, nostro Signore.",
                ],
                "Uświęć te dary mocą Twojego Ducha, aby stały się dla nas Ciałem i Krwią naszego Pana Jezusa Chrystusa.",
            ),
            (
                &[
                    "Haec ergo dona, quaesumus, Spiritus tui rore sanctifica, ut nobis Corpus et Sanguis fiant Domini nostri Iesu Christi.",
                ],
                "Uświęć te dary mocą Twojego Ducha, aby stały się dla nas Ciałem i Krwią naszego Pana Jezusa Chrystusa.",
            ),
            // Anamneza (FR/IT/LA).
            (
                &[
                    "En célébrant le mémorial de la mort et de la résurrection de ton Fils, nous t'offrons, Père, le pain de la vie et la coupe du salut.",
                ],
                "Wspominając więc śmierć i zmartwychwstanie Twojego Syna, składamy Ci, Ojcze, Ofiarę, która pojednuje nas z Tobą.",
            ),
            (
                &[
                    "Celebriamo il memoriale della morte e risurrezione del tuo Figlio, offrendoti il pane della vita e il calice della salvezza.",
                ],
                "Wspominając więc śmierć i zmartwychwstanie Twojego Syna, składamy Ci, Ojcze, Ofiarę, która pojednuje nas z Tobą.",
            ),
            (
                &[
                    "Memores igitur mortis et resurrectionis eius, tibi, Domine, panem vitae et calicem salutis offerimus.",
                ],
                "Wspominając więc śmierć i zmartwychwstanie Twojego Syna, składamy Ci, Ojcze, Ofiarę, która pojednuje nas z Tobą.",
            ),
            // Warianty FR: Tajemnica wiary i Doksologia.
            (
                &[
                    "Voici le grand mystère de la foi.",
                    "Nous annonçons ta mort, Seigneur Jésus, nous proclamons ta résurrection, nous attendons ta venue dans la gloire.",
                ],
                "Oto wielka tajemnica wiary. Głosimy śmierć Twoją, Panie Jezu, wyznajemy Twoje zmartwychwstanie i oczekujemy Twego przyjścia w chwale.",
            ),
            (
                &["Par le Christ, avec lui et en lui,"],
                "Przez Chrystusa, z Chrystusem i w Chrystusie,",
            ),
            // Embolizm (FR/IT/LA).
            (
                &[
                    "Délivre-nous de tout mal, Seigneur, et donne la paix à notre temps ; par ta miséricorde, libère-nous du péché, rassure-nous devant les épreuves, en cette vie où nous espérons le bonheur que tu promets et l'avènement de Jésus Christ, notre Sauveur.",
                ],
                "Wybaw nas, Panie, od zła wszelkiego i obdarz nasze czasy pokojem. Wspomóż nas w swoim miłosierdziu, abyśmy zawsze wolni od grzechu i bezpieczni od wszelkiego zamętu, pełni nadziei oczekiwali przyjścia naszego Zbawiciela, Jezusa Chrystusa.",
            ),
            (
                &[
                    "Liberaci, o Signore, da tutti i mali, concedi la pace ai nostri giorni, e con l'aiuto della tua misericordia vivremo sempre liberi dal peccato e sicuri da ogni turbamento, nell'attesa che si compia la beata speranza e venga il nostro Salvatore Gesù Cristo.",
                ],
                "Wybaw nas, Panie, od zła wszelkiego i obdarz nasze czasy pokojem. Wspomóż nas w swoim miłosierdziu, abyśmy zawsze wolni od grzechu i bezpieczni od wszelkiego zamętu, pełni nadziei oczekiwali przyjścia naszego Zbawiciela, Jezusa Chrystusa.",
            ),
            (
                &[
                    "Libera nos, quaesumus, Domine, ab omnibus malis, da propitius pacem in diebus nostris, ut, ope misericordiae tuae adiuti, et a peccato simus semper liberi et ab omni perturbatione securi: exspectantes beatam spem et adventum Salvatoris nostri Iesu Christi.",
                ],
                "Wybaw nas, Panie, od zła wszelkiego i obdarz nasze czasy pokojem. Wspomóż nas w swoim miłosierdziu, abyśmy zawsze wolni od grzechu i bezpieczni od wszelkiego zamętu, pełni nadziei oczekiwali przyjścia naszego Zbawiciela, Jezusa Chrystusa.",
            ),
            // Modlitwa o pokój (FR/IT/LA).
            (
                &[
                    "Seigneur Jésus Christ, tu as dit à tes Apôtres : « Je vous laisse la paix, je vous donne ma paix ». Ne regarde pas nos péchés, mais la foi de ton Église ; pour que ta volonté s'accomplisse, donne-lui toujours cette paix, et conduis-la vers l'unité parfaite.",
                ],
                "Panie Jezu Chryste, Ty powiedziałeś swoim Apostołom: Pokój zostawiam wam, pokój mój wam daję. Nie zważaj na grzechy nasze, lecz na wiarę swojego Kościoła i zgodnie z Twoją wolą napełniaj go pokojem i doprowadź do pełnej jedności.",
            ),
            (
                &[
                    "Signore Gesù Cristo, che hai detto ai tuoi Apostoli: “Vi lascio la pace, vi do la mia pace”, non guardare ai nostri peccati, ma alla fede della tua Chiesa, e donale unità e pace secondo la tua volontà.",
                ],
                "Panie Jezu Chryste, Ty powiedziałeś swoim Apostołom: Pokój zostawiam wam, pokój mój wam daję. Nie zważaj na grzechy nasze, lecz na wiarę swojego Kościoła i zgodnie z Twoją wolą napełniaj go pokojem i doprowadź do pełnej jedności.",
            ),
            (
                &[
                    "Domine Iesu Christe, qui dixisti Apostolis tuis: Pacem relinquo vobis, pacem meam do vobis: ne respicias peccata nostra, sed fidem Ecclesiae tuae; eamque secundum voluntatem tuam pacificare et coadunare digneris.",
                ],
                "Panie Jezu Chryste, Ty powiedziałeś swoim Apostołom: Pokój zostawiam wam, pokój mój wam daję. Nie zważaj na grzechy nasze, lecz na wiarę swojego Kościoła i zgodnie z Twoją wolą napełniaj go pokojem i doprowadź do pełnej jedności.",
            ),
            // Krótki znak pokoju w LA.
            (
                &["Pax vobiscum."],
                "Pokój Pański niech zawsze będzie z wami.",
            ),
        ] {
            let got = say(fragments);
            assert!(
                got.iter().all(Option::is_some),
                "brak dopasowania dla {fragments:?}: {got:?}"
            );
            let text = got
                .into_iter()
                .flatten()
                .filter(|t| !t.is_empty())
                .collect::<Vec<_>>()
                .join(" ");
            assert_eq!(text, polish, "{fragments:?}");
        }
    }

    #[test]
    fn wrapper_serves_fixed_texts_for_fr_it_la_and_delegates_other_text() {
        struct CountingTranslator {
            calls: usize,
        }

        impl Translator for CountingTranslator {
            fn translate(
                &mut self,
                text: &str,
                _from: &str,
                _to: &str,
            ) -> Result<String, EngineError> {
                self.calls += 1;
                Ok(format!("MT:{text}"))
            }

            fn translate_with_context(
                &mut self,
                text: &str,
                _from: &str,
                _to: &str,
                previous: &[String],
            ) -> Result<String, EngineError> {
                self.calls += 1;
                Ok(format!("MT[{}]:{text}", previous.len()))
            }
        }

        let mut translator = FixedTextsTranslator::new(CountingTranslator { calls: 0 });
        assert_eq!(
            translator
                .translate("Le Seigneur soit avec vous.", "fr", "pl")
                .unwrap(),
            "Pan z wami."
        );
        assert_eq!(
            translator
                .translate("Il Signore sia con voi.", "it", "pl")
                .unwrap(),
            "Pan z wami."
        );
        assert_eq!(
            translator
                .translate("Dominus vobiscum.", "la", "pl")
                .unwrap(),
            "Pan z wami."
        );
        assert_eq!(translator.inner.calls, 0);

        assert_eq!(
            translator
                .translate("Aujourd'hui nous méditons sur la paix.", "fr", "pl")
                .unwrap(),
            "MT:Aujourd'hui nous méditons sur la paix."
        );
        assert_eq!(
            translator
                .translate_with_context("Dominus vobiscum.", "la", "en", &[])
                .unwrap(),
            "MT[0]:Dominus vobiscum."
        );
        assert_eq!(translator.inner.calls, 2);

        assert_eq!(
            translator
                .translate_with_context("Seigneur, prends pitié.", "fr", "pl", &[])
                .unwrap(),
            "Panie, zmiłuj się nad nami."
        );
        assert_eq!(
            translator
                .translate_with_context("Seigneur, prends pitié.", "fr", "pl", &[])
                .unwrap(),
            "Panie, zmiłuj się nad nami."
        );
        // Niepuste `previous` nie resetuje miejsca w modlitwie wielofragmentowej.
        assert_eq!(
            translator
                .translate_with_context(
                    "Prenez et mangez-en tous,",
                    "fr",
                    "pl",
                    &["Dans la nuit où il fut livré.".to_owned()],
                )
                .unwrap(),
            "Bierzcie i jedzcie z tego wszyscy:"
        );
        assert_eq!(
            translator
                .translate_with_context(
                    "car ceci est mon corps livré pour vous.",
                    "fr",
                    "pl",
                    &["Prenez et mangez-en tous,".to_owned()],
                )
                .unwrap(),
            "to jest bowiem Ciało moje, które za was będzie wydane."
        );
        assert_eq!(translator.inner.calls, 2);
    }
}
