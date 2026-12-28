// @vitest-environment jsdom
import { expect, it } from 'vitest'

import { group } from '@/components/pane-shell/tree/model'
import { $sessionTiles } from '@/store/session-states'

import { stackSessionTilesIntoMain } from './session-tile'

it.each(['workspace', 'session-tile:first'])('keeps %s selected when restoring the default layout', focused => {
  const previous = $sessionTiles.get()

  try {
    $sessionTiles.set(['first', 'last'].map(storedSessionId => ({ storedSessionId })) as typeof previous)
    const next = stackSessionTilesIntoMain(group(['workspace']), focused)

    expect(next).toMatchObject({ active: focused, panes: ['workspace', 'session-tile:first', 'session-tile:last'] })
    expect(stackSessionTilesIntoMain(next, focused)).toBe(next)
  } finally {
    $sessionTiles.set(previous)
  }
})
