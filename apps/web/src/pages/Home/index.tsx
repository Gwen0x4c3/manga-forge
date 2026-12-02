import { projectTypeLabel, projectWorkspace } from '@/utils/project'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '@douyinfe/semi-ui'
import { useQuery } from '@tanstack/react-query'
import { projectService, storageFileUrl } from '@/services/project'
import { IconPlus, IconBook, IconArrowRight } from '@/components/StudioIcons'
import { useTranslation } from 'react-i18next'

const WORKFLOW_STAGES = [
    {
        titleKey: 'workflow.importTitle',
        descKey: 'workflow.importDesc',
    },
    {
        titleKey: 'workflow.parseTitle',
        descKey: 'workflow.parseDesc',
    },
    {
        titleKey: 'workflow.knowledgeTitle',
        descKey: 'workflow.knowledgeDesc',
    },
    {
        titleKey: 'workflow.storyboardTitle',
        descKey: 'workflow.storyboardDesc',
    },
    {
        titleKey: 'workflow.letteringTitle',
        descKey: 'workflow.letteringDesc',
    },
] as const

export default function HomePage() {
    const { t } = useTranslation('home')
    const navigate = useNavigate()
    const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({})
    const { data, isLoading } = useQuery({
        queryKey: ['projects', '', 1, 8],
        queryFn: () => projectService.list(undefined, { page: 1, page_size: 8 }),
    })

    const projects = data?.items || []

    return (
        <div className="space-y-10">
            <section className="flex flex-col gap-6 md:flex-row md:items-start md:justify-between">
                <div className="space-y-2.5">
                    <h1 className="mf-title text-[32px] leading-[1.25] m-0">
                        {t('hero.title')}
                    </h1>
                    <p className="text-[14px] leading-relaxed m-0 max-w-[60ch] text-[var(--text-secondary)]">
                        {t('hero.description')}
                    </p>
                </div>

                <div className="flex shrink-0 items-center gap-2 md:pt-1">
                    <Button theme="light" icon={<IconBook size={14} />} onClick={() => navigate('/projects')}>
                        {t('hero.allProjects', { count: data?.total ?? 0 })}
                    </Button>
                    <Button theme="solid" icon={<IconPlus size={14} />} onClick={() => navigate('/projects?create=1')}>
                        {t('hero.createProject')}
                    </Button>
                </div>
            </section>

            <section className="space-y-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        {t('recent.title')}
                    </h2>
                    <button
                        type="button"
                        onClick={() => navigate('/projects')}
                        className="flex h-8 items-center gap-1 rounded-[var(--radius-md)] border-0 bg-transparent px-2 text-[13px] cursor-pointer text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                    >
                        {t('recent.openLibrary')} <IconArrowRight size={14} />
                    </button>
                </div>

                {isLoading ? (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                        {[0, 1, 2, 3].map((i) => (
                            <div key={i} className="flex gap-4 border-b border-[var(--border)] pb-4">
                                <div className="mf-skeleton h-24 w-[72px] shrink-0" />
                                <div className="flex-1 space-y-2">
                                    <div className="mf-skeleton h-4 w-1/2" />
                                    <div className="mf-skeleton h-3 w-1/4" />
                                    <div className="mf-skeleton h-3 w-full" />
                                </div>
                            </div>
                        ))}
                    </div>
                ) : projects.length === 0 ? (
                    <div className="mf-empty">
                        <div className="mf-empty-title">{t('recent.emptyTitle')}</div>
                        <div>{t('recent.emptyDescription')}</div>
                        <Button theme="light" onClick={() => navigate('/projects?create=1')}>
                            {t('recent.createFirst')}
                        </Button>
                    </div>
                ) : (
                    <div className="grid grid-cols-1 xl:grid-cols-2 gap-x-10">
                        {projects.map((p) => {
                            const mainPlot = p.canon_rules?.story_bible?.main_plot
                            const epTotal = p.episode_count ?? 0
                            const epDone = p.understood_count ?? 0
                            return (
                                <div
                                    key={p.id}
                                    onClick={() => navigate(projectWorkspace(p))}
                                    className="flex gap-4 border-b border-[var(--border)] py-4 cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                                >
                                    <div
                                        className="h-24 w-[72px] shrink-0 overflow-hidden rounded-[var(--radius-md)]"
                                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                                    >
                                        {p.cover_image_path && !brokenCovers[p.id] ? (
                                            <img
                                                src={storageFileUrl(p.cover_image_path)}
                                                alt={p.title}
                                                onError={() =>
                                                    setBrokenCovers((prev) => ({ ...prev, [p.id]: true }))
                                                }
                                                className="h-full w-full object-cover object-top"
                                            />
                                        ) : (
                                            <div className="mf-title line-clamp-3 flex h-full w-full items-center justify-center p-1.5 text-center text-[15px] leading-[1.25]" title={p.title}>
                                                {p.title}
                                            </div>
                                        )}
                                    </div>

                                    <div className="min-w-0 flex-1">
                                        <h3 className="text-[14px] font-semibold m-0 truncate text-[var(--text-primary)]">
                                            {p.title}
                                        </h3>
                                        <div className="mt-0.5 flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                                            <span>{projectTypeLabel(p)}</span>
                                            <span className="mf-num">{t('recent.episodeProgress', { done: epDone, count: epTotal })}</span>
                                        </div>
                                        <p className="text-[13px] leading-relaxed m-0 mt-1.5 line-clamp-2 text-[var(--text-secondary)]">
                                            {mainPlot?.current_arc || p.description || t('recent.defaultDescription')}
                                        </p>
                                        <div
                                            className="mt-2 flex items-center gap-3 text-[12px]"
                                            onClick={(e) => e.stopPropagation()}
                                        >
                                            <button
                                                type="button"
                                                onClick={() => navigate(`/projects/${p.id}?view=characters`)}
                                                className="-mx-1 inline-flex h-8 cursor-pointer items-center rounded-[var(--radius-md)] border-0 bg-transparent px-1 font-[inherit] text-[12px] text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)]"
                                            >
                                                {t('recent.characters')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => navigate(`/projects/${p.id}?view=pits`)}
                                                className="-mx-1 inline-flex h-8 cursor-pointer items-center rounded-[var(--radius-md)] border-0 bg-transparent px-1 font-[inherit] text-[12px] text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)]"
                                            >
                                                {t('recent.pits')}
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => navigate(`/projects/${p.id}?view=qa`)}
                                                className="-mx-1 inline-flex h-8 cursor-pointer items-center rounded-[var(--radius-md)] border-0 bg-transparent px-1 font-[inherit] text-[12px] text-[var(--text-secondary)] transition-colors hover:text-[var(--accent)]"
                                            >
                                                {t('recent.qa')}
                                            </button>
                                        </div>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                )}
            </section>

            <section className="space-y-4">
                <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                    {t('workflow.title')}
                </h2>
                <ol className="grid grid-cols-1 gap-x-10 gap-y-4 m-0 p-0 md:grid-cols-2 list-none">
                    {WORKFLOW_STAGES.map((s, i) => (
                        <li key={s.titleKey} className="flex gap-3 border-b border-[var(--border)] pb-4">
                            <span className="mf-num text-[12px] leading-6 text-[var(--text-muted)]">{i + 1}</span>
                            <div className="space-y-1">
                                <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                                    {t(s.titleKey)}
                                </div>
                                <p className="text-[13px] leading-relaxed m-0 text-[var(--text-secondary)]">
                                    {t(s.descKey)}
                                </p>
                            </div>
                        </li>
                    ))}
                </ol>
            </section>
        </div>
    )
}
