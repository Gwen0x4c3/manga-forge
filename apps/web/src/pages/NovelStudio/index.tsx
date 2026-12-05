import WorkspaceActions from '@/components/WorkspaceActions'
import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Banner, Button, Input, TextArea, Toast } from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { novelService } from '@/services/novel'
import type { NovelBulkRun, NovelChapter, NovelSeries, NovelVisualProfile } from '@/services/novel'
import { projectService } from '@/services/project'
import UploadNovelVolume from '@/components/UploadNovelVolume'
import NovelOutputLanguage from '@/components/NovelOutputLanguage'
import DeleteProjectButton from '@/components/DeleteProjectButton'
import { defaultNovelLanguage, normalizeNovelLanguage } from '@/utils/novelLanguage'
import NovelPlanning, { ProduceNextEpisode } from './NovelPlanning'
import AssetReadiness from './AssetReadiness'
import Illustrations from './Illustrations'
import ImportChapter from './ImportChapter'
import StyleReferences from './StyleReferences'
import SourceFindings from './SourceFindings'
import { colorLabelKeys, presetLabelKeys } from './visualLabels'
import { Chevron, Field, summaryClass, TextSkeleton } from './fields'

const analysisLabelKeys = {
    pending: 'analysis.pending',
    running: 'analysis.running',
    completed: 'analysis.completed',
    failed: 'analysis.failed',
    not_applicable: 'analysis.notApplicable',
} as const satisfies Record<NovelChapter['analysis_status'], string>

const analysisStatusClass: Record<NovelChapter['analysis_status'], string> = {
    pending: 'text-[var(--text-secondary)]',
    running: 'text-[var(--text-secondary)]',
    completed: 'text-[var(--text-muted)]',
    failed: 'text-[var(--status-danger)]',
    not_applicable: 'text-[var(--text-muted)]',
}

const TAB_ITEMS = [
    { key: 'source', labelKey: 'tab.source' },
    { key: 'visual', labelKey: 'tab.visual' },
    { key: 'plan', labelKey: 'tab.plan' },
] as const
type TabKey = (typeof TAB_ITEMS)[number]['key']

const WIDE_QUERY = '(min-width: 1024px)'
function useWideLayout() {
    const [wide, setWide] = useState(() => typeof window !== 'undefined' && window.matchMedia(WIDE_QUERY).matches)
    useEffect(() => {
        const media = window.matchMedia(WIDE_QUERY)
        const onChange = () => setWide(media.matches)
        onChange()
        media.addEventListener('change', onChange)
        return () => media.removeEventListener('change', onChange)
    }, [])
    return wide
}

function isBulkActive(status?: NovelBulkRun['status']) {
    return status === 'queued' || status === 'running' || status === 'retrying'
}

function ChapterStatus({ status }: { status: NovelChapter['analysis_status'] }) {
    const { t } = useTranslation('novel')
    return (
        <span className={`flex items-center gap-1.5 text-[12px] leading-4 ${analysisStatusClass[status]}`} role={status === 'running' ? 'status' : undefined}>
            {status === 'running' && (
                <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rounded-full bg-[var(--text-secondary)]" />
            )}
            {t(analysisLabelKeys[status])}
        </span>
    )
}

/** The chapter list of the reading pane: label, title, status on 36px rows */
function ChapterList({ series, chapterId, onJump }: { series: NovelSeries; chapterId?: string; onJump: (id: string) => void }) {
    const { t } = useTranslation('novel')
    return (
        <nav aria-label={t('chapter.listAria')}>
            {series.volumes.map((volume) => (
                <div key={volume.id}>
                    <h3 className="m-0 flex h-8 items-center gap-2 px-3 text-[13px] font-semibold">
                        <span className="mf-label mf-num shrink-0">{t('volume.label', { number: volume.number })}</span>
                        <span className="truncate">{volume.title}</span>
                    </h3>
                    {volume.chapters.map((item) => {
                        const current = item.id === chapterId
                        return (
                            <button
                                key={item.id}
                                type="button"
                                aria-current={current ? 'page' : undefined}
                                className={`flex min-h-9 w-full flex-col justify-center rounded-md border-0 px-3 py-2 text-left cursor-pointer transition-colors ${current ? '' : 'hover:bg-[var(--bg-hover)]'}`}
                                style={{ backgroundColor: current ? 'var(--accent-subtle)' : 'transparent' }}
                                onClick={() => onJump(item.id)}
                            >
                                <span className="flex items-center justify-between gap-2 text-[13px] font-medium leading-4">
                                    <span>{t('chapter.numbered', { number: item.number })}</span>
                                    <ChapterStatus status={item.analysis_status} />
                                </span>
                                <span className="block truncate text-[13px] leading-4 text-[var(--text-secondary)]">{item.title}</span>
                            </button>
                        )
                    })}
                </div>
            ))}
        </nav>
    )
}

