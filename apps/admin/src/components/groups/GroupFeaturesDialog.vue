<script setup lang="ts">
/**
 * Funkcje i dane aplikacji dla grupy (ADR-0093, ADR-0104, #471, #582):
 * admin wyłącza zakładki aplikacji pielgrzyma i decyduje, które pozycje
 * (linki dysku, kategorie nagrań, aktualności, dni planu) widzi grupa.
 * Przełącznik włączony = funkcja dostępna; przy włączonej funkcji widać jej
 * pozycje z checkboxami. Zapis: `disabled_features` z wersją rekordu grupy
 * oraz pole `groups` zmienionych pozycji z ich wersjami (optimisticConcurrency).
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import { APP_FEATURE_IDS } from '@ordynariat/shared'
import type { AppFeatureId, Group, Result } from '@ordynariat/shared'
import { useAdminContextStore } from '@/stores/adminContext'
import { adminRepos } from '@/stores/adminSession'

const { t } = useI18n()

const props = defineProps<{ group: Group; pilgrimageId: string }>()
const model = defineModel<boolean>({ required: true })
const emit = defineEmits<{ (e: 'saved'): void }>()

const context = useAdminContextStore()
/** ADR-0117: czat wyłączony dla całej pielgrzymki - flaga grupy tylko do odczytu. */
const pilgrimageChatDisabled = computed(() =>
  Boolean(context.available.find((p) => p.id === props.pilgrimageId)?.chatDisabled),
)

const disabled = ref<AppFeatureId[]>([])
const busy = ref(false)
const loadingData = ref(false)

/** Jedna pozycja danych (link, kategoria, wpis, dzień) z przypisanymi grupami. */
interface DataItem {
  id: string
  label: string
  groups: string[]
  updatedAt?: string
}

interface DataSection {
  key: string
  /** Funkcja, której sekcja dotyczy; brak = sekcja zawsze widoczna (aktualności, plan). */
  feature?: AppFeatureId
  title: string
  items: DataItem[]
  update: (id: string, groups: string[], updatedAt?: string) => Promise<Result<unknown>>
}

const sections = ref<DataSection[]>([])
/** Robocze przypisanie grup per pozycja: id pozycji -> lista id grup. */
const draft = ref<Record<string, string[]>>({})

const isEnabled = (id: AppFeatureId): boolean => !disabled.value.includes(id)

const setEnabled = (id: AppFeatureId, enabled: boolean): void => {
  disabled.value = enabled ? disabled.value.filter((item) => item !== id) : [...disabled.value, id]
}

/** Sekcje funkcji włączonych; aktualności i plan nie mają flagi, więc są zawsze. */
const visibleSections = computed(() =>
  sections.value.filter((section) => !section.feature || isEnabled(section.feature)),
)

const isSelected = (item: DataItem): boolean => (draft.value[item.id] ?? []).includes(props.group.id)

const setSelected = (item: DataItem, selected: boolean): void => {
  const current = draft.value[item.id] ?? []
  draft.value = {
    ...draft.value,
    [item.id]: selected
      ? [...current.filter((id) => id !== props.group.id), props.group.id]
      : current.filter((id) => id !== props.group.id),
  }
}

const changedItems = (section: DataSection): DataItem[] =>
  section.items.filter((item) => {
    const next = [...(draft.value[item.id] ?? [])].sort().join(',')
    return next !== [...item.groups].sort().join(',')
  })

const loadData = async (): Promise<void> => {
  loadingData.value = true
  try {
    const pid = props.pilgrimageId
    const [links, categories, news, days] = await Promise.all([
      adminRepos.driveLinks.list(pid),
      adminRepos.recordings.listCategories(pid),
      adminRepos.news.listPage(pid, { perPage: 500 }),
      adminRepos.planDays.list(pid),
    ])
    const next: DataSection[] = []
    if (links.ok) {
      next.push({
        key: 'dysk',
        feature: 'dysk',
        title: t('groupFeatures.features.dysk'),
        items: links.data.map((link) => ({
          id: link.id,
          label: link.description || link.url,
          groups: link.groups,
          updatedAt: link.updatedAt,
        })),
        update: (id, groups, updatedAt) =>
          adminRepos.driveLinks.update(id, { groups }, { expectedUpdatedAt: updatedAt }),
      })
    }
    if (categories.ok) {
      next.push({
        key: 'nagrania',
        feature: 'nagrania',
        title: t('groupFeatures.features.nagrania'),
        items: categories.data.map((category) => ({
          id: category.id,
          label: category.name,
          groups: category.groups,
          updatedAt: category.updatedAt,
        })),
        update: (id, groups, updatedAt) =>
          adminRepos.recordings.updateCategory(id, { groups }, { expectedUpdatedAt: updatedAt }),
      })
    }
    if (news.ok) {
      next.push({
        key: 'aktualnosci',
        title: t('groupFeatures.features.aktualnosci'),
        items: news.data.items.map((item) => ({
          id: item.id,
          label: item.title,
          groups: item.groups,
          updatedAt: item.updatedAt,
        })),
        update: (id, groups, updatedAt) =>
          adminRepos.news.update(id, { groups }, { expectedUpdatedAt: updatedAt }),
      })
    }
    if (days.ok) {
      next.push({
        key: 'plan',
        title: t('groupFeatures.features.plan'),
        items: days.data.map((day) => ({
          id: day.id,
          label: `${day.dayNumber}. ${day.title || day.date}`,
          groups: day.groups,
          updatedAt: day.updatedAt,
        })),
        update: (id, groups, updatedAt) =>
          adminRepos.planDays.update(id, { groups }, { expectedUpdatedAt: updatedAt }),
      })
    }
    sections.value = next
    const nextDraft: Record<string, string[]> = {}
    for (const section of next) {
      for (const item of section.items) nextDraft[item.id] = [...item.groups]
    }
    draft.value = nextDraft
  } finally {
    loadingData.value = false
  }
}

