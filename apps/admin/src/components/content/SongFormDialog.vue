<script setup lang="ts">
/**
 * Dialog formularza pieśni (E3-08) - tworzenie i edycja.
 * Walidacja zod (`songFormSchema`), akordy blokują zapis przy błędach.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Notify } from 'quasar'
import {
  canPublishContent,
  CHORD_DICTIONARY,
  slugify,
  songFormSchema,
  validateSongChords,
} from '@ordynariat/shared'
import type { Song, SongLine } from '@ordynariat/shared'
import { adminRepos } from '@/stores/adminSession'
import SongLinesEditor from './SongLinesEditor.vue'

const { t } = useI18n()

const props = defineProps<{
  modelValue: boolean
  pilgrimageId: string
  song?: Song | null
}>()

const emit = defineEmits<{
  (e: 'update:modelValue', value: boolean): void
  (e: 'saved'): void
}>()

const open = computed({
  get: () => props.modelValue,
  set: (v: boolean) => emit('update:modelValue', v),
})

const isEdit = computed(() => Boolean(props.song))
/** Bramka publikacji (ADR-0018) - formularz nie edytuje pól proweniencji. */
const provenanceReady = computed(() => canPublishContent(props.song?.provenance))

const title = ref('')
const slug = ref('')
const slugTouched = ref(false)
const category = ref('')
const author = ref('')
const tagsText = ref('')
const lines = ref<SongLine[]>([{ text: '', chords: '' }])
const sortOrder = ref<number | null>(null)
const isPublished = ref(false)
const errors = ref<Record<string, string>>({})
const chordErrorLines = ref<number[]>([])
const busy = ref(false)
/** Istniejące kategorie do podpowiedzi (wpis własnej wartości dozwolony). */
const categoryOptions = ref<string[]>([])

/** Pobranie istniejących kategorii pieśni pielgrzymki. */
const loadCategoryOptions = async (): Promise<void> => {
  const result = await adminRepos.songs.categories(props.pilgrimageId)
  const base = result.ok ? result.data : []
  const current = category.value.trim()
  categoryOptions.value = current && !base.includes(current) ? [...base, current] : [...base]
}

/** Wpisanie nowej kategorii (Enter) dopisuje ją do listy opcji. */
const onNewCategory = (
  val: string,
  done: (item?: unknown, mode?: 'toggle' | 'add' | 'add-unique') => void,
): void => {
  const v = val.trim()
  if (v && !categoryOptions.value.includes(v)) categoryOptions.value = [...categoryOptions.value, v]
  done(v || val, 'add-unique')
}

/** Przepisanie danych pieśni do formularza przy otwarciu. */
watch(
  () => [props.modelValue, props.song] as const,
  ([isOpen]) => {
    if (!isOpen) return
    const song = props.song
    title.value = song?.title ?? ''
    slug.value = song?.slug ?? ''
    slugTouched.value = Boolean(song)
    category.value = song?.category ?? ''
    author.value = song?.author ?? ''
    tagsText.value = (song?.tags ?? []).join(', ')
    sortOrder.value = song?.sortOrder ?? null
    lines.value =
      song && song.lines.length > 0 ? song.lines.map((l) => ({ ...l })) : [{ text: '', chords: '' }]
    isPublished.value = canPublishContent(song?.provenance) ? (song?.isPublished ?? false) : false
    errors.value = {}
    chordErrorLines.value = []
    void loadCategoryOptions()
  },
  { immediate: true },
)

/** Slug generuje się z tytułu tylko przy tworzeniu i przed ręczną edycją. */
watch(title, (v) => {
  if (!isEdit.value && !slugTouched.value) slug.value = slugify(v)
})

const tagList = (): string[] =>
  tagsText.value
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

