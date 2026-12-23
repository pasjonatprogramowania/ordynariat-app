//! Testy tłumaczenia mowa na mowę (ADR-0124, #672) na lokalnym serwerze WebSocket na 127.0.0.1.
//!
//! Bez sieci. Czekanie na zdarzenia ma termin (`poll` w pętli), a serwer testowy raportuje
//! przez kanały; nic nie dowodzi się snem, z wyjątkiem jawnych pauz serwera testowego.
//! Każdy test ma własny serwer.

mod contract;
mod format;
mod health;
mod language;
mod outage;
mod renewal;
mod stop;
mod support;
