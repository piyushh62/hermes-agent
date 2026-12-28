// @vitest-environment jsdom
import { beforeEach, expect, it, vi } from 'vitest'

const KEY = 'hermes.desktop.chat-text-scale.v1'

beforeEach(() => {
  vi.resetModules()
  localStorage.clear()
  document.documentElement.style.removeProperty('--chat-text-scale')
})

it('restores the selected chat scale without changing window zoom or global typography', async () => {
  const { $zoomPercent } = await import('./zoom')
  const zoom = $zoomPercent.get()
  const root = document.documentElement
  root.style.setProperty('--conversation-text-font-size', '13px')
  const { $chatTextScale, setChatTextScale, CHAT_TEXT_SCALE_PRESETS } = await import('./chat-text-scale')
  const selected = CHAT_TEXT_SCALE_PRESETS.find(value => value !== $chatTextScale.get())!

  setChatTextScale(selected)

  expect(root.style.getPropertyValue('--chat-text-scale')).toBe(String(selected / 100))
  expect(root.style.getPropertyValue('--conversation-text-font-size')).toBe('13px')
  expect($zoomPercent.get()).toBe(zoom)
  expect(localStorage.getItem(KEY)).toBe(String(selected))

  vi.resetModules()
  const restored = await import('./chat-text-scale')
  expect(restored.$chatTextScale.get()).toBe(selected)
  root.style.removeProperty('--conversation-text-font-size')
})

it('falls back to the default for invalid storage and keeps an explicit 100% selection', async () => {
  const initial = await import('./chat-text-scale')
  const fallback = initial.$chatTextScale.get()

  localStorage.setItem(KEY, 'not-a-scale')
  vi.resetModules()
  const { $chatTextScale, setChatTextScale } = await import('./chat-text-scale')
  expect($chatTextScale.get()).toBe(fallback)
  expect(document.documentElement.style.getPropertyValue('--chat-text-scale')).toBe(String(fallback / 100))

  setChatTextScale(100)
  vi.resetModules()
  const restored = await import('./chat-text-scale')
  expect(restored.$chatTextScale.get()).toBe(100)
  restored.setChatTextScale(fallback)
  expect(localStorage.getItem(KEY)).toBeNull()
})

it('publishes the scale relative to the Default preset for the redesign', async () => {
  const { $chatTextScale, setChatTextScale } = await import('./chat-text-scale')
  const root = document.documentElement
  const fallback = $chatTextScale.get()

  expect(root.style.getPropertyValue('--chat-text-scale-relative')).toBe('1')
  setChatTextScale(fallback === 150 ? 175 : 150)
  expect(Number(root.style.getPropertyValue('--chat-text-scale-relative'))).toBeCloseTo($chatTextScale.get() / fallback)
  setChatTextScale(fallback)
})

it('paints the latest choices from a sibling window without writing them back', async () => {
  const bubbleKey = 'hermes.desktop.user-bubble-transparency.v1'
  const { $userBubbleTransparency } = await import('./user-bubble-transparency')
  const { $chatTextScale } = await import('./chat-text-scale')
  const { onPersistenceEvent } = await import('@/lib/storage')
  const writes: string[] = []
  const stop = onPersistenceEvent(event => {
    if (event.op !== 'read') {
      writes.push(event.key)
    }
  })

  try {
    localStorage.setItem(KEY, '150')
    localStorage.setItem(bubbleKey, '35')
    window.dispatchEvent(new StorageEvent('storage', { key: KEY, newValue: '125' }))
    window.dispatchEvent(new StorageEvent('storage', { key: bubbleKey }))
    expect($chatTextScale.get()).toBe(150)
    expect($userBubbleTransparency.get()).toBe(35)
    expect(document.documentElement.style.getPropertyValue('--user-bubble-keep')).toBe('65%')
    localStorage.clear()
    window.dispatchEvent(new StorageEvent('storage', { key: null }))
    expect($chatTextScale.get()).toBe(110)
    expect($userBubbleTransparency.get()).toBe(0)
    expect(document.documentElement.style.getPropertyValue('--user-bubble-keep')).toBe('')
    expect(writes).toEqual([])
  } finally {
    stop()
  }
})
