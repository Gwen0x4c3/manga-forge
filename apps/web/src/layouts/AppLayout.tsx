import { projectTypeLabel, projectWorkspace } from '@/utils/project'
import { Link, NavLink, Outlet, useNavigate, useNavigationType, useLocation, useMatches, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useLayoutEffect, useRef, useState, type ComponentType, type ReactNode } from 'react'
import Select from '@/i18n/LocalizedSelect'
import { projectService } from '@/services/project'
import { NARROW_QUERY, useAppStore, type StudioTheme } from '@/stores/app'
import './studio.css'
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
    { path: '/', tab: 'masthead.home', labelKey: 'view.overview', icon: IconHome },
    { path: '/projects', tab: 'masthead.library', labelKey: 'view.library', icon: IconBook },
    { path: '/models', tab: 'masthead.models', labelKey: 'view.models', icon: IconModelHub },
    { path: '/usage', tab: 'masthead.usage', labelKey: 'view.usage', icon: IconTelemetry },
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
            className={`mf-rail-link w-full h-8 rounded-md border-0 cursor-pointer flex items-center text-[13px] transition-colors ${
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
    const matches = useMatches()
    const [searchParams] = useSearchParams()
    const narrow = useMediaQuery(NARROW_QUERY)
    const { theme, setTheme, sidebarCollapsed, toggleSidebar, navOpen, setNavOpen } = useAppStore()
    const { t } = useTranslation(['layout', 'common'])
    const locale = activeLocale()
    const ActiveThemeIcon = (THEMES.find(option => option.key === theme) ?? THEMES[0]).icon

    const activeProjectId = matches.find(match => match.id === 'project')?.params.projectId
    const routeId = matches.at(-1)?.id
    const isDirectory = routeId === 'directory'
    const rawView = searchParams.get('view') || 'episodes'
    const currentView = rawView === 'world' ? 'story' : rawView === 'atlas' ? 'characters' : rawView
    const mode = searchParams.get('mode')
    const pathname = location.pathname.replace(/\/+$/, '') || '/'

    const { data: projectsData } = useQuery({
        queryKey: ['projects-nav'],
        queryFn: () => projectService.list(undefined, { page: 1, page_size: 30 }),
        staleTime: 30_000,
    })

    const projects = projectsData?.items || []
    const { data: projectDetail } = useQuery({
        queryKey: ['project', activeProjectId],
        queryFn: () => projectService.get(activeProjectId!),
        enabled: Boolean(activeProjectId),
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

    const projectLabels: Record<string, string> = {
        editor: t('breadcrumb.editor'),
        reader: t('breadcrumb.episode'),
        mangadex: t('breadcrumb.mangadex'),
        novel: t('breadcrumb.novel'),
        continuations: t('breadcrumb.continuation'),
    }
    const breadcrumbLeaf = isDirectory
        ? isNovelSourceMemory ? memoryLabel
            : mode === 'continuation' && (currentView === 'pits' || currentView === 'story')
                ? t(currentView === 'pits' ? 'breadcrumb.continuationPits' : 'breadcrumb.continuationStory')
                : t(viewLabels[currentView] || 'view.episodes')
        : projectLabels[routeId ?? '']

    const isFullBleedWorkspace =
        matches.some(match => match.id === 'project-canvas') ||
        (isDirectory && !isNovelSourceMemory && ['characters', 'pits', 'qa'].includes(currentView))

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
    const paperPage = activeProjectId ? null : pathname
    const navigationType = useNavigationType()
    const main = useRef<HTMLElement>(null)
    const scrollView = paperPage || [location.pathname, currentView, mode].join('|')
    const previousPage = useRef({ view: scrollView, key: location.key })
    const paperScroll = useRef(new Map<string, number>())
    useLayoutEffect(() => {
        const scroller = main.current
        if (!scroller) return
        // The masthead stays fixed and the document itself never scrolls.
        if (previousPage.current.view !== scrollView) {
            scroller.scrollTop = navigationType === 'POP' ? paperScroll.current.get(location.key) ?? 0 : 0
        }
        if (navigationType === 'REPLACE') paperScroll.current.delete(previousPage.current.key)
        if (!isFullBleedWorkspace) paperScroll.current.set(location.key, scroller.scrollTop)
        previousPage.current = { view: scrollView, key: location.key }
    }, [scrollView, isFullBleedWorkspace, navigationType, location.key])

    return (
        <div
            className="h-dvh w-full overflow-hidden flex flex-col"
            data-workspace={activeProjectId ? 'project' : 'global'}
            style={{ backgroundColor: 'var(--desk-paper)', color: 'var(--text-primary)' }}
        >
            <header className={`mf-masthead${paperPage ? ' mf-masthead-paper' : ''}`}>
                <div className="mf-masthead-inner">
                    {(narrow || activeProjectId) && <button className="mf-menu-button" type="button"
                        onClick={narrow ? () => setNavOpen(!navOpen) : toggleSidebar}
                        title={t(narrow ? (navOpen ? 'common:action.close' : 'nav.open') : collapsed ? 'nav.expand' : 'nav.collapse')}
                        aria-label={t(narrow ? (navOpen ? 'common:action.close' : 'nav.open') : collapsed ? 'nav.expand' : 'nav.collapse')}
                        aria-expanded={narrow ? navOpen : !collapsed} aria-controls="workspace-nav">
                        {narrow ? <IconMenu size={19} /> : <IconSidebarToggle size={17} />}
                    </button>}
                    <Link to="/" className="mf-wordmark" aria-label={t('nav.homeAria')}>
                        <MangaForgeLogo size={27} /><span>MangaForge</span>
                    </Link>
                    <nav className="mf-global-tabs" aria-label={t('nav.studio')}>
                        {GLOBAL_ITEMS.map(item => <NavLink key={item.path} to={item.path} end={item.path === '/'}>
                            {t(item.tab)}
                        </NavLink>)}
                    </nav>
                    <div className="mf-preferences">
                        <div className="mf-theme-segments" role="radiogroup" aria-label={t('common:theme.label')}>
                            {THEMES.map(({ key, icon: Icon, labelKey, ariaKey }) => (
                                <label key={key} title={t(labelKey)}>
                                    <input type="radio" name="studio-theme" value={key} aria-label={t(ariaKey)}
                                        checked={theme === key} onChange={() => setTheme(key)} />
                                    <Icon size={16} />
                                </label>
                            ))}
                        </div>
                        <label className="mf-theme-picker" title={t('common:theme.label')}>
                            <ActiveThemeIcon size={16} />
                            <select aria-label={t('common:theme.label')} value={theme}
                                onChange={e => setTheme(e.target.value as StudioTheme)}>
                                {THEMES.map(option => <option key={option.key} value={option.key}>{t(option.ariaKey)}</option>)}
                            </select>
                        </label>
                        <div className="mf-language-picker" role="group" aria-label={t('common:language.label')}>
                            {LOCALES.map(option => <button type="button" key={option.code} lang={option.code}
                                title={t(option.labelKey)} aria-label={t(option.labelKey)} aria-pressed={locale === option.code}
                                onClick={() => void changeLocale(option.code)}>{option.short}</button>)}
                        </div>
                        <Link className="mf-mast-create" to="/projects?create=1" replace={paperPage === '/projects'}
                            title={t('nav.createProject')} aria-label={t('nav.createProject')}>
                            <IconPlus size={16} /><span>{t('nav.createProject')}</span>
                        </Link>
                    </div>
                </div>
            </header>

            <div className="flex-1 min-h-0 flex overflow-hidden relative">
                {drawerOpen && (
                    <div
                        className="fixed inset-0"
                        style={{ top: 'var(--mast-height)', backgroundColor: 'var(--scrim)', zIndex: 'var(--z-modal)' }}
                        onClick={() => setNavOpen(false)}
                        aria-hidden="true"
                    />
                )}

                {(narrow || activeProjectId) && <aside id="workspace-nav" inert={narrow && !navOpen}
                    className={`shrink-0 border-r flex flex-col select-none overflow-y-auto transition-transform duration-200 ${
                        narrow ? 'fixed left-0 bottom-0' : 'relative'
                    }`}
                    style={{
                        top: narrow ? 'var(--mast-height)' : undefined,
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
                        {narrow && <>
                            <SectionHead collapsed={collapsed}>{t('nav.studio')}</SectionHead>
                            <div className="px-2 space-y-0.5">
                                {GLOBAL_ITEMS.map(item => (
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
                        </>}

                        {activeProjectId ? (
                            <>
                                {!collapsed && <div className="mf-project-switch">
                                    <Select aria-label={t('nav.projectSwitcher')} borderless size="small" value={activeProjectId}
                                        onChange={value => {
                                            const project = projects.find(p => p.id === value)
                                            if (project) navigate(projectWorkspace(project))
                                            else if (value === '__all__') navigate('/projects')
                                        }}>
                                        <Select.Option value="__all__">{t('nav.allProjects')}</Select.Option>
                                        {activeProject && !projects.some(p => p.id === activeProjectId) &&
                                            <Select.Option value={activeProject.id}>{activeProject.title}</Select.Option>}
                                        {projects.map(p => <Select.Option key={p.id} value={p.id} label={p.title}>
                                            {p.title}<span className="mf-label ml-2">{projectTypeLabel(p)}</span>
                                        </Select.Option>)}
                                    </Select>
                                    {breadcrumbLeaf && <div className="mf-current-view">{breadcrumbLeaf}</div>}
                                </div>}
                                <div className="px-2 space-y-0.5">
                                    {PROJECT_VIEW_ITEMS.map((item) => {
                                        const label = viewLabels[item.key] || item.labelKey
                                        const active = item.key === 'novel'
                                            ? routeId === 'novel'
                                            : isDirectory && currentView === item.key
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
                                        active={routeId === 'mangadex'}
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
                </aside>}

                <main ref={main} inert={drawerOpen}
                    onScroll={!isFullBleedWorkspace ? event => { paperScroll.current.set(location.key, event.currentTarget.scrollTop) } : undefined}
                    className={`flex-1 min-w-0 min-h-0 ${
                        isFullBleedWorkspace ? 'overflow-hidden flex flex-col' : 'overflow-y-auto'
                    }`}
                >
                    {paperPage ? (
                        <div className="mf-paper"><div className="mf-paper-width mf-global-content"><Outlet /></div></div>
                    ) : isFullBleedWorkspace ? (
                        <div className="flex-1 min-h-0 flex flex-col">
                            <Outlet />
                        </div>
                    ) : (
                        <div className="mf-content">
                            <Outlet />
                        </div>
                    )}
                </main>
            </div>
        </div>
    )
}
