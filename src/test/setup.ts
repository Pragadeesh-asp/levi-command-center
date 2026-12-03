import { cleanup } from '@testing-library/react'
import { afterEach, vi } from 'vitest'

// jsdom lacks these; the app uses them for motion and keyboard navigation.
window.matchMedia ??= ((query: string) => ({ matches: false, media: query, addEventListener() {}, removeEventListener() {} })) as unknown as typeof window.matchMedia
Element.prototype.scrollIntoView ??= () => {}

afterEach(() => { cleanup(); localStorage.clear(); vi.restoreAllMocks() })
