import { projectTypeLabel, projectWorkspace } from '@/utils/project'
import { Outlet, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Select } from '@douyinfe/semi-ui'
import { projectService } from '@/services/project'
import { NARROW_QUERY, useAppStore } from '@/stores/app'
import { useTranslation } from 'react-i18next'
import { activeLocale, changeLocale } from '@/i18n'
import {
    MangaForgeLogo,
    IconHome,
    IconBook,
    IconChapters,
    IconGraph,
    IconTimeline,
    IconResearch,
    IconBranch,
    IconAssets,
    IconImport,
    IconSidebarToggle,
    IconMenu,
    IconSun,
    IconMoon,
    IconSepia,
    IconPlus,
    IconTelemetry,
    IconModelHub,
} from '@/components/StudioIcons'

const PROJECT_VIEW_ITEMS = [
    { key: 'novel', labelKey: 'view.novel', icon: IconBook },
    { key: 'episodes', labelKey: 'view.episodes', icon: IconChapters },
    { key: 'characters', labelKey: 'view.characters', icon: IconGraph },
    { key: 'pits', labelKey: 'view.pits', icon: IconTimeline },
    { key: 'qa', labelKey: 'view.qa', icon: IconResearch },
    { key: 'story', labelKey: 'view.story', icon: IconBook },
    { key: 'branches', labelKey: 'view.branches', icon: IconBranch },
    { key: 'assets', labelKey: 'view.assets', icon: IconAssets },
    { key: 'usage', labelKey: 'view.projectUsage', icon: IconTelemetry },
] as const

/** Label key per project sub-view; `pits` / `story` swap to source-memory wording on novel projects. */
type ViewLabelKey =
    | 'view.episodes'
    | 'view.characters'
    | 'view.pits'
    | 'view.qa'
    | 'view.story'
    | 'view.branches'
    | 'view.assets'
    | 'view.projectUsage'
    | 'breadcrumb.sourcePits'
    | 'breadcrumb.sourceStory'

const VIEW_LABEL_KEYS: Record<string, ViewLabelKey> = {
    episodes: 'view.episodes',
    characters: 'view.characters',
    pits: 'view.pits',
    qa: 'view.qa',
    story: 'view.story',
    branches: 'view.branches',
    assets: 'view.assets',
    usage: 'view.projectUsage',
}

const GLOBAL_ITEMS = [
    { path: '/', labelKey: 'view.overview', icon: IconHome },
    { path: '/projects', labelKey: 'view.library', icon: IconBook },
    { path: '/models', labelKey: 'view.models', icon: IconModelHub },
    { path: '/usage', labelKey: 'view.usage', icon: IconTelemetry },
] as const

const THEMES = [
    { key: 'light', icon: IconSun, labelKey: 'common:theme.light', ariaKey: 'common:theme.lightAria' },
    { key: 'dark', icon: IconMoon, labelKey: 'common:theme.dark', ariaKey: 'common:theme.darkAria' },
    { key: 'sepia', icon: IconSepia, labelKey: 'common:theme.sepia', ariaKey: 'common:theme.sepiaAria' },
] as const

const LOCALES = [
    { code: 'zh-CN', short: '中', labelKey: 'common:language.zh' },
    { code: 'en-US', short: 'EN', labelKey: 'common:language.en' },
] as const

type IconComponent = ComponentType<{ size?: number }>

function useMediaQuery(query: string): boolean {
    const [matches, setMatches] = useState(() =>
        typeof window !== 'undefined' ? window.matchMedia(query).matches : false,
    )
    useEffect(() => {
        const mql = window.matchMedia(query)
        const onChange = () => setMatches(mql.matches)
        onChange()
        mql.addEventListener('change', onChange)
        return () => mql.removeEventListener('change', onChange)
    }, [query])
    return matches
}

