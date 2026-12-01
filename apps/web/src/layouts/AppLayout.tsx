import { projectTypeLabel, projectWorkspace } from '@/utils/project'
import { Outlet, useNavigate, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { Select } from '@douyinfe/semi-ui'
import { projectService } from '@/services/project'
import { NARROW_QUERY, useAppStore, type StudioTheme } from '@/stores/app'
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
    { key: 'novel', label: '小说改编', icon: IconBook },
    { key: 'episodes', label: '章节目录', icon: IconChapters },
    { key: 'characters', label: '人物关系图谱', icon: IconGraph },
    { key: 'pits', label: '伏笔追踪', icon: IconTimeline },
    { key: 'qa', label: '剧情侦探 QA', icon: IconResearch },
    { key: 'story', label: '世界观与设定', icon: IconBook },
    { key: 'branches', label: '平行世界线', icon: IconBranch },
    { key: 'assets', label: '创作资产库', icon: IconAssets },
    { key: 'usage', label: '模型用量', icon: IconTelemetry },
]

const VIEW_LABELS: Record<string, string> = {
    episodes: '章节目录',
    characters: '人物关系图谱',
    pits: '伏笔追踪',
    qa: '剧情侦探 QA',
    story: '世界观与设定',
    branches: '平行世界线',
    assets: '创作资产库',
    usage: '模型用量',
}

const GLOBAL_ITEMS = [
    { path: '/', label: '工作台概览', icon: IconHome },
    { path: '/projects', label: '连载作品库', icon: IconBook },
    { path: '/models', label: '模型与服务商', icon: IconModelHub },
    { path: '/usage', label: '用量与作图日志', icon: IconTelemetry },
]

const THEMES: Array<{ key: StudioTheme; label: string; icon: ComponentType<{ size?: number }> }> = [
    { key: 'light', label: '浅色', icon: IconSun },
    { key: 'dark', label: '深色', icon: IconMoon },
    { key: 'sepia', label: '护眼', icon: IconSepia },
]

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
    const viewLabels = isNovelProject
        ? { ...VIEW_LABELS, pits: '原著伏笔', story: '原著事实与设定' }
        : VIEW_LABELS
    const memoryLabel = currentView === 'pits' ? '原著伏笔' : '原著事实与设定'

    const breadcrumbLeaf = isEditorRoute
        ? '漫画编辑器'
        : isEpisodeRoute
          ? '章节阅读与原稿'
          : isMangaDexRoute
            ? 'MangaDex 导入'
            : isNovelRoute
              ? '小说改编'
              : isContinuationRoute ? '原著续画方案'
              : activeProjectId
              ? isNovelSourceMemory
                ? memoryLabel
                : mode === 'continuation' && (currentView === 'pits' || currentView === 'story')
                  ? currentView === 'pits' ? '续作伏笔' : '续作设定与剧情记忆'
                  : viewLabels[currentView] || '章节目录'
              : location.pathname.startsWith('/models')
                ? '模型与服务商'
                : location.pathname.startsWith('/usage')
                  ? '模型用量与作图日志'
                  : location.pathname.startsWith('/projects')
                    ? '连载作品库'
                    : '工作台概览'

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
                        title={narrow ? '打开导航' : sidebarCollapsed ? '展开导航栏' : '折叠导航栏'}
                        aria-label={narrow ? '打开导航' : sidebarCollapsed ? '展开导航栏' : '折叠导航栏'}
                        aria-expanded={narrow ? navOpen : !sidebarCollapsed}
                        className="w-8 h-8 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        {narrow ? <IconMenu size={16} /> : <IconSidebarToggle size={15} />}
                    </button>

                    <button
                        type="button"
                        onClick={() => navigate('/')}
                        aria-label="MangaForge 工作台"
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
                                aria-label="切换作品"
                                borderless
                            >
                                <Select.Option value="__all__">全部连载作品</Select.Option>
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
                            连载作品库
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
                        aria-label="界面主题"
                        className="flex items-center rounded-md p-0.5"
                        style={{ border: '1px solid var(--border)', backgroundColor: 'var(--bg-panel)' }}
                    >
                        {THEMES.map((t) => {
                            const on = theme === t.key
                            const ThemeIcon = t.icon
                            return (
                                <button
                                    key={t.key}
                                    type="button"
                                    title={t.label}
                                    aria-label={`${t.label}主题`}
                                    aria-pressed={on}
                                    onClick={() => setTheme(t.key)}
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

                    <button
                        type="button"
                        aria-label="新建作品"
                        onClick={() => navigate('/projects?create=1')}
                        className="h-8 px-2.5 rounded-md flex items-center gap-1.5 text-[13px] font-medium cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                        style={{
                            backgroundColor: 'var(--bg-panel)',
                            border: '1px solid var(--border)',
                            color: 'var(--text-primary)',
                        }}
                    >
                        <IconPlus size={14} />
                        <span className="hidden sm:inline">新建作品</span>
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
                    aria-label="全局导航"
                >
                    <nav className="flex-1 py-2">
                        <SectionHead collapsed={collapsed}>工作室</SectionHead>
                        <div className="px-2 space-y-0.5">
                            {GLOBAL_ITEMS.map((item) => (
                                <NavItem
                                    key={item.path}
                                    active={location.pathname === item.path}
                                    collapsed={collapsed}
                                    icon={item.icon}
                                    label={item.label}
                                    onClick={() => navigate(item.path)}
                                />
                            ))}
                        </div>

                        {activeProjectId ? (
                            <>
                                <SectionHead collapsed={collapsed}>
                                    <span title={activeProject?.title}>{activeProject?.title || '当前连载'}</span>
                                </SectionHead>
                                <div className="px-2 space-y-0.5">
                                    {PROJECT_VIEW_ITEMS.map((item) => {
                                        const label = viewLabels[item.key] || item.label
                                        const active = item.key === 'novel'
                                            ? isNovelRoute
                                            : !isNovelRoute && !isContinuationRoute && !isEpisodeRoute && !isEditorRoute && !isMangaDexRoute && currentView === item.key
                                        return (
                                            <NavItem
                                                key={item.key}
                                                active={active}
                                                collapsed={collapsed}
                                                icon={item.icon}
                                                label={label}
                                                onClick={() => navigate(`/projects/${activeProjectId}${item.key === 'novel' ? '/novel' : `?view=${item.key}`}`)}
                                            />
                                        )
                                    })}
                                    <NavItem
                                        active={isMangaDexRoute}
                                        collapsed={collapsed}
                                        icon={IconImport}
                                        label="MangaDex 导入"
                                        onClick={() => navigate(`/projects/${activeProjectId}/imports/mangadex`)}
                                    />
                                </div>
                            </>
                        ) : (
                            !collapsed && projects.length > 0 && (
                                <>
                                    <SectionHead collapsed={collapsed}>最近作品</SectionHead>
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
