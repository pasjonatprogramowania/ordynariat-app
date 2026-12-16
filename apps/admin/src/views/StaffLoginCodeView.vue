<script setup lang="ts">
/**
 * „Kod logowania” (ADR-0097) - personel generuje jednorazowy kod OTP
 * dla osoby, która nie może odebrać e-maila.
 *
 * Zakres wyboru osoby wynosi serwer: admin szuka w kontach użytkowników,
 * opiekun wyłącznie w uczestnikach własnej grupy (reguły `participants`,
 * ADR-0042). Kod pokazujemy raz, z czasem ważności i przyciskiem kopiowania;
 * nigdzie go nie zapisujemy.
 */
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { copyToClipboard, Notify } from 'quasar'
import type { StaffLoginCode } from '@ordynariat/shared'
import { adminRepos, useAdminSessionStore } from '@/stores/adminSession'

const { t } = useI18n()
const session = useAdminSessionStore()

interface PersonOption {
  id: string
  label: string
  detail: string
}

/** Opiekun wybiera spośród uczestników swojej grupy, admin - spośród kont. */
const isGuardianOnly = computed(() => !session.isAdmin && session.isGuardian)
const pilgrimageId = computed(() => session.user?.assignedPilgrimage ?? '')

const search = ref('')
const options = ref<PersonOption[]>([])
const loading = ref(false)
const error = ref('')
const selectedId = ref('')
const selectedLabel = ref('')
const generated = ref<StaffLoginCode | null>(null)
const generating = ref(false)

/** Escapowanie cudzysłowu w filtrze PocketBase. */
const esc = (value: string): string => value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')

const loadPeople = async (): Promise<void> => {
  error.value = ''
  loading.value = true
  try {
    const q = search.value.trim()
    if (isGuardianOnly.value) {
      if (!pilgrimageId.value) {
        error.value = t('staffLoginCode.noPilgrimage')
        options.value = []
        return
      }
      // Konta bez powiązanego uczestnika nie mają czego logować.
      const filters = ['user != ""']
      if (q) {
        filters.push(`(first_name ~ "${esc(q)}" || last_name ~ "${esc(q)}" || email ~ "${esc(q)}")`)
      }
      const result = await adminRepos.participants.listPage(pilgrimageId.value, {
        perPage: 20,
        sort: 'last_name',
        filter: filters.join(' && '),
      })
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      const seen = new Set<string>()
      options.value = result.data.items
        .filter((item) => item.user && !seen.has(item.user) && seen.add(item.user))
        .map((item) => ({
          id: String(item.user),
          label: `${item.firstName} ${item.lastName}`.trim(),
          detail: item.email,
        }))
    } else {
      const filter = q ? `(email ~ "${esc(q)}" || name ~ "${esc(q)}")` : ''
      const result = await adminRepos.users.listPage({
        perPage: 20,
        sort: 'email',
        ...(filter ? { filter } : {}),
      })
      if (!result.ok) {
        error.value = result.error.message
        return
      }
      options.value = result.data.items.map((item) => ({
        id: item.id,
        label: item.email,
        detail: [item.name, item.role].filter(Boolean).join(' · '),
      }))
    }
  } finally {
    loading.value = false
  }
}

let searchTimer = 0
watch(search, () => {
  window.clearTimeout(searchTimer)
  searchTimer = window.setTimeout(() => void loadPeople(), 300)
})

const select = (option: PersonOption): void => {
  selectedId.value = option.id
  selectedLabel.value = option.label
  generated.value = null
}

const generate = async (): Promise<void> => {
  if (!selectedId.value) return
  error.value = ''
  generating.value = true
  try {
    const result = await adminRepos.users.staffLoginCode(selectedId.value)
    if (!result.ok) {
      error.value = result.error.message
      return
    }
    generated.value = result.data
  } finally {
    generating.value = false
  }
}

const formatExpiry = (value: string): string => {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString()
}

const copyCode = async (): Promise<void> => {
  if (!generated.value) return
  try {
    await copyToClipboard(generated.value.code)
    Notify.create({ type: 'positive', message: t('staffLoginCode.copied') })
  } catch {
    Notify.create({ type: 'negative', message: t('staffLoginCode.copyFailed') })
  }
}

onMounted(() => {
  void loadPeople()
})
</script>

<template>
  <div class="q-layout-padding">
    <p class="text-body2 text-grey-7 q-mb-md">{{ t('staffLoginCode.hint') }}</p>

    <q-banner v-if="error" dense class="bg-negative text-white q-mb-md" data-testid="staff-login-code-error">
      {{ error }}
      <template #action>
        <q-btn flat no-caps :label="t('common.retry')" @click="loadPeople" />
      </template>
    </q-banner>

    <q-input
      v-model="search"
      outlined
      clearable
      :label="t('staffLoginCode.search')"
      :loading="loading"
      data-testid="staff-login-code-search"
    >
      <template #prepend>
        <q-icon name="mdi-magnify" />
      </template>
    </q-input>

    <q-list separator bordered class="q-mt-md staff-login-code-list">
      <q-item
        v-for="option in options"
        :key="option.id"
        clickable
        :active="selectedId === option.id"
        class="staff-login-code-row"
        :data-testid="`staff-login-code-person-${option.id}`"
        @click="select(option)"
      >
        <q-item-section>
          <q-item-label>{{ option.label }}</q-item-label>
          <q-item-label caption>{{ option.detail }}</q-item-label>
        </q-item-section>
        <q-item-section v-if="selectedId === option.id" side>
          <q-icon name="mdi-check" color="primary" />
        </q-item-section>
      </q-item>
      <q-item v-if="!loading && options.length === 0">
        <q-item-section class="text-grey-7">{{ t('staffLoginCode.empty') }}</q-item-section>
      </q-item>
    </q-list>

    <q-btn
      unelevated
      no-caps
      color="primary"
      class="full-width q-mt-md staff-login-code-action"
      :label="t('staffLoginCode.generate')"
      :disable="!selectedId"
      :loading="generating"
      data-testid="staff-login-code-generate"
      @click="generate"
    />

    <q-card v-if="generated" flat bordered class="q-mt-lg">
      <q-card-section class="text-center">
        <div class="text-caption text-grey-7">
          {{ t('staffLoginCode.codeFor', { person: selectedLabel }) }}
        </div>
        <div class="text-h3 q-my-sm staff-login-code-value" data-testid="staff-login-code-value">
          {{ generated.code }}
        </div>
        <div class="text-body2" data-testid="staff-login-code-expiry">
          {{ t('staffLoginCode.expiresAt', { at: formatExpiry(generated.expiresAt) }) }}
        </div>
      </q-card-section>
      <q-card-actions align="center">
        <q-btn
          outline
          no-caps
          color="primary"
          icon="mdi-content-copy"
          :label="t('staffLoginCode.copy')"
          class="staff-login-code-action"
          data-testid="staff-login-code-copy"
          @click="copyCode"
        />
      </q-card-actions>
    </q-card>
  </div>
</template>

<style scoped>
.staff-login-code-list {
  max-height: 320px;
  overflow-y: auto;
}

/* Cele dotykowe 44x44 (AGENTS.md § 14). */
.staff-login-code-row {
  min-height: 44px;
}

.staff-login-code-action {
  min-width: 44px;
  min-height: 44px;
}

.staff-login-code-value {
  letter-spacing: 0.25em;
  font-variant-numeric: tabular-nums;
}
</style>
