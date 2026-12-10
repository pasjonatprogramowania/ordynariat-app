<script setup lang="ts">
/**
 * Wspólny szkielet ekranu: nagłówek z tytułem, szuflada nawigacji, treść, stopka.
 *
 * Styl wyłącznie z Quasara - zero własnych reguł CSS. Szuflada jest na
 * desktopie stała (`show-if-above`), a na telefonie sterowana modelem
 * `drawerOpen`.
 */
import {
  QBanner,
  QBtn,
  QDrawer,
  QFooter,
  QHeader,
  QIcon,
  QLayout,
  QPageContainer,
  QToolbar,
  QToolbarTitle,
} from 'quasar'
import { nextTick, ref, watch } from 'vue'

withDefaults(
  defineProps<{
    /** Tytuł ekranu. */
    title: string
    /** Opcjonalny data-testid dla nagłówka (E2E). */
    titleTestId?: string
    /** Brak połączenia z internetem - pokazujemy ostrzeżenie. */
    offline?: boolean
    /** Dostępna jest nowa wersja aplikacji - pokazujemy akcję odświeżenia. */
    updateAvailable?: boolean
  }>(),
  { offline: false, updateAvailable: false, titleTestId: undefined },
)

/** Otwartość szuflady (v-model). */
const drawerOpen = defineModel<boolean>('drawerOpen', { default: false })

/** Powrót fokusu na przycisk menu po zamknięciu szuflady (Esc, klik w tło). */
const menuButton = ref<InstanceType<typeof QBtn> | null>(null)
watch(drawerOpen, async (open, wasOpen) => {
  if (open || !wasOpen) return
  await nextTick()
  const el = menuButton.value?.$el
  if (el instanceof HTMLElement) el.focus()
})

const emit = defineEmits<{
  /** Użytkownik poprosił o odświeżenie aplikacji (nowa wersja). */
  refresh: []
}>()
</script>

<template>
  <QLayout view="hHh Lpr lFf" style="height: 100vh; height: 100dvh; overflow: hidden">
    <a class="skip-link" href="#main-content">Przejdź do treści</a>
    <QHeader bordered>
      <QToolbar>
        <QBtn
          ref="menuButton"
          flat
          dense
          icon="mdi-menu"
          class="lt-md"
          aria-label="Otwórz menu"
          @click="drawerOpen = !drawerOpen"
        />
        <QToolbarTitle class="text-h6 ellipsis"
          ><h1 class="text-h6 q-ma-none ellipsis" :data-testid="titleTestId">{{ title }}</h1></QToolbarTitle
        >
        <slot name="actions" />
      </QToolbar>
    </QHeader>

    <QDrawer v-model="drawerOpen" side="left" bordered show-if-above :width="280">
      <slot name="drawer" />
    </QDrawer>

    <QPageContainer style="height: 100vh; height: 100dvh; overflow-y: auto">
      <slot name="status" />

      <QBanner v-if="offline" dense class="bg-warning text-white">
        <template #avatar>
          <QIcon name="mdi-cloud-off-outline" />
        </template>
        Brak sieci. Wyświetlane są dane z ostatniej synchronizacji.
      </QBanner>

      <QBanner v-if="updateAvailable" dense class="bg-info text-white">
        <template #avatar>
          <QIcon name="mdi-update" />
        </template>
        Dostępna jest nowa wersja aplikacji.
        <template #action>
          <QBtn flat dense no-caps label="Odśwież" @click="emit('refresh')" />
        </template>
      </QBanner>

      <main id="main-content" class="q-page" tabindex="-1">
        <slot />
      </main>
    </QPageContainer>

    <QFooter class="lt-md" bordered>
      <slot name="bottom-nav" />
    </QFooter>
  </QLayout>
</template>

<style scoped>
.skip-link {
  position: fixed;
  top: 8px;
  left: 8px;
  z-index: 10000;
  display: inline-flex;
  align-items: center;
  min-height: 44px;
  padding: 8px 12px;
  border-radius: var(--q-radius, 12px);
  background: var(--q-primary);
  color: white;
  transform: translateY(-200%);
  transition: transform 120ms ease;
}

.skip-link:focus-visible {
  transform: translateY(0);
  outline: 2px solid white;
  outline-offset: 2px;
}
</style>
