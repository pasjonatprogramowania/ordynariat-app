<script setup lang="ts" generic="T extends ReorderItem">
/**
 * Lista z uchwytem do przeciągania i przyciskami „w górę / w dół” (ADR-0074, #436, #500).
 *
 * Komponent nie zna zapisu: emituje `move(id, toIndex)`, a rodzic zmienia kolejność.
 * Przeciąganie idzie zdarzeniami wskaźnika, bo przeciąganie HTML5 nie działa dotykiem
 * na iOS Safari ani w Android WebView. Przyciski są drogą dla klawiatury i czytnika ekranu.
 */
import { nextTick, ref } from 'vue'

export interface ReorderItem {
  id: string
  /** Nazwa wiersza; używana w etykietach przycisków dla czytnika ekranu. */
  label: string
}

interface Drag {
  id: string
  index: number
  pointerId: number
  startY: number
  /** Środki wierszy w chwili startu gestu (układ nie zmienia się w trakcie przeciągania). */
  centers: number[]
  offset: number
}

const props = withDefaults(
  defineProps<{
    items: readonly T[]
    testIdPrefix?: string
    rowTestId?: string
    rowClass?: string
    handleIcon?: string
    upIcon?: string
    downIcon?: string
    moveUpLabel?: (item: T) => string
    moveDownLabel?: (item: T) => string
    readonly?: boolean
    disabled?: boolean
    separator?: boolean
  }>(),
  {
    testIdPrefix: 'reorder',
    rowTestId: undefined,
    rowClass: undefined,
    handleIcon: 'mdi-drag-vertical',
    upIcon: 'mdi-chevron-up',
    downIcon: 'mdi-chevron-down',
    moveUpLabel: (item: ReorderItem) => `Przesuń w górę: ${item.label}`,
    moveDownLabel: (item: ReorderItem) => `Przesuń w dół: ${item.label}`,
    readonly: false,
    disabled: false,
    separator: false,
  },
)
const emit = defineEmits<{ move: [id: string, toIndex: number] }>()

const rootRef = ref<HTMLElement | null>(null)
const drag = ref<Drag | null>(null)

const findRow = (id: string): Element | null => {
  const rows = rootRef.value?.querySelectorAll<HTMLElement>('[data-reorder-id]')
  if (rows) {
    for (const el of rows) {
      if (el.dataset.reorderId === id) return el
    }
  }
  return rootRef.value?.querySelector(`[data-testid="${props.testIdPrefix}-row-${id}"]`) ?? null
}

const rowCenters = (): number[] =>
  props.items.map((item) => {
    const rect = findRow(item.id)?.getBoundingClientRect()
    return rect ? rect.top + rect.height / 2 : 0
  })

/** Próg przesunięcia to środek odstępu między sąsiednimi wierszami, więc upuszczenie na środku sąsiada zawsze go mija. */
const targetIndex = (current: Drag, dy: number): number => {
  const center = (current.centers[current.index] ?? 0) + dy
  if (dy === 0) return current.index
  return current.centers.reduce((count, c, j) => {
    if (j === current.index) return count
    if (dy > 0 && j > current.index) {
      const threshold = ((current.centers[j - 1] ?? c) + c) / 2
      return center >= threshold ? count + 1 : count
    }
    if (dy < 0 && j < current.index) {
      const threshold = (c + (current.centers[j + 1] ?? c)) / 2
      return center > threshold ? count + 1 : count
    }
    return j < current.index ? count + 1 : count
  }, 0)
}

const onPointerDown = (item: ReorderItem, index: number, event: PointerEvent): void => {
  // Gest rozpoczyna tylko główny przycisk (lewy w myszy, dotyk, pióro); prawy nie przeciąga.
  if (event.button !== 0) return
  if (props.readonly || props.disabled || props.items.length < 2) return
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.setPointerCapture(event.pointerId)
  drag.value = {
    id: item.id,
    index,
    pointerId: event.pointerId,
    startY: event.clientY,
    centers: rowCenters(),
    offset: 0,
  }
}

const onPointerMove = (event: PointerEvent): void => {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  drag.value = { ...current, offset: event.clientY - current.startY }
}

/** Zdarzenia z innego palca nie kończą cudzego gestu (pointerId musi się zgadzać). */
const onPointerUp = (event: PointerEvent): void => {
  const current = drag.value
  if (!current || event.pointerId !== current.pointerId) return
  drag.value = null
  const to = targetIndex(current, event.clientY - current.startY)
  if (to !== current.index) emit('move', current.id, to)
}