function ReadingSkeleton() {
    return (
        <div className="space-y-6" aria-busy="true">
            <div className="space-y-3">
                <div className="mf-skeleton h-6 w-2/5" />
                <TextSkeleton lines={[100, 94]} />
            </div>
            <TextSkeleton lines={[100, 97, 92, 100, 58, 100, 95, 74, 100, 88]} />
        </div>
    )
}

/** Two-pane loading state: the chapter list and the reading column, both empty */
function ReadingLayoutSkeleton() {
    return (
        <div className="flex min-h-0 flex-1" aria-busy="true">
            <aside className="w-[280px] shrink-0 space-y-2 border-r p-3" style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border)' }}>
                {[0, 1, 2, 3, 4, 5, 6, 7].map((index) => (
                    <div key={index} className="space-y-1.5 rounded-md p-2" style={{ backgroundColor: index === 0 ? 'var(--accent-subtle)' : 'transparent' }}>
                        <div className="mf-skeleton h-3.5 w-1/3" />
                        <div className="mf-skeleton h-3.5" style={{ width: `${80 - index * 4}%` }} />
                    </div>
                ))}
            </aside>
            <section className="min-w-0 flex-1 overflow-y-auto">
                <div className="mx-auto w-full max-w-[68ch] px-6 py-6 text-[16px]"><ReadingSkeleton /></div>
            </section>
        </div>
    )
}

function BlockSkeleton() {
    return (
        <div className="space-y-6" aria-busy="true">
            <div className="mf-skeleton h-5 w-1/4" />
            <TextSkeleton lines={[100, 60]} className="max-w-[68ch]" />
            <div className="grid gap-4 md:grid-cols-2">
                {[0, 1, 2, 3].map((index) => (
                    <div key={index} className="space-y-2">
                        <div className="mf-skeleton h-3.5 w-1/3" />
                        <div className="mf-skeleton h-8" />
                    </div>
                ))}
            </div>
        </div>
    )
}

/** A chapter still waiting for, or running, its understanding */
const needsUnderstanding = (chapter: NovelChapter) =>
    chapter.analysis_status !== 'completed' && chapter.analysis_status !== 'not_applicable'