/** Zapis - najpierw zod, potem słownik akordów (blokuje zapis). */
const save = async (): Promise<void> => {
  errors.value = {}
  chordErrorLines.value = []
  const payload = {
    pilgrimage: props.pilgrimageId,
    slug: slug.value.trim(),
    title: title.value.trim(),
    author: author.value.trim() || undefined,
    category: (category.value ?? '').trim() || undefined,
    tags: tagList(),
    lines: lines.value,
    sortOrder: sortOrder.value ?? undefined,
    isPublished: isPublished.value,
    provenance: props.song?.provenance,
  }
  const parsed = songFormSchema.safeParse(payload)
  if (!parsed.success) {
    const next: Record<string, string> = {}
    for (const issue of parsed.error.issues) {
      next[String(issue.path[0] ?? 'form')] = t(String(issue.message))
    }
    errors.value = next
    return
  }
  // Akord spoza słownika = twardy błąd, zapis zablokowany.
  const issues = validateSongChords({ lines: lines.value }, CHORD_DICTIONARY)
  if (issues.length > 0) {
    chordErrorLines.value = [...new Set(issues.map((i) => i.line).filter((l): l is number => l !== null))]
    const details = issues.map((i) => t(i.messageKey, { line: i.line ?? 0 })).join('; ')
    errors.value = { chords: t('songs.chordError', { details }) }
    Notify.create({ type: 'negative', message: t('songs.chordError', { details }) })
    return
  }
  busy.value = true
  try {
    const result =
      isEdit.value && props.song
        ? await adminRepos.songs.update(props.song.id, parsed.data, {
            expectedUpdatedAt: props.song.updatedAt,
          })
        : await adminRepos.songs.create(parsed.data)
    if (!result.ok) {
      errors.value = { form: result.error.message || t('common.error') }
      return
    }
    Notify.create({ type: 'positive', message: t('songs.saved') })
    emit('saved')
    open.value = false
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <q-dialog v-model="open" persistent data-testid="admin-song-form">
    <q-card class="admin-dialog-card">
      <q-card-section>
        <div class="text-h6">{{ isEdit ? t('songs.edit') : t('songs.create') }}</div>
      </q-card-section>
      <q-card-section class="admin-dialog-body q-gutter-sm">
        <q-banner v-if="errors.form || errors.chords" dense class="bg-negative text-white">
          {{ errors.form || errors.chords }}
        </q-banner>
        <q-input
          v-model="title"
          :label="t('songs.songTitle')"
          outlined
          dense
          :error="Boolean(errors.title)"
          :error-message="errors.title"
        />
        <q-input
          v-model="slug"
          :label="t('songs.slug')"
          outlined
          dense
          :error="Boolean(errors.slug)"
          :error-message="errors.slug"
          @update:model-value="slugTouched = true"
        />
        <q-select
          v-model="category"
          :options="categoryOptions"
          use-input
          input-debounce="0"
          new-value-mode="add-unique"
          :label="t('songs.category')"
          outlined
          dense
          clearable
          :error="Boolean(errors.category)"
          :error-message="errors.category"
          @new-value="onNewCategory"
        />
        <q-input
          v-model="author"
          :label="t('songs.author')"
          outlined
          dense
          :error="Boolean(errors.author)"
          :error-message="errors.author"
        />
        <q-input v-model="tagsText" :label="t('songs.tags')" outlined dense />
        <q-input
          v-model.number="sortOrder"
          type="number"
          :label="t('common.sortOrder')"
          outlined
          dense
          clearable
          :error="Boolean(errors.sortOrder)"
          :error-message="errors.sortOrder"
        />
        <div class="text-caption text-grey-7">{{ t('songs.lines') }}</div>
        <SongLinesEditor v-model="lines" :error-lines="chordErrorLines" />
        <q-toggle v-model="isPublished" :label="t('songs.status')" :disable="!provenanceReady" />
        <div v-if="!provenanceReady" class="text-caption text-grey-7">
          {{ t('songs.provenanceLocked') }}
        </div>
      </q-card-section>
      <q-card-actions class="admin-dialog-actions" align="right">
        <q-btn flat no-caps :label="t('common.cancel')" @click="open = false" />
        <q-btn color="primary" no-caps :label="t('common.save')" :loading="busy" @click="save" />
      </q-card-actions>
    </q-card>
  </q-dialog>
</template>
