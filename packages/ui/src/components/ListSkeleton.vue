<script setup lang="ts">
/**
 * Szkielet listy podczas ładowania danych - QSkeleton wg dokumentacji Quasara.
 * `aria-hidden` chowa dekorację przed czytnikami ekranu; stan ładowania
 * komunikuje otaczający region, nie pojedyncze placeholdery.
 */
import { QItem, QItemLabel, QItemSection, QList, QSkeleton } from 'quasar'

withDefaults(
  defineProps<{
    /** Liczba placeholderów wierszy. */
    rows?: number
  }>(),
  { rows: 3 },
)
</script>

<template>
  <QList bordered aria-hidden="true">
    <QItem v-for="n in rows" :key="n">
      <QItemSection avatar>
        <QSkeleton type="QAvatar" />
      </QItemSection>
      <QItemSection>
        <QItemLabel>
          <QSkeleton type="text" width="60%" />
        </QItemLabel>
        <QItemLabel caption>
          <QSkeleton type="text" width="40%" />
        </QItemLabel>
      </QItemSection>
    </QItem>
  </QList>
</template>