function NavItem({
    active,
    collapsed,
    icon: Icon,
    label,
    onClick,
    trailing,
}: {
    active: boolean
    collapsed: boolean
    icon: IconComponent
    label: string
    onClick: () => void
    trailing?: ReactNode
}) {
    return (
        <button
            type="button"
            title={label}
            aria-current={active ? 'page' : undefined}
            onClick={onClick}
            className={`w-full h-8 rounded-md border-0 cursor-pointer flex items-center text-[13px] transition-colors ${
                collapsed ? 'justify-center px-0' : 'gap-2.5 px-2.5'
            } ${active ? '' : 'hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]'}`}
            style={{
                backgroundColor: active ? 'var(--accent-subtle)' : 'transparent',
                color: active ? 'var(--accent)' : 'var(--text-secondary)',
                fontWeight: active ? 600 : 400,
            }}
        >
            <Icon size={16} />
            {!collapsed && <span className="truncate">{label}</span>}
            {!collapsed && trailing}
        </button>
    )
}

function SectionHead({ collapsed, children }: { collapsed: boolean; children: ReactNode }) {
    if (collapsed) return <div className="mx-2 my-2 border-t" style={{ borderColor: 'var(--border-subtle)' }} />
    return <div className="mf-label px-2.5 pt-4 pb-1.5 truncate">{children}</div>
}