function UnderstandSource({ projectId, series, bulkRun }: { projectId: string; series: NovelSeries; bulkRun?: NovelBulkRun }) {
    const { t } = useTranslation('novel')
    const [params, setParams] = useSearchParams()
    const [scope, setScope] = useState(() => params.get('source-volume') || 'all')
    const queryClient = useQueryClient()
    const activeScope = params.get('source-volume')
    const activeVolumes = activeScope ? series.volumes.filter((volume) => volume.id === activeScope) : series.volumes
    const activeVolume = activeVolumes.find((volume) => volume.id === bulkRun?.volume_id)
        || activeVolumes.find((volume) => volume.chapters.some((chapter) => chapter.analysis_status === 'running'))
    const activeChapter = activeVolume?.chapters.find((chapter) => chapter.id === bulkRun?.chapter_id)
        || activeVolume?.chapters.find((chapter) => chapter.analysis_status === 'running')
    const incompleteVolumes = series.volumes.filter((volume) => volume.chapters.some(needsUnderstanding))
    const bulkActive = isBulkActive(bulkRun?.status)
    const scopeValue = incompleteVolumes.some((volume) => volume.id === scope) ? scope : 'all'
    const bulk = useMutation({
        mutationFn: () => novelService.understandSeries(projectId, scopeValue === 'all' ? undefined : scopeValue),
        onSuccess: ({ task_id, chapter_count }) => {
            if (!task_id || !chapter_count) {
                Toast.info(t('understand.allDone'))
                queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
                return
            }
            queryClient.setQueryData<NovelBulkRun>(['novel-bulk', projectId, task_id], {
                status: 'queued', chapter_count, completed_count: 0,
            })
            const next = new URLSearchParams(params)
            next.set('source-task', task_id)
            next.set('source-total', String(chapter_count))
            if (scopeValue === 'all') next.delete('source-volume')
            else next.set('source-volume', scopeValue)
            setParams(next, { replace: true })
        },
    })
    const total = bulkRun?.chapter_count ?? (Number(params.get('source-total')) || 0)
    const progress = t('understand.progress', { completed: bulkRun?.completed_count ?? 0, total })

    return (
        <div className="space-y-2">
            {incompleteVolumes.length > 0 && (
                <>
                    <Field label={t('understand.scope')} labelId="novel-understand-scope">
                        <Select
                            aria-labelledby="novel-understand-scope"
                            value={scopeValue}
                            disabled={bulkActive || bulk.isPending}
                            style={{ width: '100%' }}
                            onChange={(value) => setScope(String(value))}
                            optionList={[
                                { value: 'all', label: t('understand.scopeAll') },
                                ...incompleteVolumes.map((volume) => ({ value: volume.id, label: t('volume.titled', { number: volume.number, title: volume.title }) })),
                            ]}
                        />
                    </Field>
                    <Button size="small" theme="light" loading={bulk.isPending} disabled={bulkActive} onClick={() => bulk.mutate()}>
                        {scopeValue === 'all' ? t('understand.scopeAllButton') : t('understand.scopeVolumeButton')}
                    </Button>
                </>
            )}
            {bulkRun && (
                <div role="status" className="space-y-1 text-[12px] leading-4">
                    <div className={`flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold ${bulkRun.status === 'failed' ? 'text-[var(--status-danger)]' : 'text-[var(--text-primary)]'}`}>
                        <span>
                            {bulkRun.status === 'completed' && t('understand.status.completed')}
                            {bulkRun.status === 'failed' && t('understand.status.failed')}
                            {bulkRun.status === 'queued' && t('understand.status.queued')}
                            {bulkRun.status === 'retrying' && t('understand.status.retrying')}
                            {bulkRun.status === 'running' && t('understand.status.running')}
                        </span>
                        {bulkRun.status === 'failed' ? <span>{t('understand.failedProgress')} <span className="mf-num font-medium">{progress}</span></span>
                            : <span className="mf-num font-medium">{progress}</span>}
                    </div>
                    {bulkActive && activeChapter && (
                        <div className="flex flex-wrap gap-x-2 text-[var(--text-secondary)]">
                            <span className="mf-num">{t('volume.label', { number: activeVolume?.number })}</span>
                            <span>{activeChapter.title}</span>
                        </div>
                    )}
                    {bulkRun.error && <div className="text-[var(--status-danger)]">{bulkRun.error}</div>}
                </div>
            )}
        </div>
    )
}

