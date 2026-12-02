import { useMemo, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Button, Select } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { memoryService } from '@/services/project'
import { novelService } from '@/services/novel'
import { IconRefresh } from '@/components/StudioIcons'
import CharacterGraph from './CharacterGraph'
import type { NovelCharacterSource } from './CharacterGraph'
import PitSwimlaneTimeline from './PitSwimlaneTimeline'
import BranchTreeGraph from './BranchTreeGraph'
import StoryDetectivePanel from './StoryDetectivePanel'

export type AtlasMode = 'characters' | 'pits' | 'qa' | 'branches'

interface Props {
    projectId: string
    defaultBranchId?: string
    mode: AtlasMode
    novelCharacters?: boolean
}

const MODE_TITLE_KEYS = {
    characters: 'mode.characters',
    pits: 'mode.pits',
    qa: 'mode.qa',
    branches: 'mode.branches',
} as const

function Stat({ children }: { children: ReactNode }) {
    return (
        <span className="whitespace-nowrap text-[13px]" style={{ color: 'var(--text-secondary)' }}>
            {children}
        </span>
    )
}

function Hairline() {
    return <span aria-hidden="true" className="h-3 w-px shrink-0" style={{ backgroundColor: 'var(--border)' }} />
}

export default function StoryAtlas({ projectId, defaultBranchId, mode, novelCharacters = false }: Props) {
    const { t } = useTranslation(['storyAtlas', 'common'])
    const [branchId, setBranchId] = useState<string | undefined>(defaultBranchId)
    const [toolbarSlot, setToolbarSlot] = useState<HTMLElement | null>(null)

    const { data, isLoading, refetch, isFetching, isError } = useQuery({
        queryKey: ['story-graph', projectId, branchId],
        queryFn: () => memoryService.getGraph(projectId, branchId),
        enabled: !!projectId,
    })
    const source = useQuery({
        queryKey: ['novel', projectId],
        queryFn: () => novelService.get(projectId),
        enabled: novelCharacters,
    })
    const series = source.data
    const characterSources = useMemo(() => {
        const chapters = new Map(series?.volumes.flatMap((volume) => volume.chapters.map(
            (chapter) => [chapter.id, { volumeTitle: volume.title, chapterTitle: chapter.title }] as const,
        )))
        const sources = new Map<string, NovelCharacterSource[]>()
        for (const finding of series?.findings || []) {
            if (finding.kind !== 'character' || !finding.asset_id) continue
            const byChapter = new Map(sources.get(finding.asset_id)?.map((item) => [item.chapterId, item]))
            for (const evidence of finding.evidence) {
                const chapter = chapters.get(evidence.chapter_id)
                if (!chapter || byChapter.has(evidence.chapter_id)) continue
                const params = new URLSearchParams({ tab: 'source', chapter: evidence.chapter_id, paragraph: String(evidence.paragraph_number) })
                byChapter.set(evidence.chapter_id, {
                    chapterId: evidence.chapter_id,
                    volumeTitle: chapter.volumeTitle,
                    chapterTitle: chapter.chapterTitle,
                    paragraphNumber: evidence.paragraph_number,
                    href: `/projects/${projectId}/novel?${params}`,
                })
            }
            sources.set(finding.asset_id, [...byChapter.values()])
        }
        return sources
    }, [projectId, series])

    const title = t(MODE_TITLE_KEYS[mode])

    if (isLoading) {
        return (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="mf-toolbar">
                    <span className="mf-skeleton h-4 w-28" />
                </div>
                <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
                    <div className="flex-1 min-w-0 min-h-[50vh] lg:min-h-0 mf-canvas-grid m-6 lg:m-8 rounded-lg p-6" aria-busy="true">
                        <div className="mf-skeleton h-4 w-48" />
                    </div>
                    <div className="w-full lg:w-[340px] shrink-0 border-l p-4 space-y-3 bg-[var(--bg-panel)] border-[var(--border)]">
                        <div className="flex gap-3">
                            <div className="mf-skeleton w-24 h-24 rounded-lg" />
                            <div className="flex-1 space-y-2 pt-1">
                                <div className="mf-skeleton h-5 w-24" />
                                <div className="mf-skeleton h-3 w-32" />
                            </div>
                        </div>
                        <div className="mf-skeleton h-8 w-full" />
                        <div className="mf-skeleton h-3 w-full" />
                        <div className="mf-skeleton h-3 w-5/6" />
                        <div className="mf-skeleton h-3 w-4/6" />
                    </div>
                </div>
            </div>
        )
    }

    if (!data) {
        return (
            <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
                <div className="mf-toolbar">
                    <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{title}</span>
                </div>
                <div className="flex-1 flex flex-col items-center justify-center gap-4 p-6">
                    {isError && (
                        <div role="alert" className="w-full max-w-[640px] rounded-lg px-4 py-3 flex items-center justify-between gap-4 bg-[var(--status-danger-soft)]">
                            <span className="text-[14px]" style={{ color: 'var(--status-danger)' }}>{t('error.loadFailed')}</span>
                        </div>
                    )}
                    <div className="mf-empty">
                        <div className="mf-empty-title text-[14px]">{t('error.cannotLoad')}</div>
                        <Button theme="light" icon={<IconRefresh size={14} />} onClick={() => void refetch()}>{t('common:action.refresh')}</Button>
                    </div>
                </div>
            </div>
        )
    }

    const openPits = data.timeline.pit_swimlanes.filter((p) => p.status !== 'resolved').length
    const resolvedPits = data.timeline.pit_swimlanes.filter((p) => p.status === 'resolved').length
    const novelChapterCount = series?.volumes.reduce((total, volume) => total + volume.chapters.filter(
        (chapter) => chapter.analysis_status !== 'not_applicable',
    ).length, 0)
    const novelClueCount = series?.findings.filter((item) => item.kind === 'foreshadow' && item.evidence.length).length

    return (
        <div className="flex-1 min-h-0 flex flex-col lg:overflow-hidden overflow-y-auto">
                <div className="mf-toolbar gap-3">
                    <span className="text-[13px] font-semibold shrink-0" style={{ color: 'var(--text-primary)' }}>
                        {title}
                    </span>
                    <span className="hidden md:inline text-[13px] truncate min-w-0" style={{ color: 'var(--text-muted)' }}>
                        {data.project_title}
                    </span>

                    <div className="hidden min-[1680px]:flex items-center gap-3 min-w-0">
                        <Hairline />
                        <Stat>{t('stat.characters', { count: data.character_graph.nodes.length })}</Stat>
                        {novelCharacters ? (
                            <>
                                {series && <>
                                    <Hairline />
                                    <Link to={`/projects/${projectId}/novel?tab=source`} className="mf-link text-[13px]">{t('stat.sourceChapters', { count: novelChapterCount })}</Link>
                                    <Hairline />
                                    <Link to={`/projects/${projectId}?view=pits`} className="mf-link text-[13px]">{t('stat.sourceClues', { count: novelClueCount })}</Link>
                                </>}
                            </>
                        ) : (
                            <>
                                <Stat>{t('stat.relations', { count: data.character_graph.edges.length })}</Stat>
                                <Hairline />
                                <Stat>{t('stat.episodes', { count: data.timeline.episodes.length })}</Stat>
                                <Hairline />
                                <Stat>{t('stat.pits', { open: openPits, resolved: resolvedPits })}</Stat>
                            </>
                        )}
                    </div>

                    <div className="ml-auto flex items-center gap-2 min-w-0">
                        <div ref={setToolbarSlot} className="flex items-center gap-2 empty:hidden min-w-0 overflow-x-auto" />
                        <Select
                            size="small"
                            value={branchId || data.branch_id}
                            onChange={(v) => setBranchId(v ? String(v) : undefined)}
                            style={{ width: 150 }}
                        >
                            {data.branch_tree.map((b) => (
                                <Select.Option key={b.id} value={b.id}>
                                    {b.name}
                                    {b.is_default ? t('branch.mainSuffix') : ''}
                                </Select.Option>
                            ))}
                        </Select>
                        <Button
                            size="small"
                            theme="light"
                            icon={<IconRefresh size={14} />}
                            onClick={() => {
                                void refetch()
                                if (novelCharacters) void source.refetch()
                            }}
                            disabled={isFetching || (novelCharacters && source.isFetching)}
                        >
                            {isFetching ? t('action.refreshing') : t('common:action.refresh')}
                        </Button>
                    </div>
                </div>

                {novelCharacters && source.isError && (
                    <div role="alert" className="shrink-0 px-4 py-2 flex items-center justify-between gap-4 bg-[var(--status-danger-soft)]">
                        <span className="text-[13px]" style={{ color: 'var(--status-danger)' }}>{t('alert.sourceLoadFailed')}</span>
                        <Button size="small" theme="light" onClick={() => void source.refetch()}>{t('common:action.retry')}</Button>
                    </div>
                )}

            {mode === 'characters' && (
                <CharacterGraph
                    nodes={data.character_graph.nodes}
                    edges={data.character_graph.edges}
                    novelCharacters={novelCharacters}
                    sources={series && novelCharacters ? characterSources : undefined}
                    onStatusUpdated={() => refetch()}
                    toolbarSlot={toolbarSlot}
                />
            )}

            {mode === 'pits' && (
                <PitSwimlaneTimeline
                    projectId={projectId}
                    episodes={data.timeline.episodes}
                    arcs={data.timeline.arcs}
                    pits={data.timeline.pit_swimlanes}
                    storyBible={data.story_bible}
                    toolbarSlot={toolbarSlot}
                />
            )}

            {mode === 'qa' && (
                <StoryDetectivePanel
                    projectId={projectId}
                    branchId={data.branch_id}
                    characters={data.character_graph.nodes}
                />
            )}

            {mode === 'branches' && (
                <div className="flex-1 min-h-0 overflow-y-auto p-6">
                    <div className="max-w-[1280px] mx-auto">
                        <BranchTreeGraph
                            projectId={projectId}
                            branches={data.branch_tree}
                            activeBranchId={data.branch_id}
                            onSelectBranch={(bid) => setBranchId(bid)}
                        />
                    </div>
                </div>
            )}
        </div>
    )
}