const onPointerCancel = (event: PointerEvent): void => {
  if (drag.value?.pointerId === event.pointerId) drag.value = null
}

const rowStyle = (id: string): Record<string, string> | undefined =>
  drag.value?.id === id ? { transform: `translateY(${drag.value.offset}px)` } : undefined

/**
 * Przestawienie przenosi węzeł wiersza w DOM, więc przeglądarka gubi fokus z przycisku.
 * Po odświeżeniu wracamy na przycisk tego samego wiersza; gdy ten się wyłączył na krawędzi,
 * na przycisk w przeciwnym kierunku.
 */
const moveRow = (id: string, toIndex: number, direction: 'up' | 'down'): void => {
  if (props.readonly || props.disabled) return
  emit('move', id, toIndex)
  const opposite = direction === 'up' ? 'down' : 'up'
  void nextTick(() => {
    const root = rootRef.value
    const same = root?.querySelector<HTMLElement>(`[data-testid="${props.testIdPrefix}-${direction}-${id}"]`)
    const other = root?.querySelector<HTMLElement>(`[data-testid="${props.testIdPrefix}-${opposite}-${id}"]`)
    const target = same?.getAttribute('aria-disabled') === 'true' ? other : same
    target?.focus()
  })
}

/**
 * Przytrzymany Enter powtarza kliknięcie. Po przestawieniu na krawędzi fokus wraca na przycisk
 * w przeciwnym kierunku, więc powtórki przerzucałyby wiersz tam i z powrotem; je blokujemy.
 */
const onMoveKeydown = (event: KeyboardEvent): void => {
  if (event.key === 'Enter' && event.repeat) event.preventDefault()
}
</script>

<template>
  <div ref="rootRef" :class="separator ? 'q-list q-list--separator' : undefined">
    <q-item
      v-for="(item, index) in items"
      :key="item.id"
      :data-reorder-id="item.id"
      :data-testid="rowTestId ?? `${testIdPrefix}-row-${item.id}`"
      class="reorder-row"
      :class="[rowClass, { 'reorder-row--dragging shadow-4': drag?.id === item.id }]"
      :style="rowStyle(item.id)"
    >
      <q-item-section v-if="$slots.prepend" side>
        <slot name="prepend" :item="item" />
      </q-item-section>
      <q-item-section v-if="!readonly" side>
        <q-btn
          flat
          round
          no-caps
          :icon="handleIcon"
          :disable="disabled || items.length < 2"
          class="reorder-touch reorder-handle"
          tabindex="-1"
          aria-hidden="true"
          :data-testid="`${testIdPrefix}-handle-${item.id}`"
          @pointerdown="onPointerDown(item, index, $event)"
          @pointermove="onPointerMove"
          @pointerup="onPointerUp"
          @pointercancel="onPointerCancel"
        />
      </q-item-section>
      <q-item-section>
        <slot :item="item" />
      </q-item-section>
      <q-item-section v-if="!readonly || $slots.actions" side>
        <div class="row no-wrap items-center">
          <template v-if="!readonly">
            <q-btn
              flat
              round
              no-caps
              :icon="upIcon"
              class="reorder-touch"
              :disable="disabled || index === 0"
              :aria-label="moveUpLabel(item)"
              :data-testid="`${testIdPrefix}-up-${item.id}`"
              @click="moveRow(item.id, index - 1, 'up')"
              @keydown="onMoveKeydown"
            />
            <q-btn
              flat
              round
              no-caps
              :icon="downIcon"
              class="reorder-touch"
              :disable="disabled || index === items.length - 1"
              :aria-label="moveDownLabel(item)"
              :data-testid="`${testIdPrefix}-down-${item.id}`"
              @click="moveRow(item.id, index + 1, 'down')"
              @keydown="onMoveKeydown"
            />
          </template>
          <slot name="actions" :item="item" />
        </div>
      </q-item-section>
    </q-item>
  </div>
</template>

<style scoped>
/* Strefa dotyku min. 44×44 px (AGENTS.md § 14). */
.reorder-touch {
  min-width: 44px;
  min-height: 44px;
}
/* Uchwyt przejmuje gest pionowy, zamiast przewijać stronę na telefonie. */
.reorder-handle {
  touch-action: none;
  cursor: grab;
}
.reorder-row {
  min-height: 44px;
}
.reorder-row--dragging {
  position: relative;
  z-index: 1;
  opacity: 0.92;
  background: var(--q-surface);
}
.reorder-row--dragging .reorder-handle {
  cursor: grabbing;
}
</style>
