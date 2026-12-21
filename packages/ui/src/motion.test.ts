import { describe, expect, it } from 'vitest'
import {
  fadeSlideDownVariants,
  fadeSlideUpVariants,
  fadeVariants,
  listItemVariants,
  listVariants,
  MOTION_BASE_MS,
  MOTION_FAST_MS,
  MOTION_PRESS_SCALE,
  MOTION_REDUCED_MOTION,
  MOTION_SLOW_MS,
  motionFast,
  motionHover,
  motionPress,
  motionSlow,
  motionTransition,
} from './motion.js'

/** Wszystkie zdefiniowane przejścia - do wspólnych kontroli. */
const transitions = [motionTransition, motionFast, motionSlow]
/** Warianty wejścia - każdy musi mieć stan ukryty i widoczny. */
const variants = [fadeVariants, fadeSlideUpVariants, fadeSlideDownVariants, listItemVariants]

describe('presety animacji (ADR-0113)', () => {
  it('trzyma czasy przejść w zakresie 150-300 ms', () => {
    expect(MOTION_FAST_MS).toBeGreaterThanOrEqual(150)
    expect(MOTION_SLOW_MS).toBeLessThanOrEqual(300)
    expect(MOTION_FAST_MS).toBeLessThan(MOTION_BASE_MS)
    expect(MOTION_BASE_MS).toBeLessThan(MOTION_SLOW_MS)
    for (const transition of transitions) {
      const ms = (transition.duration ?? 0) * 1000
      expect(ms).toBeGreaterThanOrEqual(MOTION_FAST_MS)
      expect(ms).toBeLessThanOrEqual(MOTION_SLOW_MS)
    }
  })

  it('respektuje prefers-reduced-motion i zostawia informację o stanie (opacity)', () => {
    expect(MOTION_REDUCED_MOTION).toBe('user')
    for (const variant of variants) {
      expect(variant.hidden?.opacity).toBe(0)
      expect(variant.visible?.opacity).toBe(1)
    }
  })

  it('animuje wyłącznie transform i opacity', () => {
    const allowed = new Set(['opacity', 'x', 'y', 'scale', 'transition'])
    for (const variant of variants) {
      for (const state of [variant.hidden, variant.visible]) {
        for (const key of Object.keys(state ?? {})) expect(allowed.has(key)).toBe(true)
      }
    }
  })

  it('używa skali naciśnięcia 0.97, a hover tylko delikatnie powiększa', () => {
    expect(MOTION_PRESS_SCALE).toBe(0.97)
    expect(motionPress.scale).toBe(0.97)
    expect(motionHover.scale).toBeGreaterThan(1)
    expect(motionHover.scale).toBeLessThan(1.05)
  })

  it('kaskada listy ma krótkie opóźnienia', () => {
    const transition = listVariants.visible?.transition
    expect(transition?.staggerChildren).toBeGreaterThan(0)
    expect(transition?.staggerChildren).toBeLessThanOrEqual(0.1)
    expect(transition?.delayChildren).toBeLessThanOrEqual(0.1)
  })

  it('każda krzywa to poprawny cubic-bezier', () => {
    for (const transition of transitions) {
      expect(transition.ease).toHaveLength(4)
      for (const value of transition.ease ?? []) {
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(1)
      }
    }
  })
})
