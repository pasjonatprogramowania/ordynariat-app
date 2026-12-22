//! Wspólna polityka ponowień żądań HTTP adapterów chmurowych (#669).
//!
//! Pauza rośnie wykładniczo (250 ms, 750 ms, 2250 ms…) do twardego sufitu
//! [`MAX_BACKOFF`]. `Retry-After` serwera (pełne sekundy) ma pierwszeństwo, ale
//! ponad sufit nie czekamy: ponowienie i tak byłoby za wcześnie, a potok na
//! żywo nie może czekać. Dotyczy 429 i 5xx; 401 / 403 nigdy nie są ponawiane.

use std::time::Duration;

/// Twardy sufit pauzy między ponowieniami.
pub const MAX_BACKOFF: Duration = Duration::from_secs(3);

/// Pauza pierwszego ponowienia; każde kolejne trzy razy dłuższe.
const BASE_BACKOFF: Duration = Duration::from_millis(250);

/// `Retry-After` w pełnych sekundach; data HTTP albo śmieci = brak podpowiedzi.
fn retry_after_secs(retry_after: Option<&str>) -> Option<u64> {
    retry_after?.trim().parse().ok()
}

/// Czy serwer prosi o pauzę dłuższą niż [`MAX_BACKOFF`] (wtedy nie ponawiamy).
pub fn retry_after_exceeds_ceiling(retry_after: Option<&str>) -> bool {
    retry_after_secs(retry_after).is_some_and(|secs| Duration::from_secs(secs) > MAX_BACKOFF)
}

/// Pauza przed `attempt`-tym ponowieniem (1 = pierwsze).
///
/// Wykładniczo 250 ms, 750 ms, 2250 ms…, przycięta do [`MAX_BACKOFF`];
/// `Retry-After` w sekundach ma pierwszeństwo, też przycięty do sufitu.
/// Data HTTP albo nieprawidłowa wartość wraca do wartości wykładniczej.
pub fn backoff_delay(attempt: usize, retry_after: Option<&str>) -> Duration {
    if let Some(secs) = retry_after_secs(retry_after) {
        return Duration::from_secs(secs).min(MAX_BACKOFF);
    }
    let exponent = attempt.saturating_sub(1).min(8) as u32;
    BASE_BACKOFF
        .saturating_mul(3u32.saturating_pow(exponent))
        .min(MAX_BACKOFF)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exponential_backoff_grows_and_stops_at_ceiling() {
        assert_eq!(backoff_delay(1, None), Duration::from_millis(250));
        assert_eq!(backoff_delay(2, None), Duration::from_millis(750));
        assert_eq!(backoff_delay(3, None), Duration::from_millis(2250));
        assert_eq!(backoff_delay(4, None), MAX_BACKOFF);
        assert_eq!(backoff_delay(usize::MAX, None), MAX_BACKOFF);
    }

    #[test]
    fn retry_after_seconds_win_but_are_clamped() {
        assert_eq!(backoff_delay(1, Some("1")), Duration::from_secs(1));
        assert_eq!(backoff_delay(1, Some(" 2 ")), Duration::from_secs(2));
        assert_eq!(backoff_delay(1, Some("3")), MAX_BACKOFF);
        assert_eq!(backoff_delay(1, Some("60")), MAX_BACKOFF);
    }

    #[test]
    fn http_date_or_garbage_falls_back_to_exponential() {
        let http_date = Some("Wed, 21 Oct 2026 07:28:00 GMT");
        assert_eq!(backoff_delay(2, http_date), Duration::from_millis(750));
        assert_eq!(backoff_delay(1, Some("-5")), Duration::from_millis(250));
        assert_eq!(backoff_delay(1, Some("1.5")), Duration::from_millis(250));
        assert_eq!(backoff_delay(1, Some("")), Duration::from_millis(250));
    }

    #[test]
    fn ceiling_exceeded_is_detected_only_above_max() {
        assert!(!retry_after_exceeds_ceiling(None));
        assert!(!retry_after_exceeds_ceiling(Some("3")));
        assert!(retry_after_exceeds_ceiling(Some("4")));
        assert!(retry_after_exceeds_ceiling(Some("60")));
        assert!(!retry_after_exceeds_ceiling(Some("data HTTP")));
    }
}