function SourceView({ projectId, series, bulkRun, chapterId, onJump, wide, importControls }: {
    projectId: string
    series: NovelSeries
    bulkRun?: NovelBulkRun
    chapterId?: string
    onJump: (id: string, paragraph?: number) => void
    wide: boolean
    importControls: ReactNode
}) {
    const { t } = useTranslation('novel')
    const [params] = useSearchParams()
    const queryClient = useQueryClient()
    const chapterFindings = series.findings.flatMap((item) => {
        const evidence = item.evidence.filter((source) => source.chapter_id === chapterId)
        return evidence.length ? [{ ...item, evidence }] : []
    })
    const selectedParagraph = Number(params.get('paragraph'))
    const endParagraph = Number(params.get('end')) || selectedParagraph
    const chapter = useQuery({
        queryKey: ['novel-chapter', chapterId],
        queryFn: () => novelService.chapter(chapterId!),
        enabled: Boolean(chapterId),
        refetchInterval: (query) => query.state.data?.analysis_status === 'running'
            || query.state.data?.illustrations?.some((item) => item.status === 'running') ? 3000 : false,
    })
    const understand = useMutation({
        mutationFn: novelService.understand,
        onSuccess: () => Toast.success(t('understand.chapterDone')),
        onSettled: (_, __, id) => {
            queryClient.invalidateQueries({ queryKey: ['novel-chapter', id] })
            queryClient.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId, id] })
            queryClient.invalidateQueries({ queryKey: ['novel-character-assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
        },
    })

    useEffect(() => {
        if (chapter.data?.id === chapterId && selectedParagraph) {
            document.getElementById(`novel-paragraph-${selectedParagraph}`)?.scrollIntoView({ block: 'nearest' })
        }
    }, [chapter.data?.id, chapterId, selectedParagraph])

    const chapterCount = series.volumes.reduce((count, volume) => count + volume.chapters.length, 0)
    const scenes = chapter.data?.analysis?.scenes ?? []
    const showBulk = Boolean(bulkRun) || series.volumes.some((volume) => volume.chapters.some(needsUnderstanding))

    const reading = (
        <div className="mx-auto w-full max-w-[68ch] space-y-6 text-[16px]">
            {!chapterId && (
                <div className="mf-empty">
                    <p className="mf-empty-title m-0 text-[14px]">{t('source.emptyTitle')}</p>
                    <p className="m-0 text-[13px]">{t('source.emptyHint')}</p>
                    {importControls}
                </div>
            )}
            {chapter.isLoading && <ReadingSkeleton />}
            {chapter.isError && <Banner type="danger" description={t('chapter.loadError')} closeIcon={null} />}
            {chapter.data && (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3">
                        <h2 className="mf-title m-0 text-[20px]">{chapter.data.title}</h2>
                        {chapter.data.analysis_status !== 'completed' && chapter.data.analysis_status !== 'not_applicable' && (
                            <Button
                                size="small"
                                theme="light"
                                loading={understand.isPending || chapter.data.analysis_status === 'running'}
                                disabled={isBulkActive(bulkRun?.status)}
                                onClick={() => understand.mutate(chapter.data.id)}
                            >
                                {chapter.data.analysis_status === 'failed' ? t('understand.retry') : t('understand.chapter')}
                            </Button>
                        )}
                    </div>
                    {chapter.data.analysis_error && <Banner type="danger" description={chapter.data.analysis_error} closeIcon={null} />}
                    {chapter.data.analysis && (
                        <div className="space-y-2">
                            <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{chapter.data.analysis.summary}</p>
                            {scenes.length > 0 && (
                                <details className="group">
                                    <summary className={`${summaryClass} -mx-2 h-9 rounded-md px-2 text-[13px] font-semibold transition-colors hover:bg-[var(--bg-hover)]`}>
                                        <Chevron />
                                        <span>{t('source.scenes')}</span>
                                        <span className="mf-label mf-num">{scenes.length}</span>
                                    </summary>
                                    <ul className="m-0 list-none p-0 pt-1">
                                        {scenes.map((scene, index) => (
                                            <li key={index} className="border-t border-[var(--border-subtle)] py-2 first:border-t-0">
                                                <div className="flex flex-wrap items-center justify-between gap-2">
                                                    <span className="text-[13px] font-medium">{scene.title}</span>
                                                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                                                        {scene.paragraph_numbers?.map((number) => (
                                                            <button
                                                                key={number}
                                                                type="button"
                                                                className="mf-link inline-flex h-8 cursor-pointer items-center border-0 bg-transparent p-0 text-[13px]"
                                                                onClick={() => onJump(chapter.data.id, number)}
                                                            >
                                                                {t('paragraph.numbered', { number })}
                                                            </button>
                                                        ))}
                                                    </span>
                                                </div>
                                                <p className="m-0 mt-1 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{scene.summary}</p>
                                            </li>
                                        ))}
                                    </ul>
                                </details>
                            )}
                        </div>
                    )}
                    <div aria-label={t('chapter.textAria')} className="space-y-0.5">
                        {chapter.data.paragraphs.map((paragraph) => {
                            const inRange = paragraph.number >= selectedParagraph && paragraph.number <= endParagraph
                            return (
                                <div
                                    key={paragraph.id}
                                    id={`novel-paragraph-${paragraph.number}`}
                                    className={`grid grid-cols-[40px_minmax(0,1fr)] gap-x-3 rounded-md py-0.5 ${inRange ? 'bg-[var(--accent-subtle)]' : ''}`}
                                >
                                    <span className={`mf-num pt-1.5 text-right text-[12px] leading-4 ${inRange ? 'text-[var(--accent)]' : 'text-[var(--text-muted)]'}`}>
                                        {paragraph.number}
                                    </span>
                                    <p className="m-0 whitespace-pre-wrap text-[16px] leading-[1.75]">{paragraph.text}</p>
                                </div>
                            )
                        })}
                    </div>
                    <Illustrations
                        key={`illustrations-${chapter.data.id}`}
                        projectId={projectId}
                        chapterId={chapter.data.id}
                        count={chapter.data.paragraphs.length}
                        items={chapter.data.illustrations || []}
                        onJump={(paragraph) => onJump(chapter.data.id, paragraph)}
                    />
                    {chapter.data.analysis_status === 'completed' && <AssetReadiness key={`readiness-${chapter.data.id}`} projectId={projectId}
                        scope={{ chapterId: chapter.data.id, title: chapter.data.title }} />}
                    <section className="border-t border-[var(--border)] pt-1">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            {chapterFindings.length > 0 ? (
                                <details key={`evidence-${chapterId}`} className="group min-w-0 flex-1">
                                    <summary className={`${summaryClass} h-9 text-[13px] font-semibold`}>
                                        <Chevron />
                                        <span>{t('source.evidence')}</span>
                                        <span className="mf-label mf-num">{t('source.evidenceCount', { count: chapterFindings.length })}</span>
                                    </summary>
                                    <div className="pt-3"><SourceFindings projectId={projectId} series={series} findings={chapterFindings} onJump={onJump} /></div>
                                </details>
                            ) : (
                                <h2 className="m-0 flex h-9 items-center text-[13px] font-semibold">{t('source.evidence')}</h2>
                            )}
                            <div className="flex flex-wrap gap-x-4 gap-y-1 text-[13px]">
                                <Link to={`/projects/${projectId}?view=pits&mode=source`} className="mf-link">{t('source.allForeshadowing')}</Link>
                                <Link to={`/projects/${projectId}?view=story&mode=source`} className="mf-link">{t('source.allFacts')}</Link>
                            </div>
                        </div>
                        {chapterFindings.length === 0 && <p className="m-0 text-[13px] text-[var(--text-muted)]">{t('source.noEvidence')}</p>}
                    </section>
                </>
            )}
        </div>
    )

    if (wide) {
        return (
            <div className="flex min-h-0 flex-1">
                <aside
                    className="w-[280px] shrink-0 overflow-y-auto border-r"
                    style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border)' }}
                >
                    <div className="sticky top-0 z-[1] flex h-11 shrink-0 items-center justify-between px-4" style={{ backgroundColor: 'var(--bg-panel)' }}>
                        <h2 className="m-0 text-[13px] font-semibold">{t('chapter.listAria')}</h2>
                        <span className="mf-label mf-num">{t('chapter.count', { count: chapterCount })}</span>
                    </div>
                    {showBulk ? (
                        <div className="px-3 pt-1 pb-3">
                            <div className="mf-well p-3"><UnderstandSource projectId={projectId} series={series} bulkRun={bulkRun} /></div>
                        </div>
                    ) : <div className="h-3" />}
                    <div className="px-2 pb-3"><ChapterList series={series} chapterId={chapterId} onJump={onJump} /></div>
                </aside>
                <section aria-label={t('chapter.readingAria')} className="min-w-0 flex-1 overflow-y-auto">
                    <div className="px-6 py-6">{reading}</div>
                </section>
            </div>
        )
    }
    return (
        <div className="space-y-4">
            {chapterCount > 0 && (
                <Select aria-label={t('chapter.select')} value={chapterId} style={{ width: '100%' }} onChange={(value) => onJump(String(value))}>
                    {series.volumes.map((volume) => (
                        <Select.OptGroup key={volume.id} label={t('volume.titled', { number: volume.number, title: volume.title })}>
                            {volume.chapters.map((item) => (
                                <Select.Option key={item.id} value={item.id} label={item.title}>{item.title}</Select.Option>
                            ))}
                        </Select.OptGroup>
                    ))}
                </Select>
            )}
            {showBulk && (
                <details className="group">
                    <summary className={`${summaryClass} h-9 text-[13px] font-semibold`}>
                        <Chevron />
                        <span>{t('understand.batch')}</span>
                    </summary>
                    <div className="mt-3 mf-well p-3"><UnderstandSource projectId={projectId} series={series} bulkRun={bulkRun} /></div>
                </details>
            )}
            {reading}
        </div>
    )
}

