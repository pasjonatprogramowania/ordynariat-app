/**
 * Licznik nieprzeczytanych czatów dla dolnej nawigacji.
 *
 * Osobny, lekki moduł, żeby pasek startowy nie ciągnął całego store'a czatu
 * (P-09, budżet initial JS). Store czatu aktualizuje tę wartość.
 */
import { ref } from 'vue'

export const chatUnreadTotal = ref(0)
