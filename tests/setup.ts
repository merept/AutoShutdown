import '@testing-library/jest-dom/vitest'
import { afterEach, vi } from 'vitest'
import { cleanup } from '@testing-library/react'

afterEach(cleanup)

Object.defineProperty(window, 'matchMedia', {
  value: vi.fn().mockImplementation(query => ({
    matches: false,
    media: query,
    onchange: null,

    addListener() {
    },

    removeListener() {
    },

    addEventListener() {
    },

    removeEventListener() {
    },

    dispatchEvent: () => true
  }))
})

globalThis.ResizeObserver = class {
  observe() {
  }

  unobserve() {
  }

  disconnect() {
  }
}

const computedStyle = window.getComputedStyle.bind(window)
window.getComputedStyle = element => computedStyle(element)
