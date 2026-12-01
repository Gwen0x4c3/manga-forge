import EpisodeSourceTag from '@/components/EpisodeSourceTag'
import FinishedPageThumbnails from './FinishedPageThumbnails'
import { CONTINUE_PAGE_ART, describePageArt, getSourcePageArt } from '@/utils/renderArt'
import { useState, useEffect, useRef, type ReactNode } from 'react'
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

const STATUS_META: Record<string, { label: string; color: TagColor }> = {
    imported: { label: '已导入，待理解', color: 'grey' },
    understood: { label: '已理解剧情', color: 'grey' },
    scripted: { label: '已生成分镜', color: 'grey' },
    rendered: { label: '已生成原画', color: 'grey' },
    published: { label: '已排版成稿', color: 'grey' },
    draft: { label: '草稿', color: 'grey' },
    generating: { label: '生成中', color: 'amber' },
}

const RUN_STAGE_LABELS: Record<string, string> = {
    novel_adapt: '小说改编',
    google_flow: 'Google Flow 漫画视频',
    understand: '多模态剧情理解',
    script: '分镜剧本创作与审校',
    render: '角色一致原画渲染',
    layout: '漫画分格与气泡排版',
    writeback: '成稿记忆闭环回写',
    continue: '全流程自动续画',
}

const RUN_STATUS_LABELS: Record<string, string> = {
    queued: '排队中',
    running: '执行中',
    succeeded: '已完成',
    failed: '失败',
}

function runStageLabel(run: GenerationRun) {
    return isSampleRender(run) ? `第 ${run.params?.sample_page_number} 页试绘` : RUN_STAGE_LABELS[run.stage] || run.stage
}

