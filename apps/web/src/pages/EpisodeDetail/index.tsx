import EpisodeSourceTag from '@/components/EpisodeSourceTag'
import FinishedPageThumbnails from './FinishedPageThumbnails'
import { continuePageArt, describePageArt, getSourcePageArt } from '@/utils/renderArt'
import { useState, useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import i18n from '@/i18n'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Spin,
    Tag,
    Tabs,
    TabPane,
    Button,
    Collapse,
    Toast,
    Modal,
    Select,
    TextArea,
    RadioGroup,
    Image,
    Dropdown,
} from '@douyinfe/semi-ui'
import type { TagColor } from '@douyinfe/semi-ui/lib/es/tag'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { assetService, episodeService, generationService, isSampleRender, storageFileUrl } from '@/services/project'
import type { EpisodeMemory, EpisodePage, GenerationRun, Storyboard } from '@/services/project'
import PageCropModal from '@/components/PageCropModal'
import EpisodeFlowVideo from '@/components/EpisodeFlowVideo'
import { canStartNovelContinuation, formatEpisodeLabel } from '@/utils/episode'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import NovelContinuationDialog from '@/components/NovelContinuationDialog'
import { novelService } from '@/services/novel'
import type { NovelSourceRange } from '@/services/novel'
import {
    IconBolt,
    IconForward,
    IconArrowLeft,
    IconArrowRight,
    IconRefresh,
    IconEdit,
    IconImage,
    IconDownload,
} from "@/components/StudioIcons"

const STATUS_META = {
    imported: { key: 'status.imported', color: 'grey' },
    understood: { key: 'status.understood', color: 'grey' },
    scripted: { key: 'status.scripted', color: 'grey' },
    rendered: { key: 'status.rendered', color: 'grey' },
    published: { key: 'status.published', color: 'grey' },
    draft: { key: 'status.draft', color: 'grey' },
    generating: { key: 'status.generating', color: 'amber' },
} as const

const RUN_STAGE_LABELS = {
    novel_adapt: 'stage.novel_adapt',
    google_flow: 'stage.google_flow',
    understand: 'stage.understand',
    script: 'stage.script',
    render: 'stage.render',
    layout: 'stage.layout',
    writeback: 'stage.writeback',
    continue: 'stage.continue',
} as const

const RUN_STATUS_LABELS = {
    queued: 'runStatus.queued',
    running: 'runStatus.running',
    succeeded: 'runStatus.succeeded',
    failed: 'runStatus.failed',
} as const

function runStageLabel(t: TFunction<'episode'>, run: GenerationRun) {
    const key = run.stage as keyof typeof RUN_STAGE_LABELS
    return isSampleRender(run)
        ? t('stage.sample', { number: run.params?.sample_page_number })
        : key in RUN_STAGE_LABELS
          ? t(RUN_STAGE_LABELS[key])
          : run.stage
}

function formatRunError(error?: string | null): string {
    if (!error) return ''
    if (error.includes('OPENAI_API_KEY') || error.includes('LLM 未配置')) {
        return i18n.t('episode:failure.llmMissing')
    }
    if (error.includes('OPENAI_BASE_URL')) {
        return i18n.t('episode:failure.llmBaseUrl')
    }
    return error
}

/* ---- Composition helpers (markup only) ---------------------------------- */

// Section head: body face, 13px/600
function SectionHead({ children }: { children: ReactNode }) {
    return <h3 className="m-0 text-[13px] font-semibold text-[var(--text-primary)]">{children}</h3>
}

// Empty state: one line on what belongs here
function EmptyNote({ children }: { children: ReactNode }) {
    return (
        <div className="mf-empty">
            <div className="mf-empty-title">{children}</div>
        </div>
    )
}

// Skeleton in the shape of prose
function SkeletonLines({ count = 4 }: { count?: number }) {
    return (
        <div className="space-y-3" aria-busy="true">
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="mf-skeleton h-4" style={{ width: `${100 - (i % 4) * 14}%` }} />
            ))}
        </div>
    )
}

// Skeleton in the shape of reader pages
function SkeletonPages({ count = 3, wide = false }: { count?: number; wide?: boolean }) {
    return (
        <div className={`flex w-full flex-col items-center gap-6 ${wide ? 'max-w-5xl' : 'max-w-3xl'}`} aria-busy="true">
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="mf-skeleton aspect-[2480/3508] w-full" />
            ))}
        </div>
    )
}

// Key-value list: dt 12px muted, dd 14px
const DL = 'm-0 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 [&>dt]:mb-0 [&>dt]:text-[12px] [&>dt]:text-[var(--text-muted)] [&>dd]:m-0 [&>dd]:text-[14px] [&>dd]:text-[var(--text-primary)]'

// Canvas that fills the tab and scrolls inside itself
/** Human labels for the storyboard layout keys */
const LAYOUT_LABELS = {
    splash: 'layout.splash',
    '2_cinematic': 'layout.2_cinematic',
    '2_vertical': 'layout.2_vertical',
    '3_panels': 'layout.3_panels',
    '3_reveal': 'layout.3_reveal',
    '3_reaction_strip': 'layout.3_reaction_strip',
    '3_vertical': 'layout.3_vertical',
    '2x2': 'layout.2x2',
    '4_manga_dynamic': 'layout.4_manga_dynamic',
    '5_panels': 'layout.5_panels',
    '6_panels': 'layout.6_panels',
    '7_panels': 'layout.7_panels',
} as const

function layoutLabel(t: TFunction<'episode'>, key: string) {
    return key in LAYOUT_LABELS ? t(LAYOUT_LABELS[key as keyof typeof LAYOUT_LABELS]) : key
}

