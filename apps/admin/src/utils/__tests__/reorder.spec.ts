import { describe, expect, it, vi } from 'vitest'
import { moveItem, nextSortOrder, persistSortOrder, sortByOrder } from '../reorder'

describe('admin reorder utils (#500)', () => {
  it('moveItem przenosi element na nowy indeks i nie mutuje wejścia', () => {
    const input = [{ id: 'a' }, { id: 'b' }, { id: 'c' }]
    expect(moveItem(input, 'a', 2).map((x) => x.id)).toEqual(['b', 'c', 'a'])
    expect(moveItem(input, 'c', 0).map((x) => x.id)).toEqual(['c', 'a', 'b'])
    expect(moveItem(input, 'missing', 1).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(input.map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })

  it('nextSortOrder zwraca max + 1 lub 0 dla pustej listy', () => {
    expect(nextSortOrder([])).toBe(0)
    expect(nextSortOrder([{ sortOrder: undefined }])).toBe(0)
    expect(nextSortOrder([{ sortOrder: 0 }, { sortOrder: 4 }, { sortOrder: 2 }])).toBe(5)
  })

  it('sortByOrder sortuje po sortOrder z tie-breakerem', () => {
    const rows = [
      { id: '3', name: 'A', sortOrder: undefined },
      { id: '2', name: 'B', sortOrder: 1 },
      { id: '1', name: 'Z', sortOrder: 0 },
      { id: '4', name: 'C', sortOrder: 1 },
    ]
    expect(sortByOrder(rows, (a, b) => a.name.localeCompare(b.name, 'pl')).map((r) => r.id)).toEqual([
      '1',
      '2',
      '4',
      '3',
    ])
  })

  it('persistSortOrder zapisuje kolejne indeksy tylko dla zmienionych pozycji i przerywa na pierwszym błędzie', async () => {
    const prev = [
      { id: 'a', sortOrder: 0, updatedAt: 't1' },
      { id: 'b', sortOrder: 1, updatedAt: 't2' },
      { id: 'c', sortOrder: 2, updatedAt: 't3' },
    ]
    const next = [prev[1]!, prev[0]!, prev[2]!]
    const update = vi.fn(async () => ({ ok: true }))

    const okResult = await persistSortOrder(prev, next, update)
    expect(okResult).toEqual({ ok: true, updatedCount: 2 })
    expect(update).toHaveBeenNthCalledWith(1, 'b', 0, 't2')
    expect(update).toHaveBeenNthCalledWith(2, 'a', 1, 't1')

    const failing = vi
      .fn<(...args: unknown[]) => Promise<{ ok: boolean }>>()
      .mockResolvedValueOnce({ ok: false })
      .mockResolvedValueOnce({ ok: true })
    const failResult = await persistSortOrder(prev, next, failing)
    expect(failResult).toEqual({ ok: false, updatedCount: 0 })
    expect(failing).toHaveBeenCalledTimes(1)
  })

  it('persistSortOrder używa istniejących unikalnych slotów w zmienionym oknie bez ruszania reszty listy', async () => {
    const prev = [
      { id: 'a', sortOrder: -100, updatedAt: 't1' },
      { id: 'b', sortOrder: -99, updatedAt: 't2' },
      { id: 'c', sortOrder: -10, updatedAt: 't3' },
      { id: 'd', sortOrder: 0, updatedAt: 't4' },
      { id: 'e', sortOrder: 0, updatedAt: 't5' },
    ]
    const next = [prev[1]!, prev[0]!, prev[2]!, prev[3]!, prev[4]!]
    const update = vi.fn(async () => ({ ok: true }))

    const result = await persistSortOrder(prev, next, update)
    expect(result).toEqual({ ok: true, updatedCount: 2 })
    expect(update).toHaveBeenCalledTimes(2)
    expect(update).toHaveBeenNthCalledWith(1, 'b', -100, 't2')
    expect(update).toHaveBeenNthCalledWith(2, 'a', -99, 't1')
  })

  it('persistSortOrder przechodzi na gęste 0..N-1 przy duplikatach lub braku sortOrder i pomija identyczną kolejność', async () => {
    const identical = [
      { id: 'a', sortOrder: 5 },
      { id: 'b', sortOrder: 9 },
    ]
    const noopUpdate = vi.fn(async () => ({ ok: true }))
    expect(await persistSortOrder(identical, [...identical], noopUpdate)).toEqual({
      ok: true,
      updatedCount: 0,
    })
    expect(noopUpdate).not.toHaveBeenCalled()

    const tied = [
      { id: 'a', sortOrder: 0, updatedAt: 't1' },
      { id: 'b', sortOrder: 0, updatedAt: 't2' },
      { id: 'c', updatedAt: 't3' },
    ]
    const update = vi.fn(async () => ({ ok: true }))
    const res = await persistSortOrder(tied, [tied[1]!, tied[0]!, tied[2]!], update)
    expect(res).toEqual({ ok: true, updatedCount: 3 })
    expect(update).toHaveBeenNthCalledWith(1, 'b', 0, 't2')
    expect(update).toHaveBeenNthCalledWith(2, 'a', 1, 't1')
    expect(update).toHaveBeenNthCalledWith(3, 'c', 2, 't3')
  })
})
