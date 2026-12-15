import { describe, expect, it } from 'vitest'
import {
  DEVICE_TOOL_NAMES,
  FIND_NEARBY_POINTS_TOOL,
  OPEN_PAGE_TOOL,
  TODAY_PLAN_TOOL,
} from './deviceToolNames'

describe('nazwy narzędzi na urządzeniu (#451)', () => {
  it('lista obejmuje dokładnie trzy narzędzia lokalne, nazwy zgodne z modelem', () => {
    expect(DEVICE_TOOL_NAMES).toEqual(['find_nearby_points', 'today_plan', 'open_page'])
    expect(DEVICE_TOOL_NAMES).toEqual([FIND_NEARBY_POINTS_TOOL, TODAY_PLAN_TOOL, OPEN_PAGE_TOOL])
  })
})
