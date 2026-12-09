<script setup lang="ts">
/**
 * Okno zapisów na aktywną pielgrzymkę - odpowiednik zakładki „Zapis" u pielgrzyma.
 * Zapisuje tylko pola zapisów rekordu pielgrzymki (reszta bez zmian); blokada
 * współbieżności przez `expectedUpdatedAt`, jak w pozostałych formularzach panelu.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import EmptyState from '@ordynariat/ui/EmptyState.vue'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'
import { useAdminViewModeStore } from '@/stores/viewMode'

const { t } = useI18n()
const context = useAdminContextStore()
const session = useAdminSessionStore()
const viewMode = useAdminViewModeStore()

const open = ref(false)
const opensAt = ref('')
const closesAt = ref('')
const busy = ref(false)
const error = ref('')

const readOnly = computed(() => viewMode.isPreview || !session.canEdit)

/** Data z ISO (`2026-03-01T00:00:00Z`) do pola `type="date"`. */
const toDateInput = (value: string | undefined): string => (value ? value.slice(0, 10) : '')

/** Pola rekordu pielgrzymki używane przez formularz zapisów. */
interface EnrollmentRecord {
  id: string
  /** Opcjonalny jak w `Pilgrimage` (packages/shared); bez niego nie ma tokenu współbieżności. */
  updatedAt?: string
  enrollmentOpen?: boolean
  enrollmentOpensAt?: string
  enrollmentClosesAt?: string
}

/** Stan z serwera, na którym oparto formularz: punkt odniesienia dla wykrycia zmian i blokady współbieżności. */
const loaded = ref<{
  id: string
  updatedAt?: string
  open: boolean
  opensAt: string
  closesAt: string
} | null>(null)

/** Niezapisane zmiany względem `loaded`; przeładowanie ich nie kasuje. */
const dirty = computed(
  () =>
    !loaded.value ||
    open.value !== loaded.value.open ||
    opensAt.value !== loaded.value.opensAt ||
    closesAt.value !== loaded.value.closesAt,
)

/** Wczytuje pola z rekordu i zapamiętuje go jako punkt odniesienia. */
const fill = (pilgrimage: EnrollmentRecord): void => {
  open.value = pilgrimage.enrollmentOpen ?? false
  opensAt.value = toDateInput(pilgrimage.enrollmentOpensAt)
  closesAt.value = toDateInput(pilgrimage.enrollmentClosesAt)
  loaded.value = {
    id: pilgrimage.id,
    updatedAt: pilgrimage.updatedAt,
    open: open.value,
    opensAt: opensAt.value,
    closesAt: closesAt.value,
  }
  error.value = ''
}

/** Przeładowanie kontekstu: ta sama pielgrzymka zachowuje niezapisane zmiany, inna ładuje się od nowa. */
watch(
  () => context.active,
  (pilgrimage) => {
    if (!pilgrimage) return
    if (pilgrimage.id !== loaded.value?.id || !dirty.value) fill(pilgrimage)
  },
  { immediate: true },
)

const save = async (): Promise<void> => {
  const base = loaded.value
  if (!base) return
  busy.value = true
  error.value = ''
  try {
    const result = await adminRepos.pilgrimages.update(
      base.id,
      {
        enrollmentOpen: open.value,
        // Pusty ciąg czyści datę na serwerze; `undefined` zostawiałoby starą wartość.
        enrollmentOpensAt: opensAt.value,
        enrollmentClosesAt: closesAt.value,
      },
      { expectedUpdatedAt: base.updatedAt },
    )
    if (!result.ok) {
      error.value = result.error.message || t('common.error')
      return
    }
    Notify.create({ type: 'positive', message: t('signupAdmin.saved') })
    // Zapisany stan jest nowym punktem odniesienia, inaczej kolejny zapis dostałby konflikt z własnym zapisem.
    fill(result.data)
    await context.load()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <div class="q-layout-padding" data-testid="admin-signup">
    <div class="text-h6 q-mb-sm">{{ t('signupAdmin.title') }}</div>
    <p class="text-body2 q-mb-md">{{ t('signupAdmin.hint') }}</p>

    <EmptyState v-if="!context.active" icon="mdi-flag-variant-outline" :title="t('signupAdmin.noContext')" />

    <template v-else>
      <q-banner
        v-if="error"
        class="bg-negative text-white q-mb-md"
        role="alert"
        data-testid="admin-signup-error"
      >
        {{ error }}
      </q-banner>

      <div class="signup-form">
        <q-toggle
          v-model="open"
          :disable="readOnly"
          :label="t('signupAdmin.open')"
          class="signup-touch"
          data-testid="admin-signup-open"
        />
        <q-input
          v-model="opensAt"
          type="date"
          :disable="readOnly"
          :label="t('signupAdmin.opensAt')"
          outlined
          stack-label
          data-testid="admin-signup-opens-at"
        />
        <q-input
          v-model="closesAt"
          type="date"
          :disable="readOnly"
          :label="t('signupAdmin.closesAt')"
          outlined
          stack-label
          data-testid="admin-signup-closes-at"
        />
      </div>

      <div v-if="!readOnly" class="signup-actions q-mt-md">
        <q-btn
          color="primary"
          no-caps
          class="full-width signup-touch"
          :label="t('common.save')"
          :loading="busy"
          data-testid="admin-signup-save"
          @click="save"
        />
      </div>
    </template>
  </div>
</template>

<style scoped>
/* Cel dotyku 44x44 px (AGENTS § 14.1). */
.signup-touch {
  min-height: 44px;
}

.signup-form {
  display: grid;
  gap: 12px;
}

.signup-actions {
  position: sticky;
  bottom: 0;
  padding-bottom: env(safe-area-inset-bottom);
}
</style>
