/** Typy dla `scripts/csp.mjs` (importowanego z `vite.config.ts`). */
import type { Plugin } from 'vite'

export const CSP_MARKER: string
export const DEFAULT_DEV_API_URL: string

export function apiOrigin(rawUrl?: string): string
export function mirrorOrigin(rawUrl?: string): string
export function buildCsp(rawApiUrl?: string, rawMirrorUrl?: string): string
export function renderCspMeta(html: string, rawApiUrl?: string, rawMirrorUrl?: string): string
export function assertCspMeta(html: string, rawApiUrl?: string): void
export function cspPlugin(): Plugin