watch(
  () => [model.value, props.group] as const,
  ([open]) => {
    if (!open) return
    disabled.value = [...(props.group.disabledFeatures ?? [])]
    void loadData()
  },
  { immediate: true },
)

const close = (): void => {
  model.value = false
}

const save = async (): Promise<void> => {
  if (busy.value) return
  busy.value = true
  try {
    const ordered = APP_FEATURE_IDS.filter((id) => disabled.value.includes(id))
    const flagResult = await adminRepos.groups.updateDisabledFeatures(
      props.group.id,
      ordered,
      props.group.updatedAt,
    )
    if (!flagResult.ok) {
      Notify.create({ type: 'negative', message: t('groupFeatures.saveFailed') })
      emit('saved')
      await loadData()
      return
    }
    let failed = 0
    for (const section of sections.value) {
      for (const item of changedItems(section)) {
        const result = await section.update(item.id, draft.value[item.id] ?? [], item.updatedAt)
        if (!result.ok) failed += 1
      }
    }
    if (failed > 0) {
      Notify.create({ type: 'negative', message: t('groupFeatures.dataSaveFailed', { count: failed }) })
      emit('saved')
      await loadData()
      return
    }
    Notify.create({ type: 'positive', message: t('groupFeatures.saved') })
    emit('saved')
    close()
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog :model-value="model" persistent @update:model-value="close">
    <q-card class="admin-dialog-card" data-testid="admin-group-features">
      <q-card-section>
        <div class="text-h6">{{ t('groupFeatures.title', { name: props.group.name }) }}</div>
        <div class="text-body2 text-grey-7">{{ t('groupFeatures.hint') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body">
        <q-list>
          <q-item v-for="id in APP_FEATURE_IDS" :key="id" tag="label" style="min-height: 44px">
            <q-item-section>
              <q-item-label>{{ t(`groupFeatures.features.${id}`) }}</q-item-label>
              <q-item-label v-if="id === 'chat' && pilgrimageChatDisabled" caption>
                {{ t('groupFeatures.chatDisabledByPilgrimage') }}
              </q-item-label>
            </q-item-section>
            <q-item-section side>
              <q-toggle
                :model-value="isEnabled(id)"
                :disable="id === 'chat' && pilgrimageChatDisabled"
                :aria-label="t(`groupFeatures.features.${id}`)"
                :data-testid="`admin-group-feature-${id}`"
                style="min-width: 44px; min-height: 44px"
                @update:model-value="(value) => setEnabled(id, Boolean(value))"
              />
            </q-item-section>
          </q-item>
        </q-list>

        <div v-if="loadingData" class="text-caption text-grey-7 q-mt-sm">
          {{ t('common.loading') }}
        </div>
        <template v-else>
          <q-expansion-item
            v-for="section in visibleSections"
            :key="section.key"
            :label="section.title"
            :data-testid="`admin-group-data-${section.key}`"
            class="q-mt-sm"
          >
            <q-list>
              <q-item v-for="item in section.items" :key="item.id" tag="label" style="min-height: 44px">
                <q-item-section>
                  <q-item-label>{{ item.label }}</q-item-label>
                </q-item-section>
                <q-item-section side>
                  <q-checkbox
                    :model-value="isSelected(item)"
                    :aria-label="item.label"
                    :data-testid="`admin-group-data-${section.key}-${item.id}`"
                    style="min-width: 44px; min-height: 44px"
                    @update:model-value="(value) => setSelected(item, Boolean(value))"
                  />
                </q-item-section>
              </q-item>
              <q-item v-if="section.items.length === 0">
                <q-item-section class="text-caption text-grey-7">
                  {{ t('groupFeatures.noItems') }}
                </q-item-section>
              </q-item>
            </q-list>
          </q-expansion-item>
        </template>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" style="min-height: 44px" @click="close" />
        <q-btn
          color="primary"
          no-caps
          :label="t('common.save')"
          :loading="busy"
          style="min-height: 44px"
          data-testid="admin-group-features-save"
          @click="save"
        />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
