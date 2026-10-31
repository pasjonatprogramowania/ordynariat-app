<script setup lang="ts">
/** Aktualności - komunikaty organizatorów. */
const news = [
  {
    date: '15 sierpnia',
    title: 'Wymarsz zgodnie z planem',
    text: 'Zbiórka grup o 09:00. Pamiętaj o identyfikatorze i wodzie.',
  },
  {
    date: '14 sierpnia',
    title: 'Odbiór pakietów',
    text: 'Pakiety pielgrzyma do odbioru u koordynatorów grup do godziny 20:00.',
  },
]
</script>

<template>
  <q-page padding>
    <q-card v-for="item in news" :key="item.title" flat bordered class="q-pa-md q-mb-sm">
      <p class="text-body2 text-grey-7 text-uppercase">{{ item.date }}</p>
      <p class="text-body1 text-weight-bold">{{ item.title }}</p>
      <p class="text-body2 q-mt-xs">{{ item.text }}</p>
    </q-card>
  </q-page>
</template>
