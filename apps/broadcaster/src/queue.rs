//! Kolejka wypowiedzi z backpressure (ADR-0070 pkt 4, ADR-0103 pkt 1).
//!
//! Przy zatorze (STT/MT/TTS wolniejsze niż mowa) najstarszy fragment jest jawnie
//! pomijany, a licznik pominięć trafia do UI — zamiast rosnącego opóźnienia.

use std::collections::VecDeque;

/// Kolejka o stałej pojemności, która przy przepełnieniu odrzuca najstarszy element.
#[derive(Debug)]
pub struct DropOldestQueue<T> {
    capacity: usize,
    items: VecDeque<T>,
    dropped: u64,
}

impl<T> DropOldestQueue<T> {
    /// Pojemność musi być większa od zera.
    pub fn new(capacity: usize) -> Self {
        assert!(capacity > 0, "pojemność kolejki musi być > 0");
        Self {
            capacity,
            items: VecDeque::with_capacity(capacity),
            dropped: 0,
        }
    }

    /// Dodaje element; zwraca odrzucony najstarszy, jeśli kolejka była pełna.
    pub fn push(&mut self, item: T) -> Option<T> {
        let evicted = if self.items.len() == self.capacity {
            self.dropped += 1;
            self.items.pop_front()
        } else {
            None
        };
        self.items.push_back(item);
        evicted
    }

    /// Najstarszy oczekujący element.
    pub fn pop(&mut self) -> Option<T> {
        self.items.pop_front()
    }

    /// Liczba oczekujących elementów.
    pub fn len(&self) -> usize {
        self.items.len()
    }

    /// Czy kolejka jest pusta.
    pub fn is_empty(&self) -> bool {
        self.items.is_empty()
    }

    /// Ile elementów pominięto od startu (licznik w UI).
    pub fn dropped(&self) -> u64 {
        self.dropped
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn keeps_fifo_order_below_capacity() {
        let mut q = DropOldestQueue::new(3);
        assert_eq!(q.push(1), None);
        assert_eq!(q.push(2), None);
        assert_eq!(q.pop(), Some(1));
        assert_eq!(q.pop(), Some(2));
        assert_eq!(q.pop(), None);
        assert_eq!(q.dropped(), 0);
    }

    #[test]
    fn drops_oldest_when_full_and_counts() {
        let mut q = DropOldestQueue::new(2);
        q.push(1);
        q.push(2);
        assert_eq!(q.push(3), Some(1));
        assert_eq!(q.push(4), Some(2));
        assert_eq!(q.dropped(), 2);
        assert_eq!(q.len(), 2);
        assert_eq!(q.pop(), Some(3));
        assert_eq!(q.pop(), Some(4));
        assert!(q.is_empty());
    }

    #[test]
    #[should_panic(expected = "pojemność")]
    fn zero_capacity_is_rejected() {
        let _ = DropOldestQueue::<u8>::new(0);
    }
}
