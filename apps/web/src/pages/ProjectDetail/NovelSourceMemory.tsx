import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Button } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { Project } from '@/services/project'
import SourceFindings from '@/pages/NovelStudio/SourceFindings'

export default function NovelSourceMemory({ project, view }: { project: Project; view: 'pits' | 'story' }) {
    const { t } = useTranslation(['projectDetail', 'common'])
    const series = useQuery({
        queryKey: ['novel', project.id],
        queryFn: () => novelService.get(project.id),
        enabled: project.has_novel,
        refetchInterval: (query) => query.state.data?.volumes.some(
            (volume) => volume.chapters.some((chapter) => chapter.analysis_status === 'running'),
        ) ? 3000 : false,
    })
    const isClueView = view === 'pits'
    const title = t(isClueView ? 'sourceMemory.titlePits' : 'sourceMemory.titleStory')
    const chapters = series.data?.volumes.flatMap((volume) => volume.chapters) || []
    const findings = (series.data?.findings || []).filter((item) => (
        item.kind === (isClueView ? 'foreshadow' : 'fact') && item.evidence.length > 0
    ))
    const source = `/projects/${project.id}/novel?tab=source`
    const emptyDescription = chapters.some((chapter) => chapter.analysis_status === 'completed')
        ? t(isClueView ? 'sourceMemory.emptyPits' : 'sourceMemory.emptyFacts')
        : chapters.some((chapter) => chapter.analysis_status !== 'not_applicable')
          ? t('sourceMemory.emptyPending')
          : t('sourceMemory.emptyNoNovel')

    return (
        <section className="max-w-[880px] space-y-5">
            <header className="space-y-2 border-b border-[var(--border)] pb-4">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <h1 className="mf-title m-0 text-[24px]">{title}</h1>
                    <span className="text-[13px] text-[var(--text-muted)]">{project.title}</span>
                </div>
                <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                    {t(isClueView ? 'sourceMemory.hintPits' : 'sourceMemory.hintStory')}
                </p>
                <Link to={source} className="mf-link inline-block text-[14px]">{t('sourceMemory.viewChapters')}</Link>
            </header>
            {series.isLoading && (
                <div aria-busy="true" className="space-y-2">
                    {Array.from({ length: 6 }, (_, i) => (
                        <div
                            key={i}
                            className="flex items-center gap-3 border-b border-[var(--border-subtle)] py-2.5"
                        >
                            <div className="mf-skeleton h-3.5 w-40" />
                            <div className="mf-skeleton h-3 w-12" />
                        </div>
                    ))}
                </div>
            )}
            {series.isError && (
                <div
                    role="alert"
                    className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] bg-[var(--status-danger-soft)] px-4 py-2.5 text-[13px] text-[var(--status-danger)]"
                >
                    <span>{t('sourceMemory.loadError')}</span>
                    <Button size="small" theme="light" onClick={() => series.refetch()}>{t('common:action.retry')}</Button>
                </div>
            )}
            {findings.length > 0 && series.data && <SourceFindings projectId={project.id} series={series.data} findings={findings} />}
            {!series.isLoading && !series.isError && findings.length === 0 && (
                <div className="mf-empty">
                    <div className="mf-empty-title text-[14px]">{emptyDescription}</div>
                </div>
            )}
            <footer className="border-t border-[var(--border)] pt-3">
                <Link to={`?view=${view}&mode=continuation`} className="mf-link text-[14px]">
                    {isClueView ? t('sourceMemory.manageContinuationPits') : t('sourceMemory.openContinuationStory')}
                </Link>
            </footer>
        </section>
    )
}
