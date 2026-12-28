/**
 * Message bubble transparency — how much of your own bubble's fill shows.
 *
 * One 0–100 lever, same direction as Window Translucency: 0 keeps the bubble
 * solid (default), 100 leaves only the outline. Presentation-only, so the
 * renderer owns it (desktop AGENTS.md: state lives with its authority) and
 * paints it as ONE root variable — `--user-bubble-keep`, the share of the
 * theme's bubble fill to keep — that `--dt-user-bubble` mixes in (styles.css).
 * The bubble and the inline edit composer share that token, so both follow.
 */

import { clampIntensity, TRANSLUCENCY_MAX, TRANSLUCENCY_MIN } from '@hermes/shared/translucency'
import { atom } from 'nanostores'

import { persistString, storedString } from '@/lib/storage'

const KEY = 'hermes.desktop.user-bubble-transparency.v1'

export const $userBubbleTransparency = atom<number>(
  typeof window === 'undefined' ? TRANSLUCENCY_MIN : clampIntensity(storedString(KEY))
)

export function setUserBubbleTransparency(value: number): void {
  const next = clampIntensity(value)

  $userBubbleTransparency.set(next)
  persistString(KEY, next === TRANSLUCENCY_MIN ? null : String(next))
}

if (typeof window !== 'undefined') {
  // A queued event may already be stale. Read the current choice and paint
  // without echoing the other window's write into preference sync.
  window.addEventListener('storage', event => {
    if ((event.key === KEY || event.key === null) && (!event.storageArea || event.storageArea === window.localStorage)) {
      $userBubbleTransparency.set(clampIntensity(storedString(KEY)))
    }
  })

  $userBubbleTransparency.subscribe(value => {
    const root = document.documentElement

    // The default paints nothing: styles.css falls back to the full fill, so a
    // user who never touched the lever gets byte-identical CSS to before.
    if (value === TRANSLUCENCY_MIN) {
      root.style.removeProperty('--user-bubble-keep')
    } else {
      root.style.setProperty('--user-bubble-keep', `${TRANSLUCENCY_MAX - value}%`)
    }
  })
}
