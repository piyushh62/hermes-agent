import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { expect, it } from 'vitest'

const css = readFileSync(resolve(process.cwd(), 'src/app/redesign/portal-shell.css'), 'utf8')

it('keeps the Screen close control in the trailing lane and reserves label space', () => {
  const screen = "[data-tree-tab^='plugin-workspace:hermes-bots:screen:']"
  const rules = css.split('}').filter(rule => rule.includes(screen))
  expect(rules.some(rule => rule.includes(':not(') && rule.includes('inset-inline: 0.375rem auto'))).toBe(true)
  expect(rules.some(rule => rule.includes('pane-tab-close') && rule.includes('inset-inline: auto 0.375rem'))).toBe(true)
  expect(rules.some(rule => rule.includes('pane-tab-content') && rule.includes('padding-inline-end:'))).toBe(true)
})
