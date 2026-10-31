<script setup lang="ts">
/** Kontakt i wsparcie - opiekunowie, duchowni, grupy komunikacyjne. */
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const caregivers = [
  { name: 'Jan Kowalski', role: 'Koordynator trasy', note: 'Dostępny 8:00-20:00', phone: '+48 000 000 000' },
  {
    name: 'Anna Nowak',
    role: 'Opieka medyczna',
    note: 'Kontakt tylko w nagłych wypadkach',
    phone: '+48 000 000 000',
  },
]
const clergy = [
  {
    name: 'Ks. Tomasz Wiśniewski',
    role: 'Kapelan',
    note: 'Spowiedź na postojach i w marszu',
    phone: '+48 000 000 000',
  },
]
const groups = [
  { name: 'Grupa Główna', desc: 'Najważniejsze ogłoszenia i komunikaty organizatorów.' },
  { name: 'Grupa Muzyczna', desc: 'Informacje dla śpiewających i grających.' },
]

const copied = ref('')
const copy = async (name: string): Promise<void> => {
  try {
    await navigator.clipboard.writeText(name)
    copied.value = name
    window.setTimeout(() => (copied.value = ''), 2000)
  } catch {
    /* brak schowka */
  }
}
</script>

<template>
  <q-page padding>
    <h2 class="text-subtitle1 q-mb-sm">{{ t('contact.caregivers') }}</h2>
    <q-card v-for="person in caregivers" :key="person.name" flat bordered class="q-pa-md q-mb-sm">
      <div class="row items-start q-gutter-md">
        <q-icon name="mdi-phone" color="accent" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ person.name }}</p>
          <p class="text-body2">{{ person.role }} - {{ person.note }}</p>
          <q-btn
            outline
            color="accent"
            no-caps
            icon="mdi-phone"
            class="q-mt-sm"
            :label="t('contact.call')"
            :aria-label="`${t('contact.call')}: ${person.name}`"
            :href="`tel:${person.phone.replace(/\s/g, '')}`"
          />
        </div>
      </div>
    </q-card>

    <h2 class="text-subtitle1 q-mt-md q-mb-sm">{{ t('contact.clergy') }}</h2>
    <q-card v-for="person in clergy" :key="person.name" flat bordered class="q-pa-md q-mb-sm">
      <div class="row items-start q-gutter-md">
        <q-icon name="mdi-church" color="accent" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ person.name }}</p>
          <p class="text-body2">{{ person.role }} - {{ person.note }}</p>
          <q-btn
            outline
            color="accent"
            no-caps
            icon="mdi-phone"
            class="q-mt-sm"
            :label="t('contact.call')"
            :aria-label="`${t('contact.call')}: ${person.name}`"
            :href="`tel:${person.phone.replace(/\s/g, '')}`"
          />
        </div>
      </div>
    </q-card>

    <h2 class="text-subtitle1 q-mt-md q-mb-sm">{{ t('contact.groups') }}</h2>
    <q-card v-for="group in groups" :key="group.name" flat bordered class="q-pa-md q-mb-sm">
      <div class="row items-start q-gutter-md">
        <q-icon name="mdi-forum-outline" color="accent" size="28px" />
        <div class="col">
          <p class="text-body1 text-weight-bold">{{ group.name }}</p>
          <p class="text-body2">{{ group.desc }}</p>
          <q-btn
            outline
            color="accent"
            no-caps
            icon="mdi-content-copy"
            class="q-mt-sm"
            :label="copied === group.name ? t('contact.copied') : t('contact.join')"
            :aria-label="`${t('contact.join')}: ${group.name}`"
            @click="copy(group.name)"
          />
        </div>
      </div>
    </q-card>
  </q-page>
</template>
