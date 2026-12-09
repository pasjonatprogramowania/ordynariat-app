import { describe, expect, it, vi } from 'vitest'
import { dropIndex, usePinDrag } from '../usePinDrag'

/** Zdarzenie wskaźnika na uchwycie - tylko pola, których używa kompozycja. */
const pointer = (pointerId: number, clientY: number): PointerEvent =>
  ({ pointerId, clientY, currentTarget: null }) as unknown as PointerEvent

/** Krok to wysokość wiersza listy (px). Przeciągnięcie liczy się do najbliższego wiersza. */
describe('dropIndex - pozycja upuszczenia przeciąganego wiersza', () => {
  it('bez ruchu zostaje na miejscu', () => {
    expect(dropIndex(2, 0, 56, 5)).toBe(2)
  })

  it('przeciągnięcie o jeden wiersz w dół i w górę', () => {
    expect(dropIndex(0, 56, 56, 5)).toBe(1)
    expect(dropIndex(3, -60, 56, 5)).toBe(2)
  })

  it('zaokrągla do najbliższego wiersza (mniej niż pół wiersza nie przesuwa)', () => {
    expect(dropIndex(0, 20, 56, 5)).toBe(0)
    expect(dropIndex(0, 40, 56, 5)).toBe(1)
  })

  it('nie wychodzi poza pierwszą i ostatnią pozycję', () => {
    expect(dropIndex(0, -200, 56, 5)).toBe(0)
    expect(dropIndex(4, 300, 56, 5)).toBe(4)
  })

  it('zerowy krok (wiersz bez wymiaru) nie przesuwa', () => {
    expect(dropIndex(2, 100, 0, 5)).toBe(2)
  })
})

describe('usePinDrag - przeciąganie uchwytem', () => {
  it('upuszczenie o wiersz niżej wywołuje onDrop z nowym indeksem', () => {
    const onDrop = vi.fn()
    const drag = usePinDrag(() => 5, onDrop)
    drag.start(pointer(1, 100), 0, 56)
    drag.move(pointer(1, 160))
    expect(drag.offset.value).toBe(60)
    expect(drag.dragging.value).toBe(0)
    drag.end(pointer(1, 160))
    expect(onDrop).toHaveBeenCalledWith(0, 1)
    expect(drag.dragging.value).toBeNull()
    expect(drag.offset.value).toBe(0)
  })

  it('upuszczenie bez zmiany pozycji nie wywołuje onDrop', () => {
    const onDrop = vi.fn()
    const drag = usePinDrag(() => 5, onDrop)
    drag.start(pointer(1, 100), 2, 56)
    drag.move(pointer(1, 110))
    drag.end(pointer(1, 110))
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('anulowanie (pointercancel) czyści stan i nie przesuwa', () => {
    const onDrop = vi.fn()
    const drag = usePinDrag(() => 5, onDrop)
    drag.start(pointer(1, 100), 0, 56)
    drag.move(pointer(1, 300))
    drag.cancel(pointer(1, 300))
    expect(onDrop).not.toHaveBeenCalled()
    expect(drag.dragging.value).toBeNull()
  })

  it('inny wskaźnik (drugi palec) nie wpływa na przeciąganie', () => {
    const onDrop = vi.fn()
    const drag = usePinDrag(() => 5, onDrop)
    drag.start(pointer(1, 100), 0, 56)
    drag.move(pointer(2, 400))
    expect(drag.offset.value).toBe(0)
    drag.end(pointer(2, 400))
    expect(onDrop).not.toHaveBeenCalled()
    expect(drag.dragging.value).toBe(0)
  })
})
