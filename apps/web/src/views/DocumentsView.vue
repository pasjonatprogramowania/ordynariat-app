<script setup lang="ts">
/** Dokumenty - regulamin i dokumenty do pobrania (wydruk, bez nowych zależności). */
import { useI18n } from 'vue-i18n'

const { t } = useI18n()

const printDocument = () => window.print()

const documents = [
  { name: 'Regulamin pielgrzymki', desc: 'Zasady marszu i porządek dnia.' },
  { name: 'Karta uczestnika', desc: 'Dane osobowe, kontakt ICE i informacje medyczne.' },
  { name: 'Zgoda RODO', desc: 'Zgoda na przetwarzanie danych i wizerunku.' },
]
</script>

<template>
  <q-page padding>
    <h1 class="text-h5 q-mb-md">{{ t('documents.title') }}</h1>
    <q-list bordered class="q-mb-md">
      <q-item v-for="doc in documents" :key="doc.name">
        <q-item-section>
          <q-item-label>{{ doc.name }}</q-item-label>
          <q-item-label caption>{{ doc.desc }}</q-item-label>
        </q-item-section>
        <q-item-section side>
          <div class="row items-center q-gutter-xs">
            <q-chip size="sm" outline>PDF</q-chip>
            <q-btn
              flat
              dense
              round
              icon="mdi-printer-outline"
              :aria-label="t('common.save')"
              @click="printDocument"
            />
          </div>
        </q-item-section>
      </q-item>
    </q-list>
    <q-banner dense class="bg-info text-white">{{ t('documents.pickup') }}</q-banner>
  </q-page>
</template>