export default function AppLayout() {
    const navigate = useNavigate()
    const location = useLocation()
    const params = useParams<{ id?: string; projectId?: string; episodeId?: string }>()
    const [searchParams] = useSearchParams()
    const narrow = useMediaQuery(NARROW_QUERY)
    const { theme, setTheme, sidebarCollapsed, toggleSidebar, navOpen, setNavOpen } = useAppStore()
    const { t } = useTranslation(['layout', 'common'])
    const locale = activeLocale()

    const activeProjectId = params.projectId || params.id || null
    const rawView = searchParams.get('view') || 'episodes'
    const currentView = rawView === 'world' ? 'story' : rawView
    const mode = searchParams.get('mode')
    const isEditorRoute = location.pathname.endsWith('/generate')
    const isEpisodeRoute = Boolean(params.episodeId) && !isEditorRoute
    const isContinuationRoute = location.pathname.endsWith('/continuations')
    const isNovelRoute = location.pathname.endsWith('/novel')
    const isMangaDexRoute = location.pathname.includes('/imports/mangadex')

    const { data: projectsData } = useQuery({
        queryKey: ['projects-nav'],
        queryFn: () => projectService.list(undefined, { page: 1, page_size: 30 }),
        staleTime: 30_000,
    })

    const projects = projectsData?.items || []
    const { data: projectDetail } = useQuery({
        queryKey: ['project', activeProjectId],
        queryFn: () => projectService.get(activeProjectId!),
        enabled: Boolean(activeProjectId && (currentView === 'pits' || currentView === 'story')),
    })
    const activeProject = projectDetail || projects.find((p) => p.id === activeProjectId) || null
    const isNovelProject = activeProject?.workspace_kind === 'novel'
    const isNovelSourceMemory = (currentView === 'pits' || currentView === 'story') && (
        (isNovelProject && mode !== 'continuation') || (activeProject?.workspace_kind === 'mixed' && mode === 'source')
    )
    const viewLabels: Record<string, ViewLabelKey> = isNovelProject
        ? { ...VIEW_LABEL_KEYS, pits: 'breadcrumb.sourcePits', story: 'breadcrumb.sourceStory' }
        : VIEW_LABEL_KEYS
    const memoryLabel = currentView === 'pits' ? t('breadcrumb.sourcePits') : t('breadcrumb.sourceStory')

    const breadcrumbLeaf = isEditorRoute
        ? t('breadcrumb.editor')
        : isEpisodeRoute
          ? t('breadcrumb.episode')
          : isMangaDexRoute
            ? t('breadcrumb.mangadex')
            : isNovelRoute
              ? t('breadcrumb.novel')
              : isContinuationRoute ? t('breadcrumb.continuation')
              : activeProjectId
              ? isNovelSourceMemory
                ? memoryLabel
                : mode === 'continuation' && (currentView === 'pits' || currentView === 'story')
                  ? t(currentView === 'pits' ? 'breadcrumb.continuationPits' : 'breadcrumb.continuationStory')
                  : t(viewLabels[currentView] || 'view.episodes')
              : location.pathname.startsWith('/models')
                ? t('breadcrumb.models')
                : location.pathname.startsWith('/usage')
                  ? t('breadcrumb.usage')
                  : location.pathname.startsWith('/projects')
                    ? t('breadcrumb.library')
                    : t('breadcrumb.overview')

    const isFullBleedWorkspace =
        isEditorRoute ||
        isEpisodeRoute ||
        isNovelRoute ||
        isContinuationRoute ||
        (Boolean(activeProjectId) &&
            !isEpisodeRoute &&
            !isMangaDexRoute &&
            !isNovelSourceMemory &&
            ['characters', 'pits', 'qa'].includes(currentView))

    // The drawer closes after every navigation; Escape closes it from the keyboard.
    useEffect(() => { setNavOpen(false) }, [location.pathname, location.search, setNavOpen])
    useEffect(() => {
        if (!(narrow && navOpen)) return
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setNavOpen(false) }
        window.addEventListener('keydown', onKey)
        return () => window.removeEventListener('keydown', onKey)
    }, [narrow, navOpen, setNavOpen])

    const collapsed = narrow ? false : sidebarCollapsed
    const drawerOpen = narrow && navOpen

    return (
        <div
            className="h-dvh w-full overflow-hidden flex flex-col"
            style={{ backgroundColor: 'var(--bg-app)', color: 'var(--text-primary)' }}
        >
            <header
                className="h-11 shrink-0 border-b flex items-center justify-between gap-3 px-3 select-none"
                style={{ backgroundColor: 'var(--bg-chrome)', borderColor: 'var(--border)' }}
            >
                <div className="flex items-center gap-2 min-w-0">
                    <button
                        type="button"
                        onClick={narrow ? () => setNavOpen(!navOpen) : toggleSidebar}
                        title={narrow ? t('nav.open') : sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
                        aria-label={narrow ? t('nav.open') : sidebarCollapsed ? t('nav.expand') : t('nav.collapse')}
                        aria-expanded={narrow ? navOpen : !sidebarCollapsed}
                        className="w-8 h-8 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        {narrow ? <IconMenu size={16} /> : <IconSidebarToggle size={15} />}
                    </button>

                    <button
                        type="button"
                        onClick={() => navigate('/')}
                        aria-label={t('nav.homeAria')}
                        className="flex items-center gap-2 bg-transparent border-0 p-1 rounded-md hover:bg-[var(--bg-hover)] cursor-pointer transition-colors shrink-0"
                        style={{ color: 'var(--text-primary)' }}
                    >
                        <MangaForgeLogo size={18} />
                        <span className="text-[13px] font-semibold tracking-tight hidden sm:inline">MangaForge</span>
                    </button>

                    {projects.length > 0 ? (
                        <>
                            <span className="hidden md:inline" style={{ color: 'var(--border)' }}>/</span>
                            <Select
                                size="small"
                                value={activeProjectId || '__all__'}
                                onChange={(v) => {
                                    const val = String(v)
                                    if (val === '__all__') {
                                        navigate('/projects')
                                    } else {
                                        const target = projects.find((p) => p.id === val)
                                        if (target) navigate(projectWorkspace(target))
                                    }
                                }}
                                style={{ width: 224, maxWidth: '30vw', backgroundColor: 'transparent' }}
                                aria-label={t('nav.projectSwitcher')}
                                borderless
                            >
                                <Select.Option value="__all__">{t('nav.allProjects')}</Select.Option>
                                {projects.map((p) => (
                                    <Select.Option key={p.id} value={p.id} label={p.title}>
                                        {p.title}
                                        <span className="mf-label ml-2">{projectTypeLabel(p)}</span>
                                    </Select.Option>
                                ))}
                            </Select>
                        </>
                    ) : (
                        <button
                            type="button"
                            onClick={() => navigate('/projects')}
                            className="text-[13px] bg-transparent border-0 cursor-pointer px-1.5 py-1 rounded-md hover:bg-[var(--bg-hover)]"
                            style={{ color: 'var(--text-secondary)' }}
                        >
                            {t('view.library')}
                        </button>
                    )}

                    {(activeProject || location.pathname.startsWith('/usage') || location.pathname.startsWith('/models')) && (
                        <>
                            <span className="hidden lg:inline" style={{ color: 'var(--border)' }}>/</span>
                            <span
                                className="text-[13px] font-medium truncate hidden lg:inline"
                                style={{ color: 'var(--text-primary)' }}
                            >
                                {breadcrumbLeaf}
                            </span>
                        </>
                    )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    <div
                        role="group"
                        aria-label={t('common:theme.label')}
                        className="flex items-center rounded-md p-0.5"
                        style={{ border: '1px solid var(--border)', backgroundColor: 'var(--bg-panel)' }}
                    >
                        {THEMES.map((option) => {
                            const on = theme === option.key
                            const ThemeIcon = option.icon
                            return (
                                <button
                                    key={option.key}
                                    type="button"
                                    title={t(option.labelKey)}
                                    aria-label={t(option.ariaKey)}
                                    aria-pressed={on}
                                    onClick={() => setTheme(option.key)}
                                    className="h-6 w-7 rounded-[4px] border-0 flex items-center justify-center cursor-pointer transition-colors hover:text-[var(--text-primary)]"
                                    style={{
                                        backgroundColor: on ? 'var(--accent-subtle)' : 'transparent',
                                        color: on ? 'var(--accent)' : 'var(--text-muted)',
                                    }}
                                >
                                    <ThemeIcon size={14} />
                                </button>
                            )
                        })}
                    </div>

                    <div
                        role="group"
                        aria-label={t('common:language.label')}
                        className="flex items-center rounded-md p-0.5"
                        style={{ border: '1px solid var(--border)', backgroundColor: 'var(--bg-panel)' }}
                    >
                        {LOCALES.map((option) => {
                            const on = locale === option.code
                            return (
                                <button
                                    key={option.code}
                                    type="button"
                                    lang={option.code}
                                    title={t(option.labelKey)}
                                    aria-label={t(option.labelKey)}
                                    aria-pressed={on}
                                    onClick={() => changeLocale(option.code)}
                                    className="h-6 min-w-7 px-1.5 rounded-[4px] border-0 text-[12px] font-medium cursor-pointer transition-colors hover:text-[var(--text-primary)]"
                                    style={{
                                        backgroundColor: on ? 'var(--accent-subtle)' : 'transparent',
                                        color: on ? 'var(--accent)' : 'var(--text-muted)',
                                    }}
                                >
                                    {option.short}
                                </button>
                            )
                        })}
                    </div>

                    <button
                        type="button"
                        aria-label={t('nav.createProject')}
                        onClick={() => navigate('/projects?create=1')}
                        className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                            backgroundColor: 'var(--bg-panel)',
                            border: '1px solid var(--border)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <IconPlus size={14} />
                        <span className="hidden sm:inline">{t('nav.createProject')}</span>
                    </button>
                </div>
            </header>

            <div className="flex-1 min-h-0 flex overflow-hidden relative">
                {drawerOpen && (
                    <div
                        className="fixed inset-0"
                        style={{ backgroundColor: 'var(--scrim)', zIndex: 'var(--z-modal)' }}
                        onClick={() => setNavOpen(false)}
                        aria-hidden="true"
                    />
                )}

                <aside
                    className={`shrink-0 border-r flex flex-col select-none overflow-y-auto transition-transform duration-200 ${
                        narrow ? 'fixed left-0 bottom-0' : 'relative'
                    }`}
                    style={{
                        top: narrow ? 'var(--topbar-h)' : undefined,
                        width: narrow ? 'var(--nav-w)' : collapsed ? 'var(--nav-w-collapsed)' : 'var(--nav-w)',
                        zIndex: narrow ? 'var(--z-toast)' : undefined,
                        backgroundColor: 'var(--bg-chrome)',
                        borderColor: 'var(--border)',
                        transform: narrow && !navOpen ? 'translateX(-100%)' : undefined,
                        boxShadow: drawerOpen ? 'var(--shadow-pop)' : undefined,
                    }}
                    aria-label={t('nav.ariaLabel')}
                >
                    <nav className="flex-1 py-2">
                        <SectionHead collapsed={collapsed}>{t('nav.studio')}</SectionHead>
                        <div className="px-2 space-y-0.5">
                            {GLOBAL_ITEMS.map((item) => (
                                <NavItem
                                    key={item.path}
                                    active={location.pathname === item.path}
                                    collapsed={collapsed}
                                    icon={item.icon}
                                    label={t(item.labelKey)}
                                    onClick={() => navigate(item.path)}
                                />
                            ))}
                        </div>

                        {activeProjectId ? (
                            <>
                                <SectionHead collapsed={collapsed}>
                                    <span title={activeProject?.title}>{activeProject?.title || t('nav.currentProject')}</span>
                                </SectionHead>
                                <div className="px-2 space-y-0.5">
                                    {PROJECT_VIEW_ITEMS.map((item) => {
                                        const label = viewLabels[item.key] || item.labelKey
                                        const active = item.key === 'novel'
                                            ? isNovelRoute
                                            : !isNovelRoute && !isContinuationRoute && !isEpisodeRoute && !isEditorRoute && !isMangaDexRoute && currentView === item.key
                                        return (
                                            <NavItem
                                                key={item.key}
                                                active={active}
                                                collapsed={collapsed}
                                                icon={item.icon}
                                                label={t(label)}
                                                onClick={() => navigate(`/projects/${activeProjectId}${item.key === 'novel' ? '/novel' : `?view=${item.key}`}`)}
                                            />
                                        )
                                    })}
                                    <NavItem
                                        active={isMangaDexRoute}
                                        collapsed={collapsed}
                                        icon={IconImport}
                                        label={t('nav.mangadexImport')}
                                        onClick={() => navigate(`/projects/${activeProjectId}/imports/mangadex`)}
                                    />
                                </div>
                            </>
                        ) : (
                            !collapsed && projects.length > 0 && (
                                <>
                                    <SectionHead collapsed={collapsed}>{t('nav.recent')}</SectionHead>
                                    <div className="px-2 space-y-0.5">
                                        {projects.slice(0, 6).map((p) => (
                                            <NavItem
                                                key={p.id}
                                                active={false}
                                                collapsed={collapsed}
                                                icon={IconBook}
                                                label={p.title}
                                                onClick={() => navigate(projectWorkspace(p))}
                                                trailing={
                                                    <span className="mf-label ml-auto shrink-0">{projectTypeLabel(p)}</span>
                                                }
                                            />
                                        ))}
                                    </div>
                                </>
                            )
                        )}
                    </nav>
                </aside>

                <main
                    className={`flex-1 min-w-0 min-h-0 ${
                        isFullBleedWorkspace ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
                    }`}
                >
                    {isFullBleedWorkspace ? (
                        <div className="flex-1 min-h-0 flex flex-col">
                            <Outlet />
                        </div>
                    ) : (
                        <div className="max-w-[1380px] mx-auto px-6 py-6">
                            <Outlet />
                        </div>
                    )}
                </main>
            </div>
        </div>
    )
}
