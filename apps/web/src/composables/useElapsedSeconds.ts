import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/**
 * Zlicza pełne sekundy trwania bieżącej operacji modelu AI.
 * Resetuje licznik przy starcie i czyści timer po zakończeniu lub odmontowaniu widoku.
 */
export function useElapsedSeconds(active: () => boolean): Ref<number> {
  const seconds = ref(0)
  let timer: ReturnType<typeof setInterval> | null = null

  const stop = (): void => {
    if (timer !== null) {
      clearInterval(timer)
      timer = null
    }
  }

  watch(
    active,
    (running) => {
      stop()
      seconds.value = 0
      if (!running) return
      const startedAt = Date.now()
      timer = setInterval(() => {
        seconds.value = Math.floor((Date.now() - startedAt) / 1000)
      }, 1000)
    },
    { immediate: true },
  )

  onBeforeUnmount(stop)

  return seconds
}
