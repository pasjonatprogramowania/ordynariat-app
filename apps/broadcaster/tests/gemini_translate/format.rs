//! Formaty audio od modelu: poprawne porcje i błędy zamiast szumu.

use std::time::Duration;

use broadcaster::gemini_translate::{GeminiLiveTranslator, LiveTranslator, TranslateEvent};
use broadcaster::pipeline::EngineError;

use crate::support::*;

#[test]
fn odd_bytes_and_other_rate_are_errors_never_noise() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(audio_message_at(OUTPUT_RATE as u32, &[1, 2, 3]));
        let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
        let _ = ws.send(audio_message_at(48_000, &[1, 2]));
        let _ = ws.send(audio_message_mime("audio/pcm", &[1, 2]));
        let _ = ws.send(audio_message(&[10, 20]));
        let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
        let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
        let _ = ws.send(audio_message(&[30, 40]));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        audios(events).len() == 2
    }));
    assert_eq!(
        kinds(&events),
        vec!["format", "audio", "format", "audio"],
        "jeden błąd formatu na porcję dobrego audio: {events:?}"
    );
    assert_eq!(
        unavailable_count(&events),
        0,
        "błąd formatu to nie Unavailable"
    );
    for event in events
        .iter()
        .filter(|event| matches!(event, TranslateEvent::FormatError(_)))
    {
        assert!(
            matches!(event, TranslateEvent::FormatError(EngineError::Failed(_))),
            "czytelny błąd formatu: {event:?}"
        );
    }
    assert_eq!(
        audios(&events),
        vec![expected_output(&[10, 20]), expected_output(&[30, 40])]
    );
}

#[test]
fn format_errors_are_rate_limited_until_good_audio_and_are_not_unavailable() {
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
        let _ = ws.send(audio_message_at(48_000, &[1, 2]));
        let _ = ws.send(audio_message_mime("audio/pcm", &[1, 2]));
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(collect_until(&mut translator, &mut events, |events| {
        format_error_count(events) > 0
    }));
    let quiet_until = std::time::Instant::now() + Duration::from_millis(150);
    while std::time::Instant::now() < quiet_until {
        events.extend(translator.poll());
        std::thread::sleep(Duration::from_millis(2));
    }
    assert_eq!(format_error_count(&events), 1, "{events:?}");
    assert_eq!(unavailable_count(&events), 0, "{events:?}");
}

#[test]
fn mime_type_and_rate_are_parsed_case_insensitively_in_any_order() {
    let mimes = [
        "audio/pcm;rate=24000",
        "audio/PCM;rate=24000",
        "audio/pcm; rate=24000",
        "audio/pcm;channels=1;rate=24000",
        "audio/pcm;rate=24000;channels=1",
        "AUDIO/PCM ; Rate = 24000",
    ];
    let count = mimes.len();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        for mime in mimes {
            let _ = ws.send(audio_message_mime(mime, &pcm_bytes(&[5, 6])));
        }
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            audios(events).len() == count
        }),
        "{events:?}"
    );
    assert_eq!(audios(&events).len(), count, "{events:?}");
    assert_eq!(format_error_count(&events), 0, "{events:?}");
    assert_eq!(unavailable_count(&events), 0, "{events:?}");
    for audio in audios(&events) {
        assert_eq!(audio, expected_output(&[5, 6]));
    }
}

#[test]
fn mime_missing_rate_or_wrong_type_is_a_format_error() {
    let rejected = [
        "audio/pcm",
        "audio/pcm;rate=16000",
        "audio/ogg;rate=24000",
        "audio/pcm;channels=1",
    ];
    let count = rejected.len();
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        for mime in rejected {
            let _ = ws.send(audio_message_mime(mime, &pcm_bytes(&[1, 2])));
            // Dobre audio po każdym błędzie zeruje limit jednego komunikatu.
            let _ = ws.send(audio_message(&[10, 20]));
        }
        let _ = next_json(&mut ws);
    });
    let mut translator = GeminiLiveTranslator::with_config(local_config(addr));
    let mut events = Vec::new();
    assert!(
        collect_until(&mut translator, &mut events, |events| {
            audios(events).len() == count
        }),
        "{events:?}"
    );
    assert_eq!(format_error_count(&events), count, "{events:?}");
    assert_eq!(unavailable_count(&events), 0, "{events:?}");
}

/// Pełna kolejka wyjścia wyrzuca tylko audio; zdarzenia stanu (np. FormatError) zostają.
#[test]
fn full_output_queue_drops_only_audio_never_state_events() {
    let chunk = 12_000;
    let addr = serve(move |_, stream| {
        let Some(mut ws) = accept_ws(stream, None, discard()) else {
            return;
        };
        let _ = next_json(&mut ws);
        let _ = ws.send(setup_complete());
        let _ = ws.send(audio_message_at(INPUT_RATE as u32, &[1, 2]));
        for round in 1..=4 {
            let samples: Vec<i16> = std::iter::repeat_n(round * 1000, chunk).collect();
            let _ = ws.send(audio_message(&samples));
        }
        let _ = next_json(&mut ws);
    });
    let mut config = local_config(addr);
    config.knobs.output_limit = Duration::from_secs(1);
    let mut translator = GeminiLiveTranslator::with_config(config);
    assert!(
        until(|| translator.dropped_output_ms() >= 1000),
        "brak odrzuconego audio: {} ms",
        translator.dropped_output_ms()
    );
    let events = translator.poll();
    assert_eq!(format_error_count(&events), 1, "{events:?}");
    let delivered: Vec<i16> = audios(&events)
        .concat()
        .iter()
        .map(|sample| (sample * 32768.0).round() as i16)
        .collect();
    let expected: Vec<i16> = [3000i16, 4000]
        .into_iter()
        .flat_map(|value| std::iter::repeat_n(value, chunk))
        .collect();
    assert_eq!(delivered, expected, "zostaje najnowsze audio");
    assert_eq!(
        kinds(&events).first(),
        Some(&"format"),
        "{:?}",
        kinds(&events)
    );
}
