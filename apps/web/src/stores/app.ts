import { create } from 'zustand'

export type StudioTheme = 'light' | 'dark' | 'sepia'

export const THEME_KEY = 'mf-theme'
export const SIDEBAR_KEY = 'mf-sidebar'

/** The narrow breakpoint where the global menu becomes a drawer (60rem). */
export const NARROW_QUERY = '(max-width: 60rem)'

function isStudioTheme(value: string | null | undefined): value is StudioTheme {
    return value === 'light' || value === 'dark' || value === 'sepia'
}

/** Light is the default; a saved preference (light, dark or sepia) wins. */
function getInitialTheme(): StudioTheme {
    if (typeof window === 'undefined') return 'light'
    const stored = window.localStorage.getItem(THEME_KEY)
    return isStudioTheme(stored) ? stored : 'light'
}

function getInitialSidebar(): boolean {
    if (typeof window === 'undefined') return false
    const stored = window.localStorage.getItem(SIDEBAR_KEY)
    if (stored === 'collapsed') return true
    if (stored === 'expanded') return false
    return window.matchMedia(NARROW_QUERY).matches
}

export function applyThemeToDom(theme: StudioTheme) {
    if (typeof document === 'undefined') return
    document.documentElement.setAttribute('data-theme', theme)
    if (theme === 'dark') {
        document.body.setAttribute('theme-mode', 'dark')
    } else {
        document.body.removeAttribute('theme-mode')
    }
}

interface AppState {
    theme: StudioTheme
    sidebarCollapsed: boolean
    navOpen: boolean
    inspectorOpen: boolean
    inspectorWidth: number
    setTheme: (theme: StudioTheme) => void
    toggleTheme: () => void
    toggleSidebar: () => void
    setSidebarCollapsed: (v: boolean) => void
    setNavOpen: (v: boolean) => void
    toggleInspector: () => void
    setInspectorOpen: (v: boolean) => void
    setInspectorWidth: (w: number) => void
}

const initialTheme = getInitialTheme()
applyThemeToDom(initialTheme)

export const useAppStore = create<AppState>((set) => ({
    theme: initialTheme,
    sidebarCollapsed: getInitialSidebar(),
    navOpen: false,
    inspectorOpen: true,
    inspectorWidth: 330,
    setTheme: (theme) => {
        if (typeof window !== 'undefined') window.localStorage.setItem(THEME_KEY, theme)
        applyThemeToDom(theme)
        set({ theme })
    },
    toggleTheme: () =>
        set((state) => {
            const next: StudioTheme = state.theme === 'dark' ? 'light' : 'dark'
            if (typeof window !== 'undefined') window.localStorage.setItem(THEME_KEY, next)
            applyThemeToDom(next)
            return { theme: next }
        }),
    toggleSidebar: () =>
        set((state) => {
            const next = !state.sidebarCollapsed
            if (typeof window !== 'undefined') {
                window.localStorage.setItem(SIDEBAR_KEY, next ? 'collapsed' : 'expanded')
            }
            return { sidebarCollapsed: next }
        }),
    setSidebarCollapsed: (v) => {
        if (typeof window !== 'undefined') {
            window.localStorage.setItem(SIDEBAR_KEY, v ? 'collapsed' : 'expanded')
        }
        set({ sidebarCollapsed: v })
    },
    setNavOpen: (v) => set({ navOpen: v }),
    toggleInspector: () => set((state) => ({ inspectorOpen: !state.inspectorOpen })),
    setInspectorOpen: (v) => set({ inspectorOpen: v }),
    setInspectorWidth: (w) => set({ inspectorWidth: Math.max(260, Math.min(500, w)) }),
}))