function formatRunError(error?: string | null): string {
    if (!error) return ''
    if (error.includes('OPENAI_API_KEY') || error.includes('LLM 未配置')) {
        return '大模型未配置：请在 `.env` 中配置有效的 `OPENAI_API_KEY` 后重启服务。'
    }
    if (error.includes('OPENAI_BASE_URL')) {
        return '大模型网关地址配置有误：请检查 `.env` 中的 `OPENAI_BASE_URL`。'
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
const LAYOUT_LABELS: Record<string, string> = {
    splash: '整页特写',
    '2_cinematic': '双格宽银幕',
    '2_vertical': '上下双格对切',
    '3_panels': '上一下二的三格',
    '3_reaction_strip': '大格加反应条的三格',
    '3_vertical': '三段纵向叙事',
    '2x2': '标准四格',
    '4_manga_dynamic': '动态不对称四格',
    '5_panels': '五格蒙太奇',
    '6_panels': '三排双格',
    '7_panels': '三排七格',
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
    return (
        <div className="flex items-center gap-3 text-[13px] text-[var(--text-secondary)]">
            <Button size="small" theme="light" icon={<IconArrowLeft />} disabled={index >= total - 1} onClick={onNext}>
                下一页 (左翻)
            </Button>
            <span className="mf-num font-medium text-[var(--text-primary)]">
                RTL 跨页 {index + 1} / {Math.max(1, total)}
            </span>
            <span className="text-[12px] text-[var(--text-muted)]">(支持 ← / → 键翻页)</span>
            <Button size="small" theme="light" disabled={index <= 0} onClick={onPrev}>
                上一页 (右翻)
                <IconArrowRight />
            </Button>
        </div>
    )
}

export default function EpisodeDetail() {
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
            Toast.success('多模态剧情理解任务已启动')
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const renderMutation = useMutation({
        mutationFn: () => generationService.triggerRender({ episode_id: episodeId! }),
        onSuccess: () => {
            Toast.success('整页绘制任务已启动')
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const layoutMutation = useMutation({
        mutationFn: () => generationService.triggerLayout({ episode_id: episodeId! }),
        onSuccess: () => {
            Toast.success('漫画页面排版任务已启动')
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
            Toast.success('下一话全流程续画已启动')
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
                <EmptyNote>未找到该章节</EmptyNote>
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
    const statusInfo = STATUS_META[episode.status] || { label: episode.status, color: 'grey' as TagColor }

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
                { label: '沉浸条漫连读', value: 'scroll' },
                { label: '右开双页单行本 (RTL)', value: 'spread' },
                { label: '双栏网格预览', value: 'grid' },
                { label: '缩略图总览', value: 'thumbnails' },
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
                { label: '沉浸连读模式', value: 'scroll' },
                { label: '右开双页单行本 (RTL)', value: 'spread' },
                { label: '缩略网格模式', value: 'grid' },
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
                        下载 PDF
                    </Dropdown.Item>
                    <Dropdown.Item onClick={() => window.open(`/api/v1/generation/episodes/${episodeId}/export?format=cbz`, '_blank') }>
                        导出 CBZ
                    </Dropdown.Item>
                    <Dropdown.Item onClick={() => window.open(`/api/v1/generation/episodes/${episodeId}/export?format=webtoon`, '_blank') }>
                        导出长条漫
                    </Dropdown.Item>
                </Dropdown.Menu>
            }
        >
            <Button size="small" theme="light" icon={<IconDownload />}>导出</Button>
        </Dropdown>
    ) : null

    // Slim bar at the top of the canvas: reader mode on the left, spread nav or page count on the right
    const safeSpreadIndex = Math.min(spreadIndex, totalSpreads - 1)
    const canContinueAtReaderEnd = canContinueFromNovel && activeSpreadPageCount > 0
        && (currentTab === 'pages' || currentTab === 'layout')
    const readerEndAction = (
        <div className="flex w-full justify-center pt-4 pb-6">
            <Button theme="solid" icon={<IconForward />} onClick={() => setShowNovelContinue(true)}>按原著续画</Button>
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
                        <Button theme="solid" size="small" onClick={() => setShowNovelContinue(true)}>按原著续画</Button>
                    )}
                </div>
            ) : (
                <span className="mf-num whitespace-nowrap text-[12px] text-[var(--text-muted)]">{activeSpreadPageCount} 页</span>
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
                        返回项目工作台
                    </Button>
                    <h1 className="mf-title text-[20px] m-0 flex items-center gap-3 min-w-0 overflow-hidden whitespace-nowrap">
                        <span>{formatEpisodeLabel(episode.label, episode.number)}</span>
                        {episode.title && <span className="text-[var(--text-secondary)]">{episode.title}</span>}
                    </h1>
                    <Tag color={statusInfo.color}>{statusInfo.label}</Tag>
                    <EpisodeSourceTag source={episode.source} linked={linked} />
                </div>

                <div className="flex flex-wrap items-center gap-2 ml-auto">
                    <Button size="small" theme="borderless" onClick={() => setActiveTab('flow')}>漫画转视频</Button>
                    {episode.source === 'novel' && (
                        <Button size="small" theme="borderless" onClick={() => navigate(novelPlanUrl)}>{linked ? '原著续画方案' : '小说改编方案'}</Button>
                    )}
                    {linked && sourceSeriesId && <Link to={originalUrl} className="mf-link text-[13px]">查看本话原著</Link>}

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
                            {activeStages.has('understand') ? '正在理解本话...' : summaryMemory ? '重新理解本话' : '执行多模态理解'}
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
                                    title: '确认整页绘制',
                                    content: describePageArt(storyboardMemory.content as unknown as Storyboard),
                                    okText: '开始绘制',
                                    onOk: () => renderMutation.mutateAsync(),
                                })
                            }}
                        >
                            {activeStages.has('render') ? '整页绘制中…' : episode.source === 'novel' && typeof novelPlanId === 'string' && !studioImages.length ? '预览并确认绘制' : '整页绘制'}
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
                            {activeStages.has('layout') ? '排版中…' : '排字出稿'}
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
                                导出 PDF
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
                        进入漫画编辑器
                    </Button>
                    {canContinueFromNovel && !canContinueAtReaderEnd && (
                        <Button
                            size="small"
                            theme={continueIsPrimary ? 'solid' : 'light'}
                            icon={<IconForward />}
                            onClick={() => setShowNovelContinue(true)}
                        >
                            按原著续画
                        </Button>
                    )}
                    {canContinue && (
                        <Button size="small" theme={continueIsPrimary && !canContinueFromNovel ? 'solid' : 'light'} onClick={() => setShowContinue(true)}>自由续画</Button>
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
                                正在执行：{activeRuns.map(runStageLabel).join(' / ')}
                            </span>
                        </div>
                        {understandRun && (
                            <span className="mf-num text-[var(--text-secondary)]">并发 x{uConc}</span>
                        )}
                        {understandRun && (
                            <span className="flex items-center gap-2 text-[var(--text-secondary)]">
                                <span>{uProg.label || '多模态理解进行中...'}</span>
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
                        最近一次任务失败：{runStageLabel(latestRun)}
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
                    <TabPane tab={`成稿阅读 (${layoutResult?.pages?.length || 0} 页)`} itemKey="layout">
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
                                            alt={`第 ${page.page_number} 页`}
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
                                                            alt={`第 ${leftP.page_number} 页`}
                                                            className="w-full max-h-[calc(100vh-220px)] object-contain block"
                                                        />
                                                    ) : (
                                                        <span className="text-[12px] text-[var(--text-muted)] py-24">本话完</span>
                                                    )}
                                                </div>
                                                <div className="mf-paper-sheet rounded overflow-hidden flex flex-col items-center justify-center p-1">
                                                    {rightP && (
                                                        <img
                                                            src={storageFileUrl(rightP.image_path)}
                                                            alt={`第 ${rightP.page_number} 页`}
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
                                                <span className="mf-num font-medium text-[var(--text-primary)]">第 {page.page_number} 页</span>
                                                <Tag size="small">{page.layout}</Tag>
                                            </div>
                                            <div className="mf-paper-sheet rounded overflow-hidden">
                                                <Image
                                                    src={storageFileUrl(page.image_path)}
                                                    alt={`Page ${page.page_number}`}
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
                <TabPane tab={`原作画面 (${pages?.length || 0})`} itemKey="pages">
                    <div className="flex h-full min-h-0 flex-col">
                    {readerBar}
                    {pagesLoading ? (
                        <Canvas className="flex justify-center"><SkeletonPages count={3} /></Canvas>
                    ) : !pages || pages.length === 0 ? (
                        <EmptyNote>
                            {episode.source === 'generated' ? '本话为 AI 续画章节，请查看「分镜脚本」「绘制原画」或「成稿阅读」标签页' : episode.source === 'novel' ? `${linked ? '原著续画' : '小说改编'}内容可在分镜脚本、绘制原画和成稿阅读中查看。` : '暂未上传漫画页面'}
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
                                                    alt={`第 ${page.page_index + 1} 页`}
                                                    width="100%"
                                                    className="w-full mf-manga-img"
                                                    imgStyle={{ width: '100%', height: 'auto', display: 'block' }}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                                                <span className="mf-num">第 {page.page_index + 1} 页</span>
                                                <Button
                                                    size="small"
                                                    theme="borderless"
                                                    icon={<IconImage />}
                                                    onClick={() => setCropPage(page)}
                                                >
                                                    框选裁图入资产库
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
                                                                    alt={`第 ${pg.page_index + 1} 页`}
                                                                    className="w-full max-h-[calc(100vh-220px)] object-contain block"
                                                                />
                                                                <div className="flex items-center justify-between px-3 py-1 text-[12px] text-[var(--text-secondary)]">
                                                                    <span className="mf-num">第 {pg.page_index + 1} 页</span>
                                                                    <Button
                                                                        size="small"
                                                                        theme="borderless"
                                                                        icon={<IconImage />}
                                                                        onClick={() => setCropPage(pg)}
                                                                    >
                                                                        框选裁图
                                                                    </Button>
                                                                </div>
                                                            </>
                                                        ) : (
                                                            <div className="flex-1 flex items-center justify-center text-[12px] text-[var(--text-muted)] py-24">
                                                                空白页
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
                                                    alt={`Page ${page.page_index + 1}`}
                                                    className="mf-manga-thumb"
                                                    imgStyle={{ maxWidth: '100%', maxHeight: '100%', width: 'auto', height: 'auto', objectFit: 'contain' }}
                                                />
                                            </div>
                                            <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)] px-1">
                                                <span className="mf-num">第 {page.page_index + 1} 页</span>
                                                <Button
                                                    size="small"
                                                    theme="borderless"
                                                    onClick={() => setCropPage(page)}
                                                >
                                                    裁图
                                                </Button>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            <p className="m-0 text-[12px] text-[var(--text-secondary)]">
                                提示：点击任意页下方的「框选裁图入库」可直接从原作截取角色/道具参考图
                            </p>
                            {canContinueAtReaderEnd && readerMode !== 'spread' && readerEndAction}
                        </Canvas>
                    )}
                    </div>
                </TabPane>

                {/* EPISODE INTELLIGENCE: SUMMARY + MAIN PLOT + ENDING BRIDGE + EVENTS + STATE CHANGES */}
                <TabPane tab="漫画转视频" itemKey="flow">
                    {currentTab === 'flow' && <EpisodeFlowVideo key={episode.id} episodeId={episode.id} />}
                </TabPane>
                <TabPane tab="剧情与主线解析" itemKey="summary">
                    <Column>
                        {memoriesLoading ? (
                            <SkeletonLines count={6} />
                        ) : !summaryMemory ? (
                            <EmptyNote>尚未生成剧情解析。请点击右上角「执行多模态理解」。</EmptyNote>
                        ) : (
                            <div className="space-y-6">
                                <section className="mf-well p-4 space-y-2">
                                    <SectionHead>本话梗概</SectionHead>
                                    <p className="m-0 text-[14px] text-[var(--text-primary)] leading-[1.7]">
                                        {String(understanding.summary || '')}
                                    </p>
                                </section>

                                {(mainPlot.core_conflict || mainPlot.arc_progress || Boolean(endingState.cliffhanger)) && (
                                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                                        <section className="space-y-3 border-b border-[var(--border)] pb-6 md:pb-0 md:border-b-0">
                                            <SectionHead>本话主线推进</SectionHead>
                                            <dl className={DL}>
                                                {mainPlot.current_arc && (
                                                    <>
                                                        <dt>所属篇章</dt>
                                                        <dd>{mainPlot.current_arc}</dd>
                                                    </>
                                                )}
                                                {mainPlot.arc_progress && (
                                                    <>
                                                        <dt>关键进展</dt>
                                                        <dd className="leading-[1.7]">{mainPlot.arc_progress}</dd>
                                                    </>
                                                )}
                                                {mainPlot.next_hook && (
                                                    <>
                                                        <dt>下话钩子</dt>
                                                        <dd className="leading-[1.7] text-[var(--accent)]">{mainPlot.next_hook}</dd>
                                                    </>
                                                )}
                                            </dl>
                                        </section>

                                        <section className="space-y-3">
                                            <SectionHead>结尾现场桥接 (Ending Bridge)</SectionHead>
                                            <dl className={DL}>
                                                {Boolean(endingState.location) && (
                                                    <>
                                                        <dt>落幕地点</dt>
                                                        <dd>{String(endingState.location)}</dd>
                                                    </>
                                                )}
                                                {Array.isArray(endingState.active_characters) && endingState.active_characters.length > 0 && (
                                                    <>
                                                        <dt>在场人物</dt>
                                                        <dd>{(endingState.active_characters as string[]).join('、')}</dd>
                                                    </>
                                                )}
                                                {Boolean(endingState.cliffhanger) && (
                                                    <>
                                                        <dt>定格悬念</dt>
                                                        <dd className="leading-[1.7]">{String(endingState.cliffhanger)}</dd>
                                                    </>
                                                )}
                                            </dl>
                                        </section>
                                    </div>
                                )}

                                {understandingEvents.length > 0 && (
                                    <section className="space-y-3">
                                        <SectionHead>关键剧情时间线 ({understandingEvents.length})</SectionHead>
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
                                                                场景：{String(event.location)}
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
                                        <SectionHead>人物与物品状态变更 ({understandingChanges.length})</SectionHead>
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
                                                        <dt>变更前</dt>
                                                        <dd className="text-[var(--text-secondary)]">{String(change.before || '初始')}</dd>
                                                        <dt>变更后</dt>
                                                        <dd className="font-semibold">{String(change.after || '')}</dd>
                                                        {Boolean(change.reason) && (
                                                            <>
                                                                <dt>原因</dt>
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
                                        <SectionHead>本话揭示的世界观细节</SectionHead>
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
                <TabPane tab={`登场人物与资产 (${understandingCharacters.length + newAssetsDiscovered.length})`} itemKey="characters">
                    <Column>
                        <div className="space-y-6">
                            <section className="space-y-3">
                                <SectionHead>登场人物识别记录</SectionHead>
                                {memoriesLoading ? (
                                    <SkeletonLines count={4} />
                                ) : understandingCharacters.length === 0 ? (
                                    <EmptyNote>暂无人物识别记录</EmptyNote>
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
                                                            已关联资产库
                                                        </Tag>
                                                    ) : (
                                                        <Tag size="small" color="orange">
                                                            本话新面孔
                                                        </Tag>
                                                    )}
                                                </div>
                                                <dl className={DL}>
                                                    {Boolean(c.appearance) && (
                                                        <>
                                                            <dt>外貌服饰</dt>
                                                            <dd className="text-[var(--text-secondary)] leading-[1.7]">{String(c.appearance)}</dd>
                                                        </>
                                                    )}
                                                    {Boolean(c.speech_style) && (
                                                        <>
                                                            <dt>说话语气</dt>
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
                                    <SectionHead>本话新发现物品 / 场景 / 角色资产</SectionHead>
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
                <TabPane tab="逐页台词转录" itemKey="dialogue">
                    <Column>
                        {!ocrMemory ? (
                            <EmptyNote>暂无对白转录</EmptyNote>
                        ) : (
                            <div className="space-y-0">
                                {memoriesLoading ? (
                                    <SkeletonLines count={4} />
                                ) : Array.isArray((ocrMemory.content as Record<string, unknown>)?.pages) ? (
                                    ((ocrMemory.content as Record<string, unknown>).pages as Array<Record<string, unknown>>).map(
                                        (page, i) => (
                                            <section key={i} className="py-4 border-b border-[var(--border)] space-y-2 last:border-b-0">
                                                <SectionHead>
                                                    <span className="mf-num">第 {String(page.page_number || i + 1)} 页</span>
                                                </SectionHead>
                                                {Array.isArray(page.lines) &&
                                                    (page.lines as Array<Record<string, unknown>>).map((line, j) => (
                                                        <div key={j} className="flex items-start gap-2 text-[14px] leading-[1.7]">
                                                            <Tag
                                                                size="small"
                                                                color={line.line_type === 'narration' ? 'grey' : 'blue'}
                                                            >
                                                                {String(line.speaker || line.line_type || '旁白')}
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
                <TabPane tab="分镜脚本与审校" itemKey="storyboard">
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
                                            <SectionHead>连续性编辑审校报告</SectionHead>
                                            <Tag color={overall === 'pass' ? 'green' : overall === 'warning' ? 'orange' : 'red'}>
                                                {overall} ({issues.length} 条建议)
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
                                <EmptyNote>尚未生成分镜脚本。可前往「进入漫画编辑器」生成或编辑分镜。</EmptyNote>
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
                                            在编辑器中修改分镜
                                        </Button>
                                    </div>
                                    <Collapse>
                                        {Array.isArray((storyboardMemory.content as Record<string, unknown>)?.pages) &&
                                            ((storyboardMemory.content as Record<string, unknown>).pages as Array<Record<string, unknown>>).map(
                                                (page, i) => (
                                                    <Collapse.Panel
                                                        header={`第 ${page.page_number || i + 1} 页，布局 ${LAYOUT_LABELS[String(page.layout || '2x2')] || String(page.layout || '2x2')}`}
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
                                                                            分格 {String(panel.panel_id || j + 1)}，景别 {String(panel.camera || 'medium')}
                                                                        </div>
                                                                        <div className="text-[13px] text-[var(--text-secondary)] leading-[1.7]">{String(panel.scene || '')}</div>
                                                                        {Array.isArray(panel.source_refs) && sourceSeriesId && (
                                                                            <NovelSourceLinks projectId={sourceSeriesId} sources={panel.source_refs as NovelSourceRange[]} />
                                                                        )}
                                                                        {Array.isArray(panel.dialogue) &&
                                                                            (panel.dialogue as Array<Record<string, unknown>>).map((d, k) => (
                                                                                <div key={k} className="text-[13px] text-[var(--text-primary)] leading-[1.7]">
                                                                                    <Tag size="small" color="blue">
                                                                                        {String(d.speaker || '旁白')}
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
                <TabPane tab="绘制原画" itemKey="generated">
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
                            <EmptyNote>暂无绘制原画</EmptyNote>
                        ) : (
                            <div className="space-y-8">
                                {rawPages.size > 0 && (
                                    <section className="space-y-3">
                                        <SectionHead>未排字的整页原画（{rawPages.size} 张）</SectionHead>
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
                                    <SectionHead>画格图（{studioImages.length} 格）</SectionHead>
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
                                                        <span className="font-medium text-[var(--text-primary)]">Panel {img.panel_id || '-'}</span>
                                                        <span className="text-[var(--text-secondary)]">
                                                            {sourcePage ? `裁自${sourcePage.label}` : '单格原画'}
                                                        </span>
                                                        {refs.length > 0 && <Tag size="small" color="green">参考 {refs.join(', ')}</Tag>}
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
                <TabPane tab={`任务日志与上下文透视 (${runsData?.items?.length || 0})`} itemKey="runs">
                    <Column>
                        {runsLoading ? (
                            <SkeletonLines count={5} />
                        ) : !runsData?.items || runsData.items.length === 0 ? (
                            <EmptyNote>暂无执行记录</EmptyNote>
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
                                                {RUN_STATUS_LABELS[run.status] || run.status}
                                            </Tag>
                                            <span className="font-semibold text-[14px] text-[var(--text-primary)]">
                                                {linked && run.stage === 'novel_adapt' ? '原著续画' : runStageLabel(run)}
                                            </span>
                                            {run.model && <Tag size="small">{run.model}</Tag>}
                                            {run.retrieved_context && (
                                                <Button size="small" theme="light" onClick={() => setInspectRun(run)}>
                                                    查看传入 LLM 的完整上下文
                                                </Button>
                                            )}
                                            <span className="mf-num ml-auto text-[12px] text-[var(--text-muted)]">
                                                {run.created_at ? new Date(run.created_at).toLocaleString() : ''}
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
                title={`从第 ${episode.label} 话向后续画新章节`}
                visible={showContinue}
                onCancel={() => setShowContinue(false)}
                footer={null}
                width={480}
            >
                <div className="space-y-4">
                    <p className="m-0 text-[14px] leading-[1.7] text-[var(--text-secondary)]">{CONTINUE_PAGE_ART}</p>
                    <div>
                        <label className="block text-[13px] font-medium mb-1">叙事模式</label>
                        <Select
                            value={continueTone}
                            onChange={(v) => setContinueTone(String(v || 'main'))}
                            style={{ width: '100%' }}
                        >
                            <Select.Option value="main">主线推进</Select.Option>
                            <Select.Option value="pit_resolve">伏笔揭秘与回收</Select.Option>
                            <Select.Option value="climax">高潮冲突</Select.Option>
                            <Select.Option value="daily">日常羁绊</Select.Option>
                        </Select>
                    </div>
                    <div>
                        <label className="block text-[13px] font-medium mb-1">导演附加指令（可选）</label>
                        <TextArea
                            value={continueInstructions}
                            onChange={(v) => setContinueInstructions(v)}
                            placeholder="输入本话希望发生的具体事件或人物互动…"
                            rows={3}
                        />
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button theme="light" onClick={() => setShowContinue(false)}>取消</Button>
                        <Button
                            theme="solid"
                            icon={<IconForward />}
                            loading={continueMutation.isPending}
                            onClick={() => continueMutation.mutate()}
                        >
                            启动下一话创作
                        </Button>
                    </div>
                </div>
            </Modal>

            {/* LLM CONTEXT INSPECTOR MODAL */}
            <Modal
                title="LLM 续画上下文载荷透视 (Retrieved Continuity Context)"
                visible={!!inspectRun}
                onCancel={() => setInspectRun(null)}
                footer={null}
                width={860}
            >
                {inspectRun?.retrieved_context && (
                    <div className="space-y-4 max-h-[70vh] overflow-y-auto pr-1 text-[13px]">
                        {inspectRun.retrieved_context.story_bible?.main_plot && (
                            <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                                <div className="font-semibold text-[var(--text-primary)]">1. 主线脉络 (Main Plot)</div>
                                <div>核心矛盾：{inspectRun.retrieved_context.story_bible.main_plot.core_conflict}</div>
                                <div>当前篇章：{inspectRun.retrieved_context.story_bible.main_plot.current_arc}</div>
                                <div>下话钩子：{inspectRun.retrieved_context.story_bible.main_plot.next_hook}</div>
                            </div>
                        )}
                        {inspectRun.retrieved_context.previous_bridge && (
                            <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                                <div className="font-semibold text-[var(--text-primary)]">
                                    2. 上一话结尾无缝桥接 (第 {inspectRun.retrieved_context.previous_bridge.episode_number} 话)
                                </div>
                                <div>结尾悬念：{inspectRun.retrieved_context.previous_bridge.ending_state?.cliffhanger}</div>
                                {inspectRun.retrieved_context.previous_bridge.closing_dialogue && (
                                    <div>
                                        末尾台词：{inspectRun.retrieved_context.previous_bridge.closing_dialogue.join(' / ')}
                                    </div>
                                )}
                            </div>
                        )}
                        <div className="mf-well p-4 space-y-1 text-[var(--text-secondary)]">
                            <div className="font-semibold text-[var(--text-primary)]">
                                3. 角色累积状态与原声样本 ({inspectRun.retrieved_context.character_dossier?.length || 0} 人)
                            </div>
                            {(inspectRun.retrieved_context.character_dossier || []).map((c, idx) => (
                                <div key={idx} className="border-b border-[var(--border-subtle)] py-1 last:border-b-0">
                                    <span className="font-semibold text-[var(--text-primary)]">{c.name}</span>：{c.current_state || '常规状态'}
                                    {c.speech_samples && c.speech_samples.length > 0 && (
                                        <span className="text-[var(--accent)] ml-2">台词样本：{c.speech_samples.join(' | ')}</span>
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
