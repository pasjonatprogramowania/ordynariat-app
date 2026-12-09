<script setup lang="ts">
/**
 * Opinia o pielgrzymce lub aplikacji (ADR-0025).
 *
 * Wysyłka wymaga zalogowania, ale rekord nie zapisuje żadnego identyfikatora
 * osoby ani adresu IP - nie da się go powiązać z kontem. Widok jest dostępny
 * tylko wtedy, gdy administrator włączy go w `feedback_settings`; obie bramki
 * (login i przełącznik) powtarza hook `feedback.pb.js`.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { AgeRange, FeedbackCategory, Gender, University } from '@ordynariat/shared'
import { notifyLater } from '@/app/notifyLater'
import { useFeedbackStore } from '@/stores/feedback'
import { useSessionStore } from '@/stores/session'

const { t } = useI18n()
const feedback = useFeedbackStore()
const session = useSessionStore()

/** Kategorie ankiety - bez `song_report`, które ma osobny formularz w śpiewniku. */
const CATEGORIES: FeedbackCategory[] = [
  'pilgrimage_opinion',
  'app_bug',
  'content_error',
  'map_issue',
  'schedule_issue',
  'login_issue',
  'accessibility',
  'suggestion',
  'complaint',
  'other',
]
const UNIVERSITIES: University[] = ['wat', 'law', 'awl', 'amw', 'umed', 'other', 'not_specified']
const GENDERS: Gender[] = ['female', 'male', 'other', 'not_specified']
const AGES: AgeRange[] = ['under_18', '18_24', '25_34', '35_44', '45_54', '55_64', '65_plus', 'not_specified']

const category = ref<FeedbackCategory | null>(null)
const message = ref('')
const university = ref<University>('not_specified')
const universityOther = ref('')
const gender = ref<Gender>('not_specified')
const age = ref<AgeRange>('not_specified')

const categoryOptions = computed(() =>
  CATEGORIES.map((value) => ({ label: t(`feedback.categories.${value}`), value })),
)
const universityOptions = computed(() =>
  UNIVERSITIES.map((value) => ({ label: t(`feedback.universities.${value}`), value })),
)
const genderOptions = computed(() =>
  GENDERS.map((value) => ({ label: t(`feedback.genders.${value}`), value })),
)
const ageOptions = computed(() => AGES.map((value) => ({ label: t(`feedback.ages.${value}`), value })))

const canSubmit = computed(
  () => category.value !== null && message.value.trim().length > 0 && !feedback.loading,
)

const reset = (): void => {
  category.value = null
  message.value = ''
  university.value = 'not_specified'
  universityOther.value = ''
  gender.value = 'not_specified'
  age.value = 'not_specified'
}

const submit = async (): Promise<void> => {
  if (category.value === null) return
  const sent = await feedback.submitAnonymous({
    category: category.value,
    message: message.value.trim(),
    university: university.value,
    universityOther: university.value === 'other' ? universityOther.value.trim() : undefined,
    gender: gender.value,
    age: age.value,
  })
  if (!sent) return
  notifyLater({ message: t('feedback.sent'), type: 'positive' })
  reset()
}
</script>

<template>
  <div class="q-pa-md">
    <div class="q-mx-auto" style="max-width: 640px">
      <q-banner
        v-if="!feedback.anonymousEnabled"
        dense
        class="bg-info text-white"
        data-testid="feedback-disabled"
      >
        {{ t('feedback.disabled') }}
      </q-banner>

      <template v-else>
        <p class="text-body1 q-mb-md">{{ t('feedback.intro') }}</p>

        <q-card
          v-if="!session.isAuthenticated"
          flat
          bordered
          class="q-pa-md q-mb-md"
          data-testid="feedback-login-required"
        >
          <div class="row items-start no-wrap q-gutter-sm">
            <q-icon name="mdi-account-lock-outline" color="primary" size="28px" />
            <div class="col">
              <p class="text-subtitle1 q-mb-sm">{{ t('feedback.loginRequired') }}</p>
              <q-btn
                color="primary"
                no-caps
                :label="t('feedback.login')"
                :to="{ name: 'logowanie' }"
                data-testid="feedback-login"
              />
            </div>
          </div>
        </q-card>

        <template v-else>
          <q-card flat bordered class="q-mb-md">
            <q-card-section>
              <div class="info-note">
                <span class="info-note__icon"
                  ><q-icon name="mdi-information-outline" color="primary" size="26px"
                /></span>
                <p class="info-note__text">{{ t('feedback.anonymousInfo') }}</p>
              </div>
            </q-card-section>
          </q-card>

          <p class="text-body2 text-grey-8 q-mb-md">{{ t('feedback.multiple') }}</p>

          <q-banner v-if="feedback.error" dense class="bg-negative text-white q-mb-md">
            {{ feedback.error }}
          </q-banner>

          <q-select
            v-model="category"
            name="feedback-category"
            :options="categoryOptions"
            emit-value
            map-options
            outlined
            :label="t('feedback.category')"
            class="q-mb-sm"
            data-testid="feedback-category"
          />

          <q-input
            v-model="message"
            name="feedback-message"
            type="textarea"
            :rows="6"
            :maxlength="10000"
            counter
            outlined
            :label="t('feedback.message')"
            :hint="t('feedback.messageHint')"
            class="q-mb-sm"
            data-testid="feedback-message"
          />

          <q-select
            v-model="university"
            name="feedback-university"
            :options="universityOptions"
            emit-value
            map-options
            outlined
            :label="t('feedback.university')"
            class="q-mb-sm"
            data-testid="feedback-university"
          />

          <q-input
            v-if="university === 'other'"
            v-model="universityOther"
            name="feedback-university-other"
            outlined
            :maxlength="200"
            :label="t('feedback.universityOther')"
            class="q-mb-sm"
            data-testid="feedback-university-other"
          />

          <q-select
            v-model="gender"
            name="feedback-gender"
            :options="genderOptions"
            emit-value
            map-options
            outlined
            :label="t('feedback.gender')"
            class="q-mb-sm"
            data-testid="feedback-gender"
          />

          <q-select
            v-model="age"
            name="feedback-age"
            :options="ageOptions"
            emit-value
            map-options
            outlined
            :label="t('feedback.age')"
            class="q-mb-md"
            data-testid="feedback-age"
          />

          <q-btn
            color="primary"
            no-caps
            class="q-btn--action full-width"
            :label="t('feedback.send')"
            :disable="!canSubmit"
            :loading="feedback.loading"
            data-testid="feedback-send"
            @click="submit"
          />
          <p v-if="!canSubmit && !feedback.loading" class="text-caption text-grey-8 q-mt-sm q-mb-none">
            {{ t('feedback.required') }}
          </p>
        </template>
      </template>
    </div>
  </div>
</template>

<style scoped>
.info-note {
  display: flex;
  align-items: center;
  gap: 16px;
}
.info-note__icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 12px;
  background: color-mix(in srgb, var(--q-primary) 16%, transparent);
}
.info-note__text {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: var(--fs-sm);
  line-height: 1.5;
}
</style>
