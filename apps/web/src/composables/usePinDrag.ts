/**
 * Przeciąganie uchwytem w liście przypiętych zakładek (ADR-0072).
 *
 * Zdarzenia wskaźnika działają myszą i dotykiem. Uchwyt ma `touch-action: none`,
 * więc przewijanie listy działa poza nim. Wiersz podąża za palcem, a kolejność
 * zmienia się dopiero po upuszczeniu (wtedy `onDrop`).
 */
import { ref, type Ref } from 'vue'

/**
 * Indeks, na który upuszczono wiersz: przesunięcie w pikselach zaokrąglone do pełnych wierszy
 * i przycięte do listy. Krok zerowy (wiersz bez wymiaru) nie przesuwa.
 */
export const dropIndex = (from: number, dy: number, step: number, count: number): number => {
  if (step <= 0) return from
  const target = from + Math.round(dy / step)
  return Math.min(Math.max(target, 0), count - 1)
}

export interface PinDrag {
  /** Indeks przeciąganego wiersza albo `null`, gdy nic nie jest przeciągane. */
  dragging: Ref<number | null>
  /** Przesunięcie przeciąganego wiersza w pikselach w pionie. */
  offset: Ref<number>
  start: (event: PointerEvent, index: number, rowHeight: number) => void
  move: (event: PointerEvent) => void
  end: (event: PointerEvent) => void
  cancel: (event: PointerEvent) => void
}

/**
 * @param count liczba przypiętych w chwili upuszczenia (lista może się zmienić w trakcie)
 * @param onDrop wywoływane, gdy wiersz trafił na inną pozycję
 */
export const usePinDrag = (count: () => number, onDrop: (from: number, to: number) => void): PinDrag => {
  const dragging = ref<number | null>(null)
  const offset = ref(0)
  let pointerId = -1
  let startY = 0
  let step = 0

  const reset = (): void => {
    dragging.value = null
    offset.value = 0
  }

  const start = (event: PointerEvent, index: number, rowHeight: number): void => {
    pointerId = event.pointerId
    startY = event.clientY
    step = rowHeight
    dragging.value = index
    offset.value = 0
    const target = event.currentTarget
    if (target instanceof HTMLElement) target.setPointerCapture(event.pointerId)
  }

  const move = (event: PointerEvent): void => {
    if (dragging.value === null || event.pointerId !== pointerId) return
    offset.value = event.clientY - startY
  }

  const end = (event: PointerEvent): void => {
    if (dragging.value === null || event.pointerId !== pointerId) return
    const from = dragging.value
    const to = dropIndex(from, offset.value, step, count())
    reset()
    if (to !== from) onDrop(from, to)
  }

  const cancel = (event: PointerEvent): void => {
    if (dragging.value === null || event.pointerId !== pointerId) return
    reset()
  }

  return { dragging, offset, start, move, end, cancel }
}
