// R-08: monitoring nadużyć OTP.
//
// Licznik 15 żądań kodu na adres w oknie 1 h jest prowadzony w
// `onRecordRequestOTPRequest.pb.js` (tam dostępny jest e-mail z żądania).
// Ten plik nie rejestruje własnego middleware: w PocketBase 0.40.5
// `onRecordAuthWithOTPRequest` nie jest wywoływany, a middleware nie widzi
// adresu e-mail z `_otps` (pole puste w JSVM), więc nie da się w nim rzetelnie
// przypisać nieudanej próby do konta.
//
// Zdarzenia `security_events` nie zawierają kodu, pełnego e-maila ani IP (R-05).
console.log('HOOKLOAD otp_abuse.pb.js (licznik w onRecordRequestOTPRequest)')