function Canvas({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div className={`mf-canvas-grid flex-1 min-h-0 overflow-y-auto p-8 ${className}`}>{children}</div>
}

// Readable column for non-visual tabs
function Column({ children, className = '' }: { children: ReactNode; className?: string }) {
    return <div className={`mx-auto max-w-[960px] px-6 py-6 text-[14px] ${className}`}>{children}</div>
}

// Spread navigation for the reader bar
function SpreadNav({ index, total, onPrev, onNext }: { index: number; total: number; onPrev: () => void; onNext: () => void }) {
    const { t } = useTranslation('episode')
    return (
        <div className="flex items-center gap-3 text-[13px] text-[var(--text-secondary)]">
            <Button size="small" theme="light" icon={<IconArrowLeft />} disabled={index >= total - 1} onClick={onNext}>
                {t('spreadNav.next')}
            </Button>
            <span className="mf-num font-medium text-[var(--text-primary)]">
                {t('spreadNav.position', { index: index + 1, total: Math.max(1, total) })}
            </span>
            <span className="text-[12px] text-[var(--text-muted)]">{t('spreadNav.keysHint')}</span>
            <Button size="small" theme="light" disabled={index <= 0} onClick={onPrev}>
                {t('spreadNav.prev')}
                <IconArrowRight />
            </Button>
        </div>
    )
}

export default function EpisodeDetail() {
    const { t, i18n } = useTranslation(['episode', 'common'])
    const { projectId, episodeId } = useParams<{ projectId: string; episodeId: string }>()
    const navigate = useNavigate()
    const queryClient = useQueryClient()

    const [showContinue, setShowContinue] = useState(false)
    const [continueTone, setContinueTone] = useState('main')
    const [continueInstructions, setContinueInstructions] = useState('')
    const [readingLayout, setReadingLayout] = useState<'scroll' | 'spread' | 'grid'>('scroll')
    const [spreadIndex, setSpreadIndex] = useState(0)
    const [searchParams, setSearchParams] = useSearchParams()
    const activeTab = searchParams.get('view')
    const showNovelContinue = searchParams.get('continue') === 'novel'
    const setShowNovelContinue = (show: boolean) => setSearchParams(prev => {
        const next = new URLSearchParams(prev)
        if (show) next.set('continue', 'novel')
        else next.delete('continue')
        return next
    }, { replace: true })
    const setActiveTab = (tab: string) => setSearchParams(prev => {
        prev.set('view', tab)
        return prev
    }, { replace: true })
    const [cropPage, setCropPage] = useState<EpisodePage | null>(null)
    const [inspectRun, setInspectRun] = useState<GenerationRun | null>(null)
    const prevActiveCountRef = useRef(0)

    const { data: projectAssets } = useQuery({
        queryKey: ['project-assets-reader', projectId],
        queryFn: () => assetService.list(projectId!, undefined, { page: 1, page_size: 120 }),
        enabled: !!projectId,
    })

    const { data: episode, isLoading: episodeLoading } = useQuery({
        queryKey: ['episode', episodeId],
        queryFn: () => episodeService.get(episodeId!),
        enabled: !!episodeId,
    })

    const { data: linkedSources } = useQuery({
        queryKey: ['novel-continuation-sources', episodeId],
        queryFn: () => novelService.continuationSources(episodeId!),
        enabled: Boolean(episodeId && episode?.continuation_plan_id && episode.source_series_id),
        staleTime: 30_000,
    })
    const { data: pages, isLoading: pagesLoading } = useQuery({
        queryKey: ['episode-pages', episodeId],
        queryFn: () => episodeService.getPages(episodeId!),
        enabled: !!episodeId,
    })

    const { data: memories, isLoading: memoriesLoading } = useQuery({
        queryKey: ['episode-memories', episodeId],
        queryFn: () => episodeService.getMemories(episodeId!),
        enabled: !!episodeId,
    })

    const { data: generatedImages, isLoading: imagesLoading } = useQuery({
        queryKey: ['generated-images', episodeId],
        queryFn: () => generationService.getGeneratedImages(episodeId!),
        enabled: !!episodeId,
    })

    const { data: layoutResult, isLoading: layoutLoading } = useQuery({
        queryKey: ['layout-result', episodeId],
        queryFn: () => generationService.getLayoutResult(episodeId!),
        enabled: !!episodeId,
    })

    const { data: runsData, isLoading: runsLoading } = useQuery({
        queryKey: ['generation-runs', episodeId],
        queryFn: () => generationService.listEpisodeRuns(episodeId!),
        enabled: !!episodeId,
        refetchInterval: (query) => {
            const items = query.state.data?.items || []
            const hasActive = items.some((r: GenerationRun) => r.status === 'queued' || r.status === 'running')
            return hasActive ? 2500 : false
        },
    })

    // Auto-refresh episode, memories, images, and layout whenever active tasks finish
    useEffect(() => {
        const items = runsData?.items || []
        const activeCount = items.filter((r) => r.status === 'queued' || r.status === 'running').length
        if (prevActiveCountRef.current > 0 && activeCount === 0) {
            queryClient.invalidateQueries({ queryKey: ['episode', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['generated-images', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['layout-result', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
        }
        prevActiveCountRef.current = activeCount
    }, [runsData, episodeId, projectId, queryClient])

    const understandMutation = useMutation({
        mutationFn: () => generationService.triggerUnderstand(episodeId!),
        onSuccess: () => {
            Toast.success(t('toast.understandStarted'))
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const renderMutation = useMutation({
        mutationFn: () => generationService.triggerRender({ episode_id: episodeId! }),
        onSuccess: () => {
            Toast.success(t('toast.renderStarted'))
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const layoutMutation = useMutation({
        mutationFn: () => generationService.triggerLayout({ episode_id: episodeId! }),
        onSuccess: () => {
            Toast.success(t('toast.layoutStarted'))
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const continueMutation = useMutation({
        mutationFn: () =>
            generationService.triggerContinue({
                project_id: projectId!,
                branch_id: episode?.branch_id || '',
                base_episode_number: episode?.number || 1,
                tone: continueTone,
                custom_instructions: continueInstructions || undefined,
            }),
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            setShowContinue(false)
            Toast.success(t('toast.continueStarted'))
            navigate(`/projects/${projectId}/episodes/${data.episode_id}/generate`)
        },
        onError: () => {},
    })

    const hasComposedPages = (layoutResult?.pages || []).length > 0
    const defaultTab = hasComposedPages ? 'layout' : (pages && pages.length > 0 ? 'pages' : 'summary')
    const currentTab = activeTab ?? defaultTab
    const readerMode = currentTab === 'layout' && searchParams.get('reader') === 'thumbnails' ? 'thumbnails' : readingLayout
    const activeSpreadPageCount =
        currentTab === 'layout' ? (layoutResult?.pages?.length || 0) : (pages?.length || 0)
    const totalSpreads = Math.max(1, Math.ceil(activeSpreadPageCount / 2))

    useEffect(() => {
        if (readerMode !== 'spread') return
        if (currentTab !== 'layout' && currentTab !== 'pages') return
        if (showContinue || showNovelContinue || Boolean(cropPage) || Boolean(inspectRun)) return
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
            const target = e.target as HTMLElement | null
            if (target) {
                const isTextInput =
                    target.tagName === 'TEXTAREA' ||
                    target.tagName === 'SELECT' ||
                    target.isContentEditable ||
                    (target.tagName === 'INPUT' &&
                        !['radio', 'checkbox', 'button', 'submit'].includes((target as HTMLInputElement).type))
                if (isTextInput) return
            }
            // Capture-phase intercept so focused Semi-UI RadioGroup doesn't hijack Left/Right arrows
            e.preventDefault()
            e.stopPropagation()
            if (e.key === 'ArrowLeft') {
                // RTL Japanese manga: Left Arrow flips to NEXT spread
                setSpreadIndex((s) => Math.min(totalSpreads - 1, s + 1))
            } else if (e.key === 'ArrowRight') {
                // RTL Japanese manga: Right Arrow flips to PREVIOUS spread
                setSpreadIndex((s) => Math.max(0, s - 1))
            }
        }
        window.addEventListener('keydown', onKeyDown, true)
        return () => window.removeEventListener('keydown', onKeyDown, true)
    }, [readerMode, currentTab, totalSpreads, showContinue, showNovelContinue, cropPage, inspectRun])

    if (episodeLoading) {
        return (
            <div className="flex-1 min-h-0 flex flex-col">
                <div className="flex-shrink-0 h-11 px-4 flex items-center gap-3 border-b border-[var(--border)]" aria-busy="true">
                    <div className="mf-skeleton h-6 w-28" />
                    <div className="mf-skeleton h-5 w-24" />
                    <div className="mf-skeleton h-5 w-64" />
                    <div className="mf-skeleton h-5 w-16" />
                </div>
                <div className="flex-shrink-0 h-11 px-4 flex items-center border-b border-[var(--border)]">
                    <div className="mf-skeleton h-4 w-[480px] max-w-full" />
                </div>
                <div className="flex-1 min-h-0 mf-canvas-grid p-8 flex justify-center">
                    <SkeletonPages count={3} />
                </div>
            </div>
        )
    }
    if (!episode) {
        return (
            <div className="flex-1 min-h-0 flex items-center justify-center">
                <EmptyNote>{t('notFound')}</EmptyNote>
            </div>
        )
    }

    const activeRuns = (runsData?.items || []).filter(
        (r: GenerationRun) => r.status === 'queued' || r.status === 'running',
    )
    const activeStages = new Set(activeRuns.filter(run => !isSampleRender(run)).map(run => run.stage))
    const sampleActive = activeRuns.some(isSampleRender)
    const latestRun = runsData?.items?.[0]
    const novelPlanId = episode.continuation_plan_id || runsData?.items.find((item) => item.stage === 'novel_adapt')?.params?.plan_id
    const linked = Boolean(episode.continuation_plan_id || episode.source_series_id)
    const sourceSeriesId = linked ? episode.source_series_id : projectId
    const novelPlanUrl = linked
        ? `/projects/${projectId}/continuations?plan=${encodeURIComponent(String(novelPlanId ?? ''))}`
        : `/projects/${projectId}/novel?tab=plan${typeof novelPlanId === 'string' ? `&plan=${encodeURIComponent(novelPlanId)}` : ''}`
    const planSource = linkedSources?.[0]

    const summaryMemories =
        memories?.filter((m: EpisodeMemory) => m.type === 'summary' && (m.content as Record<string, unknown>)?.summary) || []
    const summaryMemory = summaryMemories[summaryMemories.length - 1]
    const understanding = (summaryMemory?.content || {}) as Record<string, unknown>
    const mainPlot = (understanding.main_plot || {}) as Record<string, string>
    const endingState = (understanding.ending_state || {}) as Record<string, unknown>
    const understandingEvents = (understanding.events || []) as Array<Record<string, unknown>>
    const understandingChanges = (understanding.state_changes || []) as Array<Record<string, unknown>>
    const understandingCharacters = (understanding.characters || []) as Array<Record<string, unknown>>
    const newAssetsDiscovered = (understanding.new_assets || []) as Array<Record<string, unknown>>
    const worldRules = (understanding.world_rules_discovered || []) as string[]

    const ocrMemory = (memories?.filter((m: EpisodeMemory) => m.type === 'ocr_dump') || []).pop()
    const consistencyMemory = (memories?.filter((m: EpisodeMemory) => m.type === 'consistency_report') || []).pop()
    const storyboardMemories = memories?.filter((m: EpisodeMemory) => m.type === 'storyboard_json') || []
    const storyboardMemory = storyboardMemories[storyboardMemories.length - 1]
    const board = storyboardMemory?.content as unknown as Storyboard | undefined
    const orderedPanels = board?.pages?.flatMap(page => page.panels ?? []) ?? []
    const sourceRange = planSource || orderedPanels.find(panel => panel.source_refs?.length)?.source_refs?.[0]
    const originalUrl = `/projects/${sourceSeriesId}/novel?tab=source${sourceRange ? `&chapter=${encodeURIComponent(sourceRange.chapter_id)}&paragraph=${sourceRange.start}&end=${sourceRange.end}` : ''}`
    const panelOrder = new Map(orderedPanels.map((panel, index) => [panel.panel_id, index]))
    const studioImages = [...(generatedImages?.items ?? [])].sort((a, b) =>
        (panelOrder.get(a.panel_id ?? '') ?? Infinity) - (panelOrder.get(b.panel_id ?? '') ?? Infinity))
    const rawPages = new Map<string, string>()
    for (const image of studioImages) {
        const source = getSourcePageArt(image)
        if (source) rawPages.set(source.path, source.label)
    }
    const statusMeta = episode.status as keyof typeof STATUS_META
    const statusInfo = episode.status in STATUS_META
        ? { label: t(STATUS_META[statusMeta].key), color: STATUS_META[statusMeta].color }
        : { label: episode.status, color: 'grey' as TagColor }

    // One solid primary per screen: the video tab carries its own (生成本话视频)
    const videoTabOwnsPrimary = currentTab === 'flow'
    const canContinue = !linked && ['understood', 'published'].includes(episode.status)
    const canContinueFromNovel = canStartNovelContinuation(episode)
    const continueIsPrimary = (canContinue || canContinueFromNovel) && !videoTabOwnsPrimary
    const editorIsPrimary = !canContinue && !canContinueFromNovel && ['generated', 'novel'].includes(episode.source) && !videoTabOwnsPrimary
    const understandIsPrimary = !canContinue && !editorIsPrimary && episode.status === 'imported' && !videoTabOwnsPrimary

    const thumbnailMode = readerMode === 'thumbnails'

    // Reader controls for the bar above the canvas (layout tab keeps the URL-backed thumbnails mode)
    const readerControls = currentTab === 'layout' ? (
        <RadioGroup
            type="button"
            value={readerMode}
            onChange={(e) => {
                const next = e.target.value
                setSearchParams((params) => {
                    if (next === 'thumbnails') params.set('reader', 'thumbnails')
                    else params.delete('reader')
                    return params
                }, { replace: true })
                if (next !== 'thumbnails') setReadingLayout(next)
                setSpreadIndex(0)
            }}
            options={[
                { label: t('reader.layoutScroll'), value: 'scroll' },
                { label: t('reader.spread'), value: 'spread' },
                { label: t('reader.layoutGrid'), value: 'grid' },
                { label: t('reader.thumbnails'), value: 'thumbnails' },
            ]}
        />
    ) : currentTab === 'pages' && pages && pages.length > 0 ? (
        <RadioGroup
            type="button"
            value={readerMode}
            onChange={(e) => {
                setReadingLayout(e.target.value as 'scroll' | 'spread' | 'grid')
                setSpreadIndex(0)
            }}
            options={[
                { label: t('reader.pagesScroll'), value: 'scroll' },
                { label: t('reader.spread'), value: 'spread' },
                { label: t('reader.pagesGrid'), value: 'grid' },
            ]}
        />
    ) : null

    const toolbarExtra = currentTab === 'layout' && hasComposedPages ? (
        <Dropdown
            trigger="click"
            position="bottomRight"
            render={
                <Dropdown.Menu>
                    <Dropdown.Item onClick={() => window.open(`/api/v1/generation/episodes/${episodeId}/export?format=pdf`, '_blank')}>
                        {t('export.pdf')}
                    </Dropdown.Item>
                    <Dropdown.Item onClick={() => window.open(`/api/v1/generation/episodes/${episodeId}/export?format=cbz`, '_blank') }>
                        {t('export.cbz')}
                    </Dropdown.Item>
                    <Dropdown.Item onClick={() => window.open(`/api/v1/generation/episodes/${episodeId}/export?format=webtoon`, '_blank') }>
                        {t('export.webtoon')}
                    </Dropdown.Item>
                </Dropdown.Menu>
            }
        >
            <Button size="small" theme="light" icon={<IconDownload />}>{t('export.button')}</Button>
        </Dropdown>
    ) : null

    // Slim bar at the top of the canvas: reader mode on the left, spread nav or page count on the right
    const safeSpreadIndex = Math.min(spreadIndex, totalSpreads - 1)
    const canContinueAtReaderEnd = canContinueFromNovel && activeSpreadPageCount > 0
        && (currentTab === 'pages' || currentTab === 'layout')
    const readerEndAction = (
        <div className="flex w-full justify-center pt-4 pb-6">
            <Button theme="solid" icon={<IconForward />} onClick={() => setShowNovelContinue(true)}>{t('continueFromNovel')}</Button>
        </div>
    )
    const readerBar = readerControls ? (
        <div className="flex-shrink-0 min-h-10 py-1 px-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 bg-[var(--bg-panel)] border-b border-[var(--border)]">
            {readerControls}
            {readerMode === 'spread' ? (
                <div className="flex flex-wrap items-center gap-2">
                    <SpreadNav
                        index={safeSpreadIndex}
                        total={totalSpreads}
                        onPrev={() => setSpreadIndex((s) => Math.max(0, s - 1))}
                        onNext={() => setSpreadIndex((s) => Math.min(totalSpreads - 1, s + 1))}
                    />
                    {canContinueAtReaderEnd && safeSpreadIndex === totalSpreads - 1 && (
                        <Button theme="solid" size="small" onClick={() => setShowNovelContinue(true)}>{t('continueFromNovel')}</Button>
                    )}
                </div>
            ) : (
                <span className="mf-num whitespace-nowrap text-[12px] text-[var(--text-muted)]">{t('pageCount', { count: activeSpreadPageCount })}</span>
            )}
        </div>
    ) : null

    return (
        <div className="flex-1 min-h-0 flex flex-col">
            {/* Title bar */}
            <header className="flex-shrink-0 bg-[var(--bg-panel)] border-b border-[var(--border)] px-4 py-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                <div className="flex flex-wrap items-center gap-3 min-w-0">
                    <Button
                        size="small"
                        theme="borderless"
                        icon={<IconArrowLeft />}
                        onClick={() => navigate(`/projects/${projectId}`)}
                    >
                        {t('backToWorkspace')}
                    </Button>
                    <h1 className="mf-title text-[20px] m-0 flex items-center gap-3 min-w-0 overflow-hidden whitespace-nowrap">
                        <span>{formatEpisodeLabel(episode.label, episode.number)}</span>
                        {episode.title && <span className="text-[var(--text-secondary)]">{episode.title}</span>}
                    </h1>
                    <Tag color={statusInfo.color}>{statusInfo.label}</Tag>
                    <EpisodeSourceTag source={episode.source} linked={linked} />
                </div>

                <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <Button size="small" theme="borderless" onClick={() => setActiveTab('flow')}>{t('toVideo')}</Button>
                    {episode.source === 'novel' && (
                        <Button size="small" theme="borderless" onClick={() => navigate(novelPlanUrl)}>{t(linked ? 'novelPlan.linked' : 'novelPlan.unlinked')}</Button>
                    )}
                    {linked && sourceSeriesId && <Link to={originalUrl} className="mf-link text-[13px]">{t('viewOriginal')}</Link>}

                    {(pages && pages.length > 0 || storyboardMemory || (generatedImages?.items || []).length > 0) && (
                        <span aria-hidden="true" className="h-5 w-px bg-[var(--border)]" />
                    )}

                    {pages && pages.length > 0 && (
                        <Button
                            size="small"
                            icon={summaryMemory ? <IconRefresh /> : <IconBolt />}
                            theme={understandIsPrimary ? 'solid' : 'light'}
                            loading={understandMutation.isPending || activeStages.has('understand')}
                            disabled={activeStages.has('understand')}
                            onClick={() => understandMutation.mutate()}
                        >
                            {activeStages.has('understand') ? t('understand.running') : summaryMemory ? t('understand.rerun') : t('understand.start')}
                        </Button>
                    )}
                    {storyboardMemory && (
                        <Button
                            size="small"
                            theme="light"
                            icon={<IconBolt />}
                            loading={renderMutation.isPending || imagesLoading || activeStages.has('render')}
                            disabled={imagesLoading || activeStages.has('render') || activeStages.has('novel_adapt') || sampleActive}
                            onClick={() => {
                                if (episode.source === 'novel' && typeof novelPlanId === 'string' && !studioImages.length) {
                                    navigate(`/projects/${projectId}/episodes/${episodeId}/generate?step=3`)
                                    return
                                }
                                Modal.confirm({
                                    title: t('render.confirmTitle'),
                                    content: describePageArt(storyboardMemory.content as unknown as Storyboard),
                                    okText: t('render.okText'),
                                    onOk: () => renderMutation.mutateAsync(),
                                })
                            }}
                        >
                            {activeStages.has('render') ? t('render.running') : episode.source === 'novel' && typeof novelPlanId === 'string' && !studioImages.length ? t('render.previewConfirm') : t('render.start')}
                        </Button>
                    )}

                    {(generatedImages?.items || []).length > 0 && (
                        <Button
                            size="small"
                            theme="light"
                            icon={<IconBolt />}
                            loading={layoutMutation.isPending || activeStages.has('layout')}
                            disabled={activeStages.has('layout')}
                            onClick={() => layoutMutation.mutate()}
                        >
                            {activeStages.has('layout') ? t('layoutAction.running') : t('layoutAction.start')}
                        </Button>
                    )}

                    {hasComposedPages && (
                        <>
                            <span aria-hidden="true" className="h-5 w-px bg-[var(--border)]" />
                            <Button
                                size="small"
                                theme="light"
                                onClick={() =>
                                    window.open(`/api/v1/generation/episodes/${episodeId}/export?format=pdf`, '_blank')
                                }
                            >
                                {t('export.pdfButton')}
                            </Button>
                        </>
                    )}

                    <span aria-hidden="true" className="h-5 w-px bg-[var(--border)]" />
                    <Button
                        size="small"
                        icon={<IconEdit />}
                        theme={editorIsPrimary ? 'solid' : 'light'}
                        onClick={() => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)}
                    >
                        {t('openEditor')}
                    </Button>
                    {canContinueFromNovel && !canContinueAtReaderEnd && (
                        <Button
                            size="small"
                            theme={continueIsPrimary ? 'solid' : 'light'}
                            icon={<IconForward />}
                            onClick={() => setShowNovelContinue(true)}
                        >
                            {t('continueFromNovel')}
                        </Button>
                    )}
                    {canContinue && (
                        <Button size="small" theme={continueIsPrimary && !canContinueFromNovel ? 'solid' : 'light'} onClick={() => setShowContinue(true)}>{t('freeContinue')}</Button>
                    )}
                </div>
            </header>

            {activeRuns.length > 0 && (() => {
                const understandRun = activeRuns.find((r) => r.stage === 'understand')
                const uParams = (understandRun?.params || {}) as Record<string, unknown>
                const uProg = (uParams.progress || {}) as { label?: string; episode_pct?: number }
                const uPct = typeof uProg.episode_pct === 'number' ? Math.max(0, Math.min(100, uProg.episode_pct)) : 0
                const uConc = typeof uParams.concurrency === 'number' ? uParams.concurrency : 1
                return (
                    <div role="status" className="flex-shrink-0 bg-[var(--accent-subtle)] px-4 py-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-[var(--text-primary)]">
                        <div className="flex items-center gap-2">
                            <Spin size="small" />
                            <span className="font-medium">
                                {t('progress.running', { stages: activeRuns.map((run) => runStageLabel(t, run)).join(' / ') })}
                            </span>
                        </div>
                        {understandRun && (
                            <span className="mf-num text-[var(--text-secondary)]">{t('progress.concurrency', { count: uConc })}</span>
                        )}
                        {understandRun && (
                            <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                                <span>{uProg.label || t('progress.understanding')}</span>
                                <strong className="mf-num font-semibold text-[var(--accent)]">{uPct}%</strong>
                            </span>
                        )}
                        {understandRun && (
                            <div className="w-full sm:w-48 h-1 rounded-full overflow-hidden bg-[var(--bg-elevated)]">
                                <div
                                    className="h-full rounded-full"
                                    style={{
                                        width: `${Math.max(3, uPct)}%`,
                                        backgroundColor: 'var(--accent)',
                                    }}
                                />
                            </div>
                        )}
                    </div>
                )
            })()}

            {latestRun?.status === 'failed' && activeRuns.length === 0 && !(latestRun.stage === 'google_flow' && currentTab === 'flow') && (
                <div className="flex-shrink-0 bg-[var(--status-danger-soft)] px-4 py-2 text-[13px]">
                    <div className="font-semibold text-[var(--status-danger)]">
                        {t('failure.latest', { stage: runStageLabel(t, latestRun) })}
                    </div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-secondary)]">{formatRunError(latestRun.error)}</div>
                </div>
            )}

            {/* View switch + reading controls, then the canvas */}
            <Tabs
                className="flex-1 min-h-0 flex flex-col [&_.semi-tabs-bar]:flex [&_.semi-tabs-bar]:w-max [&_.semi-tabs-bar]:min-w-full [&_.semi-tabs-bar]:h-11 [&_.semi-tabs-bar]:items-center [&_.semi-tabs-bar]:overflow-hidden [&_.semi-tabs-bar]:border-b-0 [&_.semi-tabs-tab]:m-0 [&_.semi-tabs-tab]:px-1.5 [&_.semi-tabs-tab]:pt-0 [&_.semi-tabs-tab]:pb-0 mf-tabs-fill"
                activeKey={currentTab}
                renderTabBar={(barProps, TabBar) => (
                    <div className="mf-toolbar flex-shrink-0 gap-2 !p-0">
                        <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden pl-2">
                            <TabBar {...barProps} tabBarExtraContent={undefined} style={{ marginBottom: 0 }} />
                        </div>
                        <div className="flex-shrink-0 pr-2">{toolbarExtra}</div>
                    </div>
                )}
                contentStyle={{ flex: '1 1 0', minHeight: 0, overflowY: 'auto' }}
                onChange={(k) => {
                    setActiveTab(k)
                    setSpreadIndex(0)
                }}
            >
                {/* FINAL COMPOSED PAGES */}
                {hasComposedPages && (
                    <TabPane tab={t('tabs.layout', { count: layoutResult?.pages?.length || 0 })} itemKey="layout">
                        <div className="flex h-full min-h-0 flex-col">
                        {readerBar}
                        {layoutLoading ? (
                            <Canvas className="flex justify-center"><SkeletonPages count={3} /></Canvas>
                        ) : thumbnailMode ? (
                            <Canvas className="w-full max-w-5xl mx-auto">
                                <FinishedPageThumbnails key={episodeId} pages={layoutResult?.pages || []} />
                                {canContinueAtReaderEnd && readerEndAction}
                            </Canvas>
                        ) : readerMode === 'scroll' ? (
                            <Canvas className="flex flex-col items-center gap-6">
                                {(layoutResult?.pages || []).map((page) => (
                                    <div key={page.page_number} className="w-full max-w-3xl mf-paper-sheet rounded">
                                        <Image
                                            src={storageFileUrl(page.image_path)}
                                            alt={t('page.alt', { number: page.page_number })}
                                            loading="lazy"
                                            width="100%"
                                            className="w-full mf-manga-img"
                                            imgStyle={{ width: '100%', height: 'auto', aspectRatio: 'auto 2480 / 3508', display: 'block' }}
                                        />
                                    </div>
                                ))}
                                {canContinueAtReaderEnd && readerEndAction}
                            </Canvas>
                        ) : readerMode === 'spread' ? (
                            (() => {
                                const list = layoutResult?.pages || []
                                const spreads: Array<[typeof list[number] | null, typeof list[number] | null]> = []
                                for (let i = 0; i < list.length; i += 2) {
                                    spreads.push([list[i + 1] || null, list[i] || null])
                                }
                                const safeIdx = Math.min(spreadIndex, Math.max(0, spreads.length - 1))
                                const [leftP, rightP] = spreads[safeIdx] || [null, null]
                                return (
                                    <Canvas className="flex flex-col items-center gap-4">
                                        <div className="w-full max-w-5xl space-y-3">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                                <div className="mf-paper-sheet rounded overflow-hidden flex flex-col items-center justify-center p-1">
                                                    {leftP ? (
                                                        <img
                                                            src={storageFileUrl(leftP.image_path)}
                                                            alt={t('page.alt', { number: leftP.page_number })}
                                                            className="w-full max-h-[calc(100vh-220px)] object-contain block"
                                                        />
                                                    ) : (
                                                        <span className="text-[12px] text-[var(--text-muted)] py-24">{t('page.end')}</span>
                                                    )}
                                                </div>
                                                <div className="mf-paper-sheet rounded overflow-hidden flex flex-col items-center justify-center p-1">
                                                    {rightP && (
                                                        <img
                                                            src={storageFileUrl(rightP.image_path)}
                                                            alt={t('page.alt', { number: rightP.page_number })}
                                                            className="w-full max-h-[calc(100vh-220px)] object-contain block"
                                                        />
                                                    )}
                                                </div>
                                            </div>
                                        </div>
                                    </Canvas>
                                )
                            })()
                        ) : (
                            <Canvas>
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-5">
                                    {(layoutResult?.pages || []).map((page) => (
                                        <div key={page.page_number} className="bg-[var(--bg-panel)] border border-[var(--border)] rounded-lg p-3 space-y-2">
                                            <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                                                <span className="mf-num font-medium text-[var(--text-primary)]">{t('page.alt', { number: page.page_number })}</span>
                                                <Tag size="small">{page.layout}</Tag>
                                            </div>
                                            <div className="mf-paper-sheet rounded overflow-hidden">
                                                <Image
                                                    src={storageFileUrl(page.image_path)}
                                                    alt={t('page.alt', { number: page.page_number })}
                                                    width="100%"
                                                    className="w-full mf-manga-img"
                                                    imgStyle={{ width: '100%', height: 'auto', display: 'block' }}
                                                />
                                            </div>
                                        </div>
                                    ))}
                                </div>
                                {canContinueAtReaderEnd && readerEndAction}
                            </Canvas>
                        )}
                        </div>
                    </TabPane>
                )}

                {/* ORIGINAL IMPORTED PAGES */}
                <TabPane tab={t('tabs.pages', { count: pages?.length || 0 })} itemKey="pages">
                    <div className="flex h-full min-h-0 flex-col">
                    {readerBar}
                    {pagesLoading ? (
                        <Canvas className="flex justify-center"><SkeletonPages count={3} /></Canvas>
                    ) : !pages || pages.length === 0 ? (
                        <EmptyNote>
                            {episode.source === 'generated' ? t('pagesEmpty.generated') : episode.source === 'novel' ? t(linked ? 'pagesEmpty.novelLinked' : 'pagesEmpty.novelUnlinked') : t('pagesEmpty.default')}
                        </EmptyNote>
                    ) : (
                        <Canvas className="flex flex-col items-center gap-5">
                            {readerMode === 'scroll' ? (
                                <div className="flex w-full flex-col items-center gap-6">
                                    {pages.map((page) => (
                                        <div key={page.id} className="w-full max-w-3xl space-y-2">
                                            <div className="mf-paper-sheet rounded overflow-hidden">
                                                <Image
                                                    src={storageFileUrl(page.image_path)}
                                                    alt={t('page.alt', { number: page.page_index + 1 })}
                                                    width="100%"
                                                    className="w-full mf-manga-img"
                                                    imgStyle={{ width: '100%', height: 'auto', display: 'block' }}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                                                <span className="mf-num">{t('page.alt', { number: page.page_index + 1 })}</span>
                                                <Button
                                                    size="small"
                                                    theme="borderless"
                                                    icon={<IconImage />}
                                                    onClick={() => setCropPage(page)}
                                                >
                                                    {t('page.crop')}
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            ) : readerMode === 'spread' ? (
                                (() => {
                                    const spreads: Array<[EpisodePage | null, EpisodePage | null]> = []
                                    for (let i = 0; i < pages.length; i += 2) {
                                        spreads.push([pages[i + 1] || null, pages[i] || null])
                                    }
                                    const safeIdx = Math.min(spreadIndex, Math.max(0, spreads.length - 1))
                                    const [leftP, rightP] = spreads[safeIdx] || [null, null]
                                    return (
                                        <div className="w-full max-w-5xl space-y-3">
                                            <div className="grid grid-cols-1 md:grid-cols-2 gap-1.5">
                                                {[leftP, rightP].map((pg, idx) => (
                                                    <div
                                                        key={idx}
                                                        className="mf-paper-sheet rounded overflow-hidden flex flex-col justify-between"
                                                    >
                                                        {pg ? (
                                                            <>
                                                                <img
                                                                    src={storageFileUrl(pg.image_path)}
                                                                    alt={t('page.alt', { number: pg.page_index + 1 })}
                                                                    className="w-full max-h-[calc(100vh-220px)] object-contain block"
                                                                />
                                                                <div className="flex items-center justify-between px-3 py-1 text-[12px] text-[var(--text-secondary)]">
                                                                    <span className="mf-num">{t('page.alt', { number: pg.page_index + 1 })}</span>
                                                                    <Button
                                                                        size="small"
                                                                        theme="borderless"
                                                                        icon={<IconImage />}
                                                                        onClick={() => setCropPage(pg)}
                                                                    >
                                                                        {t('page.cropShort')}
                                                                    </Button>
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <div className="flex-1 flex items-center justify-center text-[12px] text-[var(--text-muted)] py-24">
                                                                {t('page.blank')}
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    )
                                })()
                            ) : (
                                <div className="grid w-full grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                                    {pages.map((page) => (
                                        <div key={page.id} className="bg-[var(--bg-panel)] border border-[var(--border)] rounded-lg p-2 space-y-2">
                                            <div className="w-full aspect-[3/4] overflow-hidden flex items-center justify-center mf-paper-sheet rounded p-1">
                                                <Image
                                                    src={storageFileUrl(page.image_path)}
                                                    alt={t('page.alt', { number: page.page_index + 1 })}
                                                    className="mf-manga-thumb"
                                                    imgStyle={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain' }}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)] px-1">
                                                <span className="mf-num">{t('page.alt', { number: page.page_index + 1 })}</span>
                                                <Button
                                                    size="small"
                                                    theme="borderless"
                                                    onClick={() => setCropPage(page)}
                                                >
                                                    {t('page.cropTiny')}
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <p className="m-0 text-[12px] text-[var(--text-secondary)]">
                                {t('page.hint')}
                            </p>
                            {canContinueAtReaderEnd && readerMode !== 'spread' && readerEndAction}
                        </Canvas>
                    )}
                    </div>
                </TabPane>

                {/* EPISODE INTELLIGENCE: SUMMARY + MAIN PLOT + ENDING BRIDGE + EVENTS + STATE CHANGES */}
                <TabPane tab={t('toVideo')} itemKey="flow">
                    {currentTab === 'flow' && <EpisodeFlowVideo key={episode.id} episodeId={episode.id} />}
                </TabPane>
                <TabPane tab={t('tabs.summary')} itemKey="summary">
                    <Column>
                        {memoriesLoading ? (
                            <SkeletonLines count={6} />
                        ) : !summaryMemory ? (
                            <EmptyNote>{t('summary.empty')}</EmptyNote>
                        ) : (
                            <div className="space-y-6">
                                <section className="mf-well p-4 space-y-2">
                                    <SectionHead>{t('summary.synopsis')}</SectionHead>
                                    <p className="m-0 text-[14px] text-[var(--text-primary)] leading-[1.7]">
                                        {String(understanding.summary || '')}
                                    </p>
                                </section>

                                {(mainPlot.core_conflict || mainPlot.arc_progress || Boolean(endingState.cliffhanger)) && (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <section className="space-y-3 border-b border-[var(--border)] pb-6 md:pb-0 md:border-b-0">
                                            <SectionHead>{t('summary.mainPlot')}</SectionHead>
                                            <dl className={DL}>
                                                {mainPlot.current_arc && (
                                                    <>
                                                        <dt>{t('summary.arc')}</dt>
                                                        <dd>{mainPlot.current_arc}</dd>
                                                    </>
                                                )}
                                                {mainPlot.arc_progress && (
                                                    <>
                                                        <dt>{t('summary.arcProgress')}</dt>
                                                        <dd className="leading-[1.7]">{mainPlot.arc_progress}</dd>
                                                    </>
                                                )}
                                                {mainPlot.next_hook && (
                                                    <>
                                                        <dt>{t('summary.nextHook')}</dt>
                                                        <dd className="leading-[1.7] text-[var(--accent)]">{mainPlot.next_hook}</dd>
                                                    </>
                                                )}
                                            </dl>
                                        </section>

                                        <section className="space-y-3">
                                            <SectionHead>{t('summary.endingBridge')}</SectionHead>
                                            <dl className={DL}>
                                                {Boolean(endingState.location) && (
                                                    <>
                                                        <dt>{t('summary.location')}</dt>
                                                        <dd>{String(endingState.location)}</dd>
                                                    </>
                                                )}
                                                {Array.isArray(endingState.active_characters) && endingState.active_characters.length > 0 && (
                                                    <>
                                                        <dt>{t('summary.activeCharacters')}</dt>
                                                        <dd>{(endingState.active_characters as string[]).join(t('summary.listSeparator'))}</dd>
                                                    </>
                                                )}
                                                {Boolean(endingState.cliffhanger) && (
                                                    <>
                                                        <dt>{t('summary.cliffhanger')}</dt>
                                                        <dd className="leading-[1.7]">{String(endingState.cliffhanger)}</dd>
                                                    </>
                                                )}
                                            </dl>
                                        </section>
                                    </div>
                                )}

                                {understandingEvents.length > 0 && (
                                    <section className="space-y-3">
                                        <SectionHead>{t('summary.timeline', { count: understandingEvents.length })}</SectionHead>
                                        <ul className="m-0 p-0 list-none divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
                                            {understandingEvents.map((event, i) => (
                                                <li key={i} className="py-3 space-y-1.5">
                                                    <div className="flex items-center gap-2 flex-wrap text-[12px]">
                                                        <span className="mf-num text-[var(--text-muted)]">#{i + 1}</span>
                                                        {event.significance && event.significance !== 'normal' ? (
                                                            <Tag
                                                                size="small"
                                                                color={event.significance === 'cliffhanger' ? 'red' : 'orange'}
                                                            >
                                                                {String(event.significance)}
                                                            </Tag>
                                                        ) : null}
                                                        {Boolean(event.location) && (
                                                            <Tag size="small" color="green">
                                                                {t('summary.scene', { location: String(event.location) })}
                                                            </Tag>
                                                        )}
                                                        {Array.isArray(event.characters_involved) &&
                                                            (event.characters_involved as string[]).map((c, j) => (
                                                                <Tag key={j} size="small" color="blue">
                                                                    {c}
                                                                </Tag>
                                                            ))}
                                                    </div>
                                                    <div className="text-[14px] text-[var(--text-primary)] leading-[1.7]">{String(event.description || '')}</div>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}

                                {understandingChanges.length > 0 && (
                                    <section className="space-y-3">
                                        <SectionHead>{t('summary.stateChanges', { count: understandingChanges.length })}</SectionHead>
                                        <ul className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-0 divide-y divide-[var(--border-subtle)]">
                                            {understandingChanges.map((change, i) => (
                                                <li key={i} className="py-3 space-y-1.5">
                                                    <div className="flex items-center gap-2 text-[12px]">
                                                        <Tag color="blue" size="small">
                                                            {String(change.character || '')}
                                                        </Tag>
                                                        <Tag size="small">{String(change.attribute || '')}</Tag>
                                                    </div>
                                                    <dl className={DL}>
                                                        <dt>{t('summary.before')}</dt>
                                                        <dd className="text-[var(--text-secondary)]">{String(change.before || t('summary.initial'))}</dd>
                                                        <dt>{t('summary.after')}</dt>
                                                        <dd className="font-semibold">{String(change.after || '')}</dd>
                                                        {Boolean(change.reason) && (
                                                            <>
                                                                <dt>{t('summary.reason')}</dt>
                                                                <dd className="text-[var(--text-secondary)]">{String(change.reason)}</dd>
                                                            </>
                                                        )}
                                                    </dl>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}

                                {worldRules.length > 0 && (
                                    <section className="space-y-2">
                                        <SectionHead>{t('summary.worldRules')}</SectionHead>
                                        <ul className="m-0 p-0 pl-4 list-disc space-y-1.5 text-[13px] text-[var(--text-secondary)] leading-[1.7]">
                                            {worldRules.map((r, i) => (
                                                <li key={i}>{r}</li>
                                            ))}
                                        </ul>
                                    </section>
                                )}
                            </div>
                        )}
                    </Column>
                </TabPane>

                {/* CHARACTERS & ITEMS RECOGNIZED */}
                <TabPane tab={t('tabs.characters', { count: understandingCharacters.length + newAssetsDiscovered.length })} itemKey="characters">
                    <Column>
                        <div className="space-y-6">
                            <section className="space-y-3">
                                <SectionHead>{t('characters.recognized')}</SectionHead>
                                {memoriesLoading ? (
                                    <SkeletonLines count={4} />
                                ) : understandingCharacters.length === 0 ? (
                                    <EmptyNote>{t('characters.empty')}</EmptyNote>
                                ) : (
                                    <ul className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-0 divide-y divide-[var(--border-subtle)]">
                                        {understandingCharacters.map((c, i) => (
                                            <li key={i} className="py-3 space-y-1.5">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <span className="font-semibold text-[14px] text-[var(--text-primary)]">{String(c.name || '')}</span>
                                                    {Boolean(c.role) && (
                                                        <Tag size="small" color="cyan">
                                                            {String(c.role)}
                                                        </Tag>
                                                    )}
                                                    {c.asset_id ? (
                                                        <Tag size="small" color="green">
                                                            {t('characters.linked')}
                                                        </Tag>
                                                    ) : (
                                                        <Tag size="small" color="orange">
                                                            {t('characters.newFace')}
                                                        </Tag>
                                                    )}
                                                </div>
                                                <dl className={DL}>
                                                    {Boolean(c.appearance) && (
                                                        <>
                                                            <dt>{t('characters.appearance')}</dt>
                                                            <dd className="text-[var(--text-secondary)] leading-[1.7]">{String(c.appearance)}</dd>
                                                        </>
                                                    )}
                                                    {Boolean(c.speech_style) && (
                                                        <>
                                                            <dt>{t('characters.speechStyle')}</dt>
                                                            <dd className="text-[var(--text-secondary)] leading-[1.7]">{String(c.speech_style)}</dd>
                                                        </>
                                                    )}
                                                </dl>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </section>

                            {newAssetsDiscovered.length > 0 && (
                                <section className="space-y-3">
                                    <SectionHead>{t('characters.newAssets')}</SectionHead>
                                    <ul className="m-0 p-0 list-none grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-0 divide-y divide-[var(--border-subtle)]">
                                        {newAssetsDiscovered.map((na, idx) => (
                                            <li key={idx} className="py-3 space-y-1.5">
                                                <div className="flex items-center gap-2">
                                                    <Tag size="small">
                                                        {String(na.asset_type || 'item')}
                                                    </Tag>
                                                    <span className="font-semibold text-[14px] text-[var(--text-primary)]">{String(na.name || '')}</span>
                                                </div>
                                                <div className="text-[13px] text-[var(--text-secondary)] leading-[1.7]">{String(na.description || '')}</div>
                                            </li>
                                        ))}
                                    </ul>
                                </section>
                            )}
                        </div>
                    </Column>
                </TabPane>

                {/* DIALOGUE OCR */}
                <TabPane tab={t('tabs.dialogue')} itemKey="dialogue">
                    <Column>
                        {!ocrMemory ? (
                            <EmptyNote>{t('dialogue.empty')}</EmptyNote>
                        ) : (
                            <div className="space-y-0">
                                {memoriesLoading ? (
                                    <SkeletonLines count={4} />
                                ) : Array.isArray((ocrMemory.content as Record<string, unknown>)?.pages) ? (
                                    ((ocrMemory.content as Record<string, unknown>).pages as Array<Record<string, unknown>>).map(
                                        (page, i) => (
                                            <section key={i} className="py-4 border-b border-[var(--border)] space-y-2 last:border-b-0">
                                                <SectionHead>
                                                    <span className="mf-num">{t('page.alt', { number: String(page.page_number || i + 1) })}</span>
                                                </SectionHead>
                                                {Array.isArray(page.lines) &&
                                                    (page.lines as Array<Record<string, unknown>>).map((line, j) => (
                                                        <div key={j} className="flex items-start gap-2 text-[14px] leading-[1.7]">
                                                            <Tag
                                                                size="small"
                                                                color={line.line_type === 'narration' ? 'grey' : 'blue'}
                                                            >
                                                                {String(line.speaker || line.line_type || t('dialogue.narration'))}
                                                            </Tag>
                                                            <span className="text-[var(--text-primary)]">{String(line.text || '')}</span>
                                                        </div>
                                                    ))}
                                            </section>
                                        ),
                                    )
                                ) : (
                                    <pre className="m-0 mf-well p-4 text-[14px] leading-[1.7] text-[var(--text-secondary)] whitespace-pre-wrap">
                                        {String((ocrMemory.content as Record<string, unknown>)?.text || '')}
                                    </pre>
                                )}
                            </div>
                        )}
                    </Column>
                </TabPane>


                {/* STORYBOARD & CONSISTENCY */}
                <TabPane tab={t('tabs.storyboard')} itemKey="storyboard">
                    <Column>
                        <div className="space-y-6">
                            {memoriesLoading ? (
                                <SkeletonLines count={5} />
                            ) : (<>
                            {consistencyMemory && (() => {
                                const report = consistencyMemory.content as Record<string, unknown>
                                const issues = (report.issues || []) as Array<Record<string, unknown>>
                                const overall = String(report.overall || 'pass')
                                return (
                                    <section className="space-y-3">
                                        <div className="flex items-center gap-2">
                                            <SectionHead>{t('storyboard.report')}</SectionHead>
                                            <Tag color={overall === 'pass' ? 'green' : overall === 'warning' ? 'orange' : 'red'}>
                                                {t('storyboard.reportTag', { overall, count: issues.length })}
                                            </Tag>
                                        </div>
                                        {issues.length > 0 && (
                                            <ul className="m-0 p-0 list-none divide-y divide-[var(--border-subtle)] border-y border-[var(--border-subtle)]">
                                                {issues.map((issue, idx) => (
                                                    <li key={idx} className="py-2.5 flex items-start gap-2 text-[13px] leading-[1.7] text-[var(--text-secondary)]">
                                                        <Tag
                                                            size="small"
                                                            color={
                                                                issue.severity === 'critical'
                                                                    ? 'red'
                                                                    : issue.severity === 'warning'
                                                                      ? 'orange'
                                                                      : 'grey'
                                                            }
                                                        >
                                                            {String(issue.severity)}
                                                        </Tag>
                                                        <span>
                                                            <span className="font-medium text-[var(--text-primary)]">[{String(issue.category)}]</span>{' '}
                                                            {String(issue.description)}
                                                        </span>
                                                    </li>
                                                ))}
                                            </ul>
                                        )}
                                    </section>
                                )
                            })()}

                            {!storyboardMemory ? (
                                <EmptyNote>{t('storyboard.empty')}</EmptyNote>
                            ) : (
                                <div className="space-y-4">
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="min-w-0">
                                            <h3 className="m-0 text-[16px] font-semibold text-[var(--text-primary)]">
                                                {String((storyboardMemory.content as Record<string, unknown>)?.title || '')}
                                            </h3>
                                            <p className="m-0 mt-1 text-[13px] text-[var(--text-secondary)] leading-[1.7]">
                                                {String((storyboardMemory.content as Record<string, unknown>)?.synopsis || '')}
                                            </p>
                                        </div>
                                        <Button
                                            size="small"
                                            theme="light"
                                            icon={<IconEdit />}
                                            onClick={() => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)}
                                        >
                                            {t('storyboard.edit')}
                                        </Button>
                                    </div>
                                    <Collapse>
                                        {Array.isArray((storyboardMemory.content as Record<string, unknown>)?.pages) &&
                                            ((storyboardMemory.content as Record<string, unknown>).pages as Array<Record<string, unknown>>).map(
                                                (page, i) => (
                                                    <Collapse.Panel
                                                        header={t('storyboard.pageHeader', { number: page.page_number || i + 1, layout: layoutLabel(t, String(page.layout || '2x2')) })}
                                                        itemKey={String(i)}
                                                        key={i}
                                                    >
                                                        <div className="space-y-3">
                                                            {Array.isArray(page.panels) &&
                                                                (page.panels as Array<Record<string, unknown>>).map((panel, j) => (
                                                                    <div
                                                                        key={j}
                                                                        className="border-l-2 border-l-[var(--accent)] py-1 pl-3 space-y-1.5"
                                                                    >
                                                                        <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                                                                            {t('storyboard.panelLine', { id: String(panel.panel_id || j + 1), camera: String(panel.camera || 'medium') })}
                                                                        </div>
                                                                        <div className="text-[13px] text-[var(--text-secondary)] leading-[1.7]">{String(panel.scene || '')}</div>
                                                                        {Array.isArray(panel.source_refs) && sourceSeriesId && (
                                                                            <NovelSourceLinks projectId={sourceSeriesId} sources={panel.source_refs as NovelSourceRange[]} />
                                                                        )}
                                                                        {Array.isArray(panel.dialogue) &&
                                                                            (panel.dialogue as Array<Record<string, unknown>>).map((d, k) => (
                                                                                <div key={k} className="text-[13px] text-[var(--text-primary)] leading-[1.7]">
                                                                                    <Tag size="small" color="blue">
                                                                                        {String(d.speaker || t('dialogue.narration'))}
                                                                                    </Tag>{' '}
                                                                                    {String(d.text || '')}
                                                                                </div>
                                                                            ))}
                                                                        <div className="text-[12px] leading-[1.7]">
                                                                            <span className="mf-label">Prompt</span>{' '}
                                                                            <span className="font-mono text-[var(--text-muted)]">{String(panel.prompt || '')}</span>
                                                                        </div>
                                                                    </div>
                                                                ))}
                                                        </div>
                                                    </Collapse.Panel>
                                                ),
                                            )}
                                    </Collapse>
                                </div>
                            )}
                            </>)}
                        </div>
                    </Column>
                </TabPane>

                {/* GENERATED PANEL IMAGES */}
                <TabPane tab={t('tabs.generated')} itemKey="generated">
                    <Column className="!max-w-[1200px]">
                        {imagesLoading ? (
                            <div className="grid grid-cols-2 gap-4 md:grid-cols-4" aria-busy="true">
                                {Array.from({ length: 4 }, (_, i) => (
                                    <div key={i} className="space-y-2">
                                        <div className="mf-skeleton aspect-[3/4]" />
                                        <div className="mf-skeleton h-4 w-2/3" />
                                    </div>
                                ))}
                            </div>
                        ) : studioImages.length === 0 ? (
                            <EmptyNote>{t('generated.empty')}</EmptyNote>
                        ) : (
                            <div className="space-y-8">
                                {rawPages.size > 0 && (
                                    <section className="space-y-3">
                                        <SectionHead>{t('generated.rawPages', { count: rawPages.size })}</SectionHead>
                                        <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                                            {Array.from(rawPages, ([path, label]) => (
                                                <figure key={path} className="m-0 bg-[var(--bg-panel)] border border-[var(--border)] rounded-lg p-2.5 space-y-2">
                                                    <div className="flex h-64 items-center justify-center overflow-hidden rounded bg-[var(--bg-canvas)] p-1">
                                                        <Image src={storageFileUrl(path)} alt={label} className="mf-manga-thumb"
                                                            imgStyle={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain' }} />
                                                    </div>
                                                    <figcaption className="text-[12px] font-medium text-[var(--text-secondary)]">{label}</figcaption>
                                                </figure>
                                            ))}
                                        </div>
                                    </section>
                                )}
                                <section className="space-y-3">
                                    <SectionHead>{t('generated.panels', { count: studioImages.length })}</SectionHead>
                                    <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                                        {studioImages.map((img) => {
                                            const refs = Array.isArray(img.meta?.reference_assets) ? img.meta.reference_assets : []
                                            const sourcePage = getSourcePageArt(img)
                                            return (
                                                <figure key={img.id} className="m-0 bg-[var(--bg-panel)] border border-[var(--border)] rounded-lg p-2.5 space-y-2">
                                                    <div className="flex h-64 items-center justify-center overflow-hidden rounded bg-[var(--bg-canvas)] p-1">
                                                        <Image src={storageFileUrl(img.image_path)} alt={img.panel_id || ''}
                                                            className="mf-manga-thumb"
                                                            imgStyle={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain' }} />
                                                    </div>
                                                    <figcaption className="flex flex-wrap items-center gap-2 text-[12px]">
                                                        <span className="font-medium text-[var(--text-primary)]">{t('generated.panelId', { id: img.panel_id || '-' })}</span>
                                                        <span className="text-[var(--text-secondary)]">
                                                            {sourcePage ? t('generated.croppedFrom', { label: sourcePage.label }) : t('generated.singlePanel')}
                                                        </span>
                                                        {refs.length > 0 && <Tag size="small" color="green">{t('generated.references', { refs: refs.join(', ') })}</Tag>}
                                                    </figcaption>
                                                </figure>
                                            )
                                        })}
                                    </div>
                                </section>
                            </div>
                        )}
                    </Column>
                </TabPane>

                {/* TASK LOGS + LLM CONTEXT INSPECTOR */}
                <TabPane tab={t('tabs.runs', { count: runsData?.items?.length || 0 })} itemKey="runs">
                    <Column>
                        {runsLoading ? (
                            <SkeletonLines count={5} />
                        ) : !runsData?.items || runsData.items.length === 0 ? (
                            <EmptyNote>{t('runs.empty')}</EmptyNote>
                        ) : (
                            <ul className="m-0 p-0 list-none divide-y divide-[var(--border)]">
                                {runsData.items.map((run: GenerationRun) => (
                                    <li key={run.id} className="py-3 space-y-2">
                                        <div className="flex items-center gap-2.5 flex-wrap">
                                            <Tag
                                                color={
                                                    run.status === 'succeeded'
                                                        ? 'green'
                                                        : run.status === 'failed'
                                                          ? 'red'
                                                          : run.status === 'running'
                                                            ? 'blue'
                                                            : 'orange'
                                                }
                                            >
                                                {run.status in RUN_STATUS_LABELS ? t(RUN_STATUS_LABELS[run.status as keyof typeof RUN_STATUS_LABELS]) : run.status}
                                            </Tag>
                                            <span className="font-semibold text-[14px] text-[var(--text-primary)]">
                                                {linked && run.stage === 'novel_adapt' ? t('stage.novelContinue') : runStageLabel(t, run)}
                                            </span>
                                            {run.model && <Tag size="small">{run.model}</Tag>}
                                            {run.retrieved_context && (
                                                <Button size="small" theme="light" onClick={() => setInspectRun(run)}>
                                                    {t('runs.context')}
                                                </Button>
                                            )}
                                            <span className="mf-num ml-auto text-[12px] text-[var(--text-muted)]">
                                                {run.created_at ? new Date(run.created_at).toLocaleString(i18n.language) : ''}
                                            </span>
                                        </div>
                                        {run.error && (
                                            <div className="rounded px-3 py-2 text-[13px] leading-[1.7] bg-[var(--status-danger-soft)] text-[var(--status-danger)]">
                                                {formatRunError(run.error)}
                                            </div>
                                        )}
                                    </li>
                                ))}
                            </ul>
                        )}
                    </Column>
                </TabPane>
            </Tabs>

            {projectId && episodeId && canContinueFromNovel && (
                <NovelContinuationDialog key={episodeId} projectId={projectId} episodeId={episodeId} visible={showNovelContinue} onClose={() => setShowNovelContinue(false)} />
            )}

            {/* CONTINUE MODAL */}
            <Modal
                title={t('continueDialog.title', { number: episode.label })}
                visible={showContinue}
                onCancel={() => setShowContinue(false)}
                footer={null}
                width={480}
            >
                <div className="space-y-4">
                    <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{continuePageArt()}</p>
                    <div>
                        <label className="block text-[13px] font-medium mb-1">{t('continueDialog.tone')}</label>
                        <Select
                            value={continueTone}
                            onChange={(v) => setContinueTone(String(v || 'main'))}
                            style={{ width: '100%' }}
                        >
                            <Select.Option value="main">{t('continueDialog.toneMain')}</Select.Option>
                            <Select.Option value="pit_resolve">{t('continueDialog.tonePitResolve')}</Select.Option>
                            <Select.Option value="climax">{t('continueDialog.toneClimax')}</Select.Option>
                            <Select.Option value="daily">{t('continueDialog.toneDaily')}</Select.Option>
                        </Select>
                    </div>
                    <div>
                        <label className="block text-[13px] font-medium mb-1">{t('continueDialog.instructions')}</label>
                        <TextArea
                            value={continueInstructions}
                            onChange={(v) => setContinueInstructions(v)}
                            placeholder={t('continueDialog.instructionsPlaceholder')}
                            rows={3}
                        />
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button theme="light" onClick={() => setShowContinue(false)}>{t('common:action.cancel')}</Button>
                        <Button
                            theme="solid"
                            icon={<IconForward />}
                            loading={continueMutation.isPending}
                            onClick={() => continueMutation.mutate()}
                        >
                            {t('continueDialog.start')}
                        </Button>
                    </div>
                </div>
            </Modal>

            {/* LLM CONTEXT INSPECTOR MODAL */}
            <Modal
                title={t('inspector.title')}
                visible={!!inspectRun}
                onCancel={() => setInspectRun(null)}
                footer={null}
                width={860}
            >
                {inspectRun?.retrieved_context && (
                    <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 text-[13px]">
                        {inspectRun.retrieved_context.story_bible?.main_plot && (
                            <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                                <div className="font-semibold text-[var(--text-primary)]">{t('inspector.mainPlot')}</div>
                                <div>{t('inspector.coreConflict')}{inspectRun.retrieved_context.story_bible.main_plot.core_conflict}</div>
                                <div>{t('inspector.currentArc')}{inspectRun.retrieved_context.story_bible.main_plot.current_arc}</div>
                                <div>{t('inspector.nextHook')}{inspectRun.retrieved_context.story_bible.main_plot.next_hook}</div>
                            </div>
                        )}
                        {inspectRun.retrieved_context.previous_bridge && (
                            <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                                <div className="font-semibold text-[var(--text-primary)]">
                                    {t('inspector.bridge', { number: inspectRun.retrieved_context.previous_bridge.episode_number })}
                                </div>
                                <div>{t('inspector.endingCliffhanger')}{inspectRun.retrieved_context.previous_bridge.ending_state?.cliffhanger}</div>
                                {inspectRun.retrieved_context.previous_bridge.closing_dialogue && (
                                    <div>
                                        {t('inspector.closingDialogue')}{inspectRun.retrieved_context.previous_bridge.closing_dialogue.join(' / ')}
                                    </div>
                                )}
                            </div>
                        )}
                        <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                            <div className="font-semibold text-[var(--text-primary)]">
                                {t('inspector.dossier', { count: inspectRun.retrieved_context.character_dossier?.length || 0 })}
                            </div>
                            {(inspectRun.retrieved_context.character_dossier || []).map((c, idx) => (
                                <div key={idx} className="border-b border-[var(--border-subtle)] py-1 last:border-b-0">
                                    <span className="font-semibold text-[var(--text-primary)]">{t('inspector.characterState', { name: c.name })}</span>{c.current_state || t('inspector.normalState')}
                                    {c.speech_samples && c.speech_samples.length > 0 && (
                                        <span className="text-[var(--accent)] ml-2">{t('inspector.speechSamples')}{c.speech_samples.join(' | ')}</span>
                                    )}
                                </div>
                            ))}
                        </div>
                        <div className="mf-well p-4 font-mono overflow-x-auto text-[var(--text-secondary)]">
                            <pre className="m-0 whitespace-pre-wrap">
                                {JSON.stringify(inspectRun.retrieved_context, null, 2)}
                            </pre>
                        </div>
                    </div>
                )}
            </Modal>

            {/* VISUAL PAGE-TO-ASSET CROP MODAL */}
            {episodeId && (
                <PageCropModal
                    visible={Boolean(cropPage)}
                    episodeId={episodeId}
                    page={cropPage}
                    assets={projectAssets?.items || []}
                    onClose={() => setCropPage(null)}
                    onCropped={() => {
                        queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
                        queryClient.invalidateQueries({ queryKey: ['project-assets-reader', projectId] })
                    }}
                />
            )}
        </div>
    )
}