function VisualForm({ projectId, profile }: { projectId: string; profile: NovelVisualProfile }) {
    const { t } = useTranslation(['novel', 'common'])
    const [draft, setDraft] = useState(() => ({
        ...profile,
        style_preset: profile.style_preset || (profile.style ? 'custom' : 'anime_cel'),
        style_reference_ids: profile.style_reference_ids ?? [],
        output_language: profile.output_language || defaultNovelLanguage,
    }))
    const outputLanguage = normalizeNovelLanguage(draft.output_language)
    const [tags, setTags] = useState(profile.tags.join('，'))
    const client = useQueryClient()
    const save = useMutation({
        mutationFn: (next: NovelVisualProfile) => novelService.saveVisual(projectId, next),
        onSuccess: (saved) => {
            client.setQueryData(['novel-visual', projectId], saved)
            void client.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId, 'plan'] })
            Toast.success(t('visual.saved'))
        },
    })

    return (
        <section className="mf-novel-visual space-y-6">
            <div>
                <h2 className="m-0 text-[16px] font-semibold">{t('visual.title')}</h2>
                <p className="m-0 mt-1 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{t('visual.description')}</p>
            </div>
            <div className="mf-well space-y-4 p-4">
                <div className="grid gap-4 md:grid-cols-2">
                    <Field label={t('visual.world')}><Input maxLength={500} value={draft.world} onChange={(world) => setDraft({ ...draft, world })} /></Field>
                    <Field label={t('visual.era')}><Input maxLength={500} value={draft.era} onChange={(era) => setDraft({ ...draft, era })} /></Field>
                    <Field label={t('visual.region')}><Input maxLength={500} value={draft.region} onChange={(region) => setDraft({ ...draft, region })} /></Field>
                    <Field label={t('visual.redrawBudget')} labelId="novel-redraw-budget">
                        <Select aria-labelledby="novel-redraw-budget" value={draft.max_auto_redraws ?? 1}
                            optionList={[0, 1, 2].map(value => ({ value, label: t('visual.redrawCount', { count: value }) }))}
                            onChange={value => setDraft(current => ({ ...current, max_auto_redraws: Number(value) }))} />
                    </Field>
                    <Field label={t('visual.colorMode')} labelId="novel-color-mode">
                        <Select
                            aria-labelledby="novel-color-mode"
                            value={draft.color_mode}
                            style={{ width: '100%' }}
                            onChange={(color) => setDraft((current) => ({ ...current, color_mode: color as NovelVisualProfile['color_mode'] }))}
                            optionList={Object.entries(colorLabelKeys).map(([value, key]) => ({ value, label: t(key) }))}
                        />
                    </Field>
                    <NovelOutputLanguage value={draft.output_language} onChange={(output_language) => setDraft((current) => ({ ...current, output_language }))} />
                    <Field label={t('visual.imageBackend')} labelId="novel-image-backend">
                        <Select
                            aria-labelledby="novel-image-backend"
                            value={draft.image_backend || 'default'}
                            style={{ width: '100%' }}
                            onChange={(backend) => setDraft({ ...draft, image_backend: backend === 'codex_imagegen' || backend === 'antigravity' ? backend : '' })}
                            optionList={[
                                { value: 'default', label: t('visual.backendDefault') },
                                { value: 'codex_imagegen', label: t('visual.backendCodex') },
                                { value: 'antigravity', label: t('visual.backendAgy') },
                            ]}
                        />
                    </Field>
                </div>
                <Field label={t('visual.stylePreset')} labelId="novel-style-preset">
                    <Select
                        aria-labelledby="novel-style-preset"
                        value={draft.style_preset}
                        style={{ width: '100%' }}
                        onChange={(preset) => setDraft((current) => ({ ...current, style_preset: preset as NovelVisualProfile['style_preset'] }))}
                        optionList={Object.entries(presetLabelKeys).map(([value, key]) => ({ value, label: t(key) }))}
                    />
                </Field>
                <Field label={t('visual.style')}><TextArea maxCount={2000} value={draft.style} rows={3} onChange={(style) => setDraft({ ...draft, style })} /></Field>
                <Field label={t('visual.castNotes')}><TextArea maxCount={2000} value={draft.cast_notes} rows={3} onChange={(cast_notes) => setDraft({ ...draft, cast_notes })} /></Field>
                <Field label={t('visual.tags')}><Input value={tags} onChange={setTags} /></Field>
            </div>
            <StyleReferences
                projectId={projectId}
                selected={draft.style_reference_ids}
                onChange={(style_reference_ids) => setDraft((current) => ({ ...current, style_reference_ids }))}
                onApply={(suggestion) => {
                    setDraft((current) => ({ ...current, style_preset: suggestion.style_preset, style: suggestion.style, style_reference_ids: suggestion.reference_ids }))
                    setTags(suggestion.tags.join('，'))
                }}
                onApplyColor={(color_mode) => setDraft((current) => ({ ...current, color_mode }))}
            />
            <div className="border-t border-[var(--border)] pt-4">
                <Button theme="solid" loading={save.isPending} disabled={!outputLanguage} onClick={() => save.mutate({
                    ...draft,
                    output_language: outputLanguage,
                    tags: tags.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean),
                })}>{t('visual.save')}</Button>
            </div>
        </section>
    )
}

