/**
 * Nazwy narzędzi działających na danych w telefonie (ADR-0077). Osobny moduł bez zależności:
 * zapis historii (storage.ts) i dymki wiadomości nie ciągną przez import całego modułu narzędzi (#451).
 */
export const FIND_NEARBY_POINTS_TOOL = 'find_nearby_points'
export const TODAY_PLAN_TOOL = 'today_plan'
export const OPEN_PAGE_TOOL = 'open_page'

/** Nazwy narzędzi na urządzeniu: czat po nich decyduje, czy pokazać kartę urządzenia. */
export const DEVICE_TOOL_NAMES: readonly string[] = [FIND_NEARBY_POINTS_TOOL, TODAY_PLAN_TOOL, OPEN_PAGE_TOOL]