function VisualView({ projectId }: { projectId: string }) {
    const { t } = useTranslation('novel')
    const visual = useQuery({
        queryKey: ['novel-visual', projectId],
        queryFn: () => novelService.visual(projectId),
    })
    if (visual.isLoading) {
        return (
            <div className="mf-novel-visual space-y-6" aria-busy="true">
                <div className="mf-skeleton h-5 w-40" />
                <div className="mf-well space-y-4 p-4">
                    <div className="grid gap-4 md:grid-cols-2">
                        {[0, 1, 2, 3, 4, 5].map((index) => (
                            <div key={index} className="space-y-2">
                                <div className="mf-skeleton h-3.5 w-1/4" />
                                <div className="mf-skeleton h-8" />
                            </div>
                        ))}
                    </div>
                    <div className="mf-skeleton h-16" />
                </div>
            </div>
        )
    }
    if (!visual.data) return <Banner type="danger" description={t('visual.loadError')} closeIcon={null} />
    return <VisualForm projectId={projectId} profile={visual.data} />
}

function Workspace({ projectId }: { projectId: string }) {
    const { t } = useTranslation('novel')
    const [params, setParams] = useSearchParams()
    const client = useQueryClient()
    const wide = useWideLayout()
    const [showUpload, setShowUpload] = useState(false)
    const project = useQuery({ queryKey: ['project', projectId], queryFn: () => projectService.get(projectId) })
    const exists = project.data?.has_novel
    const bulkTaskId = params.get('source-task')
    const bulkKey = ['novel-bulk', projectId, bulkTaskId]
    const bulk = useQuery({
        queryKey: bulkKey,
        queryFn: async () => {
            const current = await novelService.understandingRun(projectId, bulkTaskId!)
            const previous = client.getQueryData<NovelBulkRun>(bulkKey)
            return {
                ...current,
                chapter_count: current.chapter_count ?? previous?.chapter_count,
                completed_count: current.completed_count ?? previous?.completed_count,
            }
        },
        enabled: Boolean(exists && bulkTaskId),
        refetchInterval: (query) => !query.state.data || isBulkActive(query.state.data.status) ? 3000 : false,
    })
    const bulkStatus = bulk.data?.status
    useEffect(() => {
        if (bulkStatus === 'completed' || bulkStatus === 'failed') {
            client.invalidateQueries({ queryKey: ['novel', projectId] })
            client.invalidateQueries({ queryKey: ['novel-chapter'] })
            client.invalidateQueries({ queryKey: ['novel-character-assets', projectId] })
            client.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId] })
        }
    }, [bulkStatus, client, projectId])
    const series = useQuery({
        queryKey: ['novel', projectId],
        queryFn: () => novelService.get(projectId),
        enabled: Boolean(exists),
        refetchInterval: (query) => isBulkActive(bulkStatus) || query.state.data?.volumes.some(
            (volume) => volume.chapters.some((item) => item.analysis_status === 'running'),
        ) ? 3000 : false,
    })
    const create = useMutation({
        mutationFn: () => novelService.create(projectId),
        onSuccess: () => {
            client.invalidateQueries({ queryKey: ['project', projectId] })
            client.invalidateQueries({ queryKey: ['projects'] })
            client.invalidateQueries({ queryKey: ['projects-nav'] })
        },
    })
    const navigate = useNavigate()
    const requestedTab = params.get('tab')
    const tab: TabKey = requestedTab === 'visual' || requestedTab === 'plan' ? requestedTab : 'source'
    const chapters = series.data?.volumes.flatMap((volume) => volume.chapters) ?? []
    const requestedChapter = params.get('chapter')
    const chapterId = chapters.find((item) => item.id === requestedChapter)?.id || chapters[0]?.id
    const jump = (id: string, paragraph?: number) => {
        const next = new URLSearchParams(params)
        next.set('chapter', id)
        next.delete('end')
        if (paragraph) next.set('paragraph', String(paragraph))
        else next.delete('paragraph')
        setParams(next, { replace: true })
    }
    const switchTab = (key: TabKey) => {
        const next = new URLSearchParams(params)
        next.set('tab', key)
        next.delete('import')
        setParams(next, { replace: true })
    }
    // Two panes that fill the viewport once there is something to read; below 1024px the page simply scrolls.
    const readingLayout = tab === 'source' && wide && (project.isLoading || series.isLoading || chapters.length > 0)
    const importControls = series.data && (
        <>
            <Button size="small" theme="light" onClick={() => setShowUpload(true)}>{t('source.importVolume')}</Button>
            <ImportChapter projectId={projectId} volumes={series.data.volumes}
                initialVolume={series.data.volumes.find((v) => v.chapters.some((c) => c.id === chapterId)) ?? series.data.volumes.at(-1)}
                onSaved={async (id) => {
                    await client.invalidateQueries({ queryKey: ['novel', projectId] })
                    client.invalidateQueries({ queryKey: ['project', projectId] })
                    client.invalidateQueries({ queryKey: ['projects'] })
                    client.invalidateQueries({ queryKey: ['projects-nav'] })
                    jump(id)
                }} />
        </>
    )

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            <header
                className="mf-work-strip mf-novel-heading z-[var(--z-sticky)] flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 border-b px-4 lg:px-6"
                style={{ borderColor: 'var(--border)' }}
            >
                <h1 className="m-0 shrink-0 text-[13px] font-semibold">{t('title')}</h1>
                {project.data && <p className="mf-title m-0 min-w-0 max-w-[40ch] truncate text-[16px]">{project.data.title}</p>}
                {series.data && (
                    <nav aria-label={t('nav.aria')} className="-mb-px order-last flex basis-full items-center gap-1 lg:order-none lg:basis-auto lg:shrink-0">
                        {TAB_ITEMS.map((item) => {
                            const active = item.key === tab
                            return (
                                <button
                                    key={item.key}
                                    type="button"
                                    aria-current={active ? 'page' : undefined}
                                    onClick={() => switchTab(item.key)}
                                    className={`min-h-11 cursor-pointer whitespace-nowrap border-0 border-b-2 bg-transparent px-2.5 py-2.5 text-[13px] transition-colors ${
                                        active
                                            ? 'font-semibold border-b-[var(--accent)] text-[var(--text-primary)]'
                                            : 'font-medium border-b-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                    }`}
                                >
                                    {t(item.labelKey)}
                                </button>
                            )
                        })}
                    </nav>
                )}
                <WorkspaceActions>
                    {tab === 'source' && series.data && <ProduceNextEpisode projectId={projectId} series={series.data} />}
                    <Link to={`/projects/${projectId}?view=episodes&source=novel`} className="mf-link text-[13px]">{t('nav.viewEpisodes')}</Link>
                    {tab === 'source' && chapters.length > 0 && importControls}
                    {project.data && <DeleteProjectButton project={project.data} onDeleted={() => navigate('/projects', { replace: true })} />}
                </WorkspaceActions>
            </header>
            {readingLayout ? (
                series.data ? (
                    <SourceView projectId={projectId} series={series.data} bulkRun={bulk.data} chapterId={chapterId} onJump={jump} wide
                        importControls={importControls} />
                ) : <ReadingLayoutSkeleton />
            ) : (
                <div key={tab} className="mf-work-inset flex-1 min-h-0 space-y-4 overflow-y-auto lg:space-y-6">
                    {(project.isLoading || series.isLoading) && <BlockSkeleton />}
                    {(project.isError || series.isError) && <Banner type="danger" description={t('source.loadError')} closeIcon={null} />}
                    {project.isSuccess && !exists && (
                        <div className="mf-empty">
                            <p className="mf-empty-title m-0 text-[16px]">{t('source.createTitle')}</p>
                            <p className="m-0 text-[14px]">{t('source.createHint')}</p>
                            <Button theme="solid" loading={create.isPending} onClick={() => create.mutate()}>{t('source.createButton')}</Button>
                        </div>
                    )}
                    {series.data && (tab === 'source' ? (
                        <SourceView projectId={projectId} series={series.data} bulkRun={bulk.data} chapterId={chapterId} onJump={jump} wide={false}
                            importControls={importControls} />
                    ) : tab === 'visual' ? (
                        <VisualView projectId={projectId} />
                    ) : (
                        <NovelPlanning projectId={projectId} series={series.data} openEditor={(episodeId) => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)} />
                    ))}
                </div>
            )}
            <UploadNovelVolume projectId={projectId} visible={showUpload || params.get('import') === 'volume'} onClose={() => {
                setShowUpload(false)
                if (params.get('import') === 'volume') {
                    const next = new URLSearchParams(params)
                    next.delete('import')
                    setParams(next, { replace: true })
                }
            }} />
        </div>
    )
}

export default function NovelStudio() {
    const { projectId } = useParams<{ projectId: string }>()
    return projectId ? <Workspace key={projectId} projectId={projectId} /> : null
}
