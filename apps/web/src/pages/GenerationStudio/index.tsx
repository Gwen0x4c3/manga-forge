import { CONTINUE_PAGE_ART, describePageArt, getSourcePageArt } from '@/utils/renderArt'
import NovelOutputLanguage from '@/components/NovelOutputLanguage'
import { novelService } from '@/services/novel'
import { defaultNovelLanguage, normalizeNovelLanguage, novelLanguageLabel } from '@/utils/novelLanguage'
import NovelSourceLinks from '@/components/NovelSourceLinks'
import { useState, useEffect, useRef, useMemo } from 'react'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Spin,
    Empty,
    Button,
    Select,
    TextArea,
    Toast,
    Input,
    Image,
    Modal,
} from '@douyinfe/semi-ui'
import { IconForward, IconArrowLeft, IconSearch, IconBolt, IconRefresh } from '@douyinfe/semi-icons'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
    assetService,
    episodeService,
    generationService,
    memoryService,
    pitService,
    projectService,
    storageFileUrl,
} from '@/services/project'
import type {
    GenerationRun,
    GeneratedImage,
    ComposedPage,
    Storyboard,
    StoryboardPage,
    GenerationContext,
} from '@/services/project'
import { formatEpisodeLabel } from '@/utils/episode'
import BubbleCanvasEditor from '@/components/BubbleCanvasEditor'
import NovelPageProgress from './NovelPageProgress'
import PageRenderProgress from './PageRenderProgress'
import { ReviewForm } from '../NovelStudio/StoryboardReview'

const LAYOUT_OPTIONS = [
    { value: 'splash', label: 'Splash 单幅整页特写 (1格)' },
    { value: '2_cinematic', label: '双格宽银幕分镜 (2格)' },
    { value: '2_vertical', label: '上下双格对切 (2格)' },
    { value: '3_panels', label: '经典上1下2日漫分格 (3格)' },
    { value: '3_reaction_strip', label: '大格、窄反应格、收束格 (3格)' },
    { value: '3_vertical', label: '三段纵向叙事 (3格)' },
    { value: '2x2', label: '标准四格分镜 (4格)' },
    { value: '4_manga_dynamic', label: '动态不对称四格 (4格)' },
    { value: '5_panels', label: '快节奏五格蒙太奇 (5格)' },
    { value: '6_panels', label: '三排双格分镜 (6格)' },
    { value: '7_panels', label: '三排七格分镜 (7格)' },
]

export default function GenerationStudio() {
    const { projectId, episodeId } = useParams<{ projectId: string; episodeId: string }>()
    const navigate = useNavigate()
    const queryClient = useQueryClient()

    const [tone, setTone] = useState('main')
    const [contextProfile, setContextProfile] = useState<'quality' | 'balanced' | 'cost'>('quality')
    const [customInstructions, setCustomInstructions] = useState('')
    const [search, setSearch] = useSearchParams()
    const requestedStep = Number(search.get('step'))
    const selectedPage = Number(search.get('page')) || undefined
    const selectPage = (page: number) => {
        if (page !== selectedPage) setSearch(prev => {
            const next = new URLSearchParams(prev)
            next.set('page', String(page))
            return next
        }, { replace: true, preventScrollReset: true })
    }

    const [imageBackend, setImageBackend] = useState<string | undefined>(undefined)
    const [imageModel, setImageModel] = useState<string | undefined>(undefined)
    const [imageSize, setImageSize] = useState<string>('1024x1024')

    const [editedStoryboard, setEditedStoryboard] = useState<Storyboard | null>(null)
    const [writingMode, setWritingMode] = useState<'horizontal' | 'vertical'>('vertical')
    const [bubbleDirty, setBubbleDirty] = useState(false)
    const [showLettering, setShowLettering] = useState(false)
    const [letteringLanguage, setLetteringLanguage] = useState(defaultNovelLanguage)
    const targetLanguage = normalizeNovelLanguage(letteringLanguage)


    // Single-panel rerender modal state
    const [rerenderPanelId, setRerenderPanelId] = useState<string | null>(null)
    const [rerenderPrompt, setRerenderPrompt] = useState('')
    const [rerenderNegPrompt, setRerenderNegPrompt] = useState('')
    const [rerenderRefIds, setRerenderRefIds] = useState<string[]>([])
    const [rerenderSize, setRerenderSize] = useState('1024x1024')
    const [rerenderBackend, setRerenderBackend] = useState<string | undefined>(undefined)

    const [showContextModal, setShowContextModal] = useState(false)
    const [previewContext, setPreviewContext] = useState<GenerationContext | null>(null)
    const [contextLoading, setContextLoading] = useState(false)

    const prevActiveRunsRef = useRef(0)

    const { data: episode, isLoading: episodeLoading } = useQuery({
        queryKey: ['episode', episodeId],
        queryFn: () => episodeService.get(episodeId!),
        enabled: !!episodeId,
    })

    const { data: memories } = useQuery({
        queryKey: ['episode-memories', episodeId],
        queryFn: () => episodeService.getMemories(episodeId!),
        enabled: !!episodeId,
    })

    const { data: runs, isError: runsError } = useQuery({
        queryKey: ['generation-runs', episodeId],
        queryFn: () => generationService.listEpisodeRuns(episodeId!),
        enabled: !!episodeId,
        refetchInterval: (query) => {
            const items = query.state.data?.items || []
            const anyActive = items.some((r: GenerationRun) => r.status === 'queued' || r.status === 'running')
            return anyActive ? 2500 : false
        },
    })

    const { data: generatedImagesData } = useQuery({
        queryKey: ['generated-images', episodeId, 'all'],
        queryFn: () => generationService.getGeneratedImages(episodeId!, true),
        enabled: !!episodeId,
        refetchInterval: runs?.items.some(r => r.stage === 'render' && (r.status === 'queued' || r.status === 'running')) ? 3000 : false,
    })

    const { data: layoutResult } = useQuery({
        queryKey: ['layout-result', episodeId],
        queryFn: () => generationService.getLayoutResult(episodeId!),
        enabled: !!episodeId,
    })

    const { data: projectAssets } = useQuery({
        queryKey: ['project-assets-studio', projectId],
        queryFn: () => assetService.list(projectId!, undefined, { page: 1, page_size: 100 }),
        enabled: !!projectId,
    })

    const { data: openPitsData } = useQuery({
        queryKey: ['project-open-pits-studio', projectId],
        queryFn: () => pitService.list(projectId!, 'open', { page: 1, page_size: 30 }),
        enabled: !!projectId,
    })

    const lettering = useMutation({
        mutationFn: (language: string) => novelService.lettering(episodeId!, language),
        onSuccess: async ({ output_language, layout }) => {
            if (layout) {
                queryClient.setQueryData(['layout-result', episodeId], layout)
                const mode = layout.pages[0]?.writing_mode
                if (mode === 'horizontal' || mode === 'vertical') setWritingMode(mode)
            }
            await Promise.all([
                queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] }),
                queryClient.invalidateQueries({ queryKey: ['episode', episodeId] }),
                queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] }),
                queryClient.invalidateQueries({ queryKey: ['layout-result', episodeId] }),
            ])
            setShowLettering(false)
            Toast.success(`成稿语言已改为${novelLanguageLabel(output_language)}`)
        },
    })

    const storyboardMemories = memories?.filter((m) => m.type === 'storyboard_json') || []
    const storyboardMemory = storyboardMemories[storyboardMemories.length - 1]
    const serverStoryboard = useMemo(
        () => (storyboardMemory?.content ? structuredClone(storyboardMemory.content as unknown as Storyboard) : null),
        [storyboardMemory],
    )
    const draftStoryboard = editedStoryboard ?? serverStoryboard
    const boardLanguage = draftStoryboard?.output_language || draftStoryboard?.novel_visual_profile?.output_language
    const { data: novelProject } = useQuery({
        queryKey: ['project', projectId],
        queryFn: () => projectService.get(projectId!),
        enabled: Boolean(projectId && episode?.source === 'novel' && draftStoryboard && !boardLanguage),
    })
    const currentOutputLanguage = boardLanguage || (novelProject?.language === 'zh'
        ? defaultNovelLanguage : novelProject?.language)

    const storyboardDirty = editedStoryboard !== null
    const setDraftStoryboard = (sb: Storyboard) => setEditedStoryboard(sb)

    // Auto-invalidate dependent queries when background tasks run or complete (external queryClient sync only)
    useEffect(() => {
        const items = runs?.items || []
        const activeList = items.filter((r) => r.status === 'queued' || r.status === 'running')

        if (activeList.length > 0) {
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['generated-images', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['layout-result', episodeId] })
        } else if (prevActiveRunsRef.current > 0 && activeList.length === 0) {
            queryClient.invalidateQueries({ queryKey: ['episode', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['generated-images', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['layout-result', episodeId] })
        }
        prevActiveRunsRef.current = activeList.length
    }, [runs, episodeId, queryClient])

    const computedStep = useMemo(() => {
        const activeList = (runs?.items || []).filter((r) => r.status === 'queued' || r.status === 'running')
        const stages = new Set(activeList.map((r) => r.stage))
        if (stages.has('writeback') || stages.has('layout')) return 3
        if (stages.has('render')) return 2
        if (stages.has('script')) return 0
        if ((layoutResult?.pages || []).length > 0 || episode?.status === 'published') return 3
        if ((generatedImagesData?.items || []).length > 0 || episode?.status === 'rendered') return 2
        if (storyboardMemory || episode?.status === 'scripted') return 1
        return 0
    }, [runs, layoutResult, generatedImagesData, storyboardMemory, episode])

    const activeStep = [1, 2, 3, 4].includes(requestedStep) ? requestedStep - 1 : computedStep
    const setActiveStep = (step: number | null, replace = false) => {
        setSearch(prev => {
            const next = new URLSearchParams(prev)
            if (step === null) next.delete('step')
            else next.set('step', String(step + 1))
            return next
        }, { replace })
    }

    const baseEpNumber = Math.max(0.01, (episode?.number || 2) - 0.01)

    const loadContextPreview = async (overrideProfile?: 'quality' | 'balanced' | 'cost') => {
        if (!projectId || !episode) return
        const targetProfile = overrideProfile || contextProfile
        setShowContextModal(true)
        setContextLoading(true)
        try {
            const ctx = await memoryService.getGenerationContext(projectId, episode.branch_id, baseEpNumber, {
                custom_instructions: customInstructions || undefined,
                context_profile: targetProfile,
            })
            setPreviewContext(ctx)
        } finally {
            setContextLoading(false)
        }
    }

    const scriptMutation = useMutation({
        mutationFn: () =>
            generationService.triggerScriptGeneration({
                episode_id: episodeId!,
                branch_id: episode?.branch_id || '',
                base_episode_number: Math.floor((episode?.number || 2) - 0.01),
                tone,
                custom_instructions: customInstructions || undefined,
                context_profile: contextProfile,
            }),
        onSuccess: () => {
            setEditedStoryboard(null)
            setActiveStep(null, true)
            Toast.success('分镜脚本生成与一致性审校已启动')
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const saveStoryboardMutation = useMutation({
        mutationFn: (sb: Storyboard) => generationService.updateStoryboard(episodeId!, sb),
        onSuccess: () => {
            setEditedStoryboard(null)
            queryClient.invalidateQueries({ queryKey: ['episode-memories', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['episode', episodeId] })
            Toast.success('分镜脚本修改已保存')
        },
        onError: () => {},
    })

    const renderMutation = useMutation({
        mutationFn: async () => {
            if (storyboardDirty && draftStoryboard) {
                await generationService.updateStoryboard(episodeId!, draftStoryboard)
                setEditedStoryboard(null)
            }
            return generationService.triggerRender({
                episode_id: episodeId!,
                image_backend: imageBackend || undefined,
                image_model: imageModel || undefined,
                image_size: imageSize,
            })
        },
        onSuccess: () => {
            Toast.success('整页绘制任务已启动')
            setActiveStep(2, true)
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const layoutMutation = useMutation({
        mutationFn: async (overrideMode?: 'horizontal' | 'vertical') => {
            if (storyboardDirty && draftStoryboard) {
                await generationService.updateStoryboard(episodeId!, draftStoryboard)
                setEditedStoryboard(null)
            }
            return generationService.triggerLayout({
                episode_id: episodeId!,
                writing_mode: overrideMode || writingMode,
                sync: true,
            })
        },
        onSuccess: () => {
            Toast.success('漫画页排版完成')
            setActiveStep(3, true)
            queryClient.invalidateQueries({ queryKey: ['layout-result', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['episode', episodeId] })
        },
        onError: () => {},
    })

    const rerenderPanelMutation = useMutation({
        mutationFn: async () => {
            if (!rerenderPanelId) throw new Error('No panel selected')
            return generationService.rerenderPanel(episodeId!, rerenderPanelId, {
                prompt: rerenderPrompt || undefined,
                negative_prompt: rerenderNegPrompt || undefined,
                reference_asset_ids: rerenderRefIds.length > 0 ? rerenderRefIds : undefined,
                image_backend: rerenderBackend || imageBackend || undefined,
                image_model: imageModel || undefined,
                image_size: rerenderSize,
            })
        },
        onSuccess: () => {
            Toast.success(`Panel ${rerenderPanelId} 单格重绘完成，已自动保留历史候选版本`)
            setRerenderPanelId(null)
            queryClient.invalidateQueries({ queryKey: ['generated-images', episodeId] })
            queryClient.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
        },
        onError: () => {},
    })

    const selectCandidateMutation = useMutation({
        mutationFn: ({ panelId, imageId }: { panelId: string; imageId: string }) =>
            generationService.selectPanelCandidate(episodeId!, panelId, imageId),
        onSuccess: () => {
            Toast.success('已切换该分格的生效候选原画')
            queryClient.invalidateQueries({ queryKey: ['generated-images', episodeId] })
        },
        onError: () => {},
    })

    const continueMutation = useMutation({
        mutationFn: () =>
            generationService.triggerContinue({
                project_id: projectId!,
                branch_id: episode?.branch_id || '',
                base_episode_number: episode?.number || 1,
            }),
        onSuccess: (data) => {
            Toast.success('下一话全流程续画已启动')
            navigate(`/projects/${projectId}/episodes/${data.episode_id}/generate`)
        },
        onError: () => {},
    })

    const candidatesByPanel = useMemo(() => {
        const items = generatedImagesData?.items || []
        const map = new Map<string, GeneratedImage[]>()
        for (const img of items) {
            const key = img.panel_id || img.id
            const arr = map.get(key) || []
            arr.push(img)
            map.set(key, arr)
        }
        return map
    }, [generatedImagesData])
    const generatedImages: GeneratedImage[] = useMemo(() => {
        const active: GeneratedImage[] = []
        candidatesByPanel.forEach((list) => {
            const picked = list.find((i) => Boolean(i.meta?.selected)) || list[list.length - 1]
            if (picked) active.push(picked)
        })
        return active
    }, [candidatesByPanel])

    if (episodeLoading) {
        return (
            <div className="py-20 flex justify-center">
                <Spin size="large" />
            </div>
        )
    }
    if (!episode) return <Empty description="章节不存在" />

    const runList = runs?.items || []
    const activeRuns = runList.filter((r) => r.status === 'queued' || r.status === 'running')
    const isNovelRunning = activeRuns.some((r) => r.stage === 'novel_adapt')
    const savedDraft = memories?.find(m => m.type === 'novel_script_draft')?.content.pages
    const progressPages = serverStoryboard?.pages ?? (Array.isArray(savedDraft) ? savedDraft as StoryboardPage[] : [])
    const novelRun = runList.find(r => r.stage === 'novel_adapt')
    const novelPlanId = novelRun?.params?.plan_id
    const planIndex = novelRun?.params?.index
    const novelPlanUrl = `/projects/${projectId}/novel?tab=plan${typeof novelPlanId === 'string' ? `&plan=${encodeURIComponent(novelPlanId)}` : ''}`
    const previewPage = progressPages.find(page => page.page_number === selectedPage) ?? progressPages[0]
    const firstNovelRender = episode.source === 'novel' && generatedImages.length === 0 && typeof novelPlanId === 'string'
    const isScriptRunning = activeRuns.some((r) => r.stage === 'script')
    const isRenderRunning = activeRuns.some(r => r.stage === 'render' || r.stage === 'novel_adapt' && r.params?.render === true)
    const isLayoutRunning = isNovelRunning || activeRuns.some((r) => r.stage === 'layout' || r.stage === 'writeback')
    const renderingParent = activeRuns.find(r => r.stage === 'novel_adapt' && r.params?.render === true)
    const pageRender = runList.find(r => r.stage === 'render' && !r.params?.panel_id &&
        (!renderingParent || r.params?.novel_parent_run_id === renderingParent.id))
    const showPageRenderProgress = episode.source === 'novel' && (
        pageRender?.status === 'running' || pageRender?.status === 'queued' || renderingParent?.params?.phase === 'render' ||
        activeStep === 2 && !!pageRender && !activeRuns.some(r => r.stage === 'render' && r.params?.panel_id))

    const composedPages: ComposedPage[] = layoutResult?.pages || []

    const studioAssets = projectAssets?.items || []
    const characterChips = studioAssets.filter((a) => a.type === 'character').slice(0, 12)
    const openPitChips = (openPitsData?.items || []).slice(0, 8)

    const openPanelRerender = (img: GeneratedImage) => {
        const pid = img.panel_id || ''
        setRerenderPanelId(pid)
        const sbPanel = draftStoryboard?.pages
            .flatMap((p) => p.panels)
            .find((p) => p.panel_id === pid)
        setRerenderPrompt(String(img.meta?.prompt || sbPanel?.prompt || ''))
        setRerenderNegPrompt(String(img.meta?.negative_prompt || sbPanel?.negative_prompt || ''))
        const metaIds = Array.isArray(img.meta?.reference_asset_ids)
            ? (img.meta?.reference_asset_ids as string[])
            : []
        setRerenderRefIds(metaIds)
        setRerenderBackend(imageBackend)
    }

    const handleBubbleApplyAndRecompose = async (nextSb: Storyboard, mode: 'horizontal' | 'vertical') => {
        setWritingMode(mode)
        await generationService.updateStoryboard(episodeId!, nextSb)
        setEditedStoryboard(null)
        await layoutMutation.mutateAsync(mode)
    }

    const STAGES = [
        { idx: 0, code: '01', label: '剧本策划' },
        { idx: 1, code: '02', label: '分镜脚本' },
        { idx: 2, code: '03', label: '原画渲染' },
        { idx: 3, code: '04', label: '排版与气泡' },
    ]

    return (
        <div className="flex-1 min-h-0 flex flex-col overflow-hidden">
            {/* Compact Pro Studio Stage Toolbar (44px) */}
            <div
                className="h-11 shrink-0 border-b px-4 flex items-center justify-between gap-3"
                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border)' }}
            >
                <div className="flex items-center gap-3 min-w-0">
                    <button
                        type="button"
                        onClick={() => navigate(`/projects/${projectId}/episodes/${episodeId}`)}
                        className="h-7 px-2 rounded border-0 bg-transparent hover:bg-[var(--bg-hover)] text-xs flex items-center gap-1 cursor-pointer shrink-0"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <IconArrowLeft size="small" />
                        <span>返回阅读</span>
                    </button>

                    <span className="h-4 w-px" style={{ backgroundColor: 'var(--border)' }} />

                    <h1 className="font-editorial text-sm font-semibold m-0 truncate" style={{ color: 'var(--text-primary)' }}>
                        {episode.title && new RegExp(`^第\\s*${episode.label || episode.number}\\s*话`).test(episode.title)
                            ? episode.title
                            : `${formatEpisodeLabel(episode.label, episode.number)}${episode.title ? ` · ${episode.title}` : ''}`}
                    </h1>

                    <span className="h-4 w-px hidden md:inline-block" style={{ backgroundColor: 'var(--border)' }} />

                    {/* Inline Linear Stage Selector */}
                    <div
                        className="hidden md:flex items-center rounded border p-0.5"
                        style={{ backgroundColor: 'var(--bg-app)', borderColor: 'var(--border)' }}
                    >
                        {STAGES.map((st) => {
                            const active = activeStep === st.idx
                            return (
                                <button
                                    key={st.idx}
                                    type="button"
                                    onClick={() => setActiveStep(st.idx)}
                                    className="h-6 px-2.5 rounded-[3px] border-0 text-[11px] cursor-pointer flex items-center gap-1.5 transition-colors"
                                    style={{
                                        backgroundColor: active ? 'var(--bg-elevated)' : 'transparent',
                                        color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                                        fontWeight: active ? 600 : 400,
                                    }}
                                >
                                    <span className="font-mono text-[10px]" style={{ color: active ? 'var(--accent)' : 'var(--text-muted)' }}>
                                        {st.code}
                                    </span>
                                    {st.label}
                                </button>
                            )
                        })}
                    </div>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    {episode.source === 'novel' && draftStoryboard && (
                        <Button
                            size="small"
                            disabled={storyboardDirty || activeStep === 3 && bubbleDirty || activeRuns.length > 0}
                            title={storyboardDirty || activeStep === 3 && bubbleDirty ? '请先保存分镜或应用气泡重排' : undefined}
                            loading={lettering.isPending}
                            onClick={() => {
                                setLetteringLanguage(currentOutputLanguage || defaultNovelLanguage)
                                setShowLettering(true)
                            }}
                        >更改排字语言</Button>
                    )}
                    {episode.source === 'novel' ? (
                        <Link to={novelPlanUrl} className="text-sm text-[var(--accent)]">改编方案</Link>
                    ) : (
                        <Button size="small" theme="light" icon={<IconSearch />} onClick={() => loadContextPreview()}>
                            记忆上下文
                        </Button>
                    )}
                    {episode.source !== 'novel' && composedPages.length > 0 && (
                        <Button
                            size="small"
                            theme="solid"
                            icon={<IconForward />}
                            loading={continueMutation.isPending}
                            onClick={() => Modal.confirm({
                                title: '续画下一话',
                                content: CONTINUE_PAGE_ART,
                                okText: '启动续画',
                                onOk: () => continueMutation.mutateAsync(),
                            })}
                        >
                            续画下一话
                        </Button>
                    )}
                </div>
            </div>

            <Modal
                title="更改本话排字语言"
                visible={showLettering}
                onCancel={() => { if (!lettering.isPending) setShowLettering(false) }}
                onOk={() => lettering.mutate(targetLanguage)}
                okText={composedPages.length > 0 ? '翻译并重排本话' : '翻译本话分镜'}
                okButtonProps={{
                    disabled: !targetLanguage || targetLanguage === currentOutputLanguage,
                    'aria-label': composedPages.length > 0 ? '翻译并重排本话' : '翻译本话分镜',
                }}
                confirmLoading={lettering.isPending}
            >
                <div className="space-y-3">
                    {currentOutputLanguage && (
                        <p className="m-0 text-sm">当前语言 · {novelLanguageLabel(currentOutputLanguage)}</p>
                    )}
                    <p className="m-0 text-sm text-[var(--text-secondary)]">
                        {composedPages.length > 0 ? '翻译本话对白和旁白，并使用现有原画重新排字。' : '翻译本话分镜的对白和旁白，后续成稿按新语言排字。'}
                    </p>
                    {showLettering && <NovelOutputLanguage value={letteringLanguage} disabled={lettering.isPending} onChange={setLetteringLanguage} />}
                </div>
            </Modal>

            {showPageRenderProgress && <PageRenderProgress run={pageRender} pages={progressPages}
                planned={Number(renderingParent?.params?.page_count)} images={generatedImagesData?.items ?? []} />}
            {activeRuns.length > 0 && (!showPageRenderProgress || activeRuns.some(r => r.stage !== 'render' && r.id !== renderingParent?.id)) && (
                <div
                    className="px-4 py-1.5 border-b text-xs flex items-center justify-between shrink-0"
                    style={{
                        backgroundColor: 'var(--accent-subtle)',
                        borderColor: 'var(--border)',
                        color: 'var(--text-primary)',
                    }}
                >
                    <span>
                        后台任务运行中：{activeRuns.map((r) => `${r.stage === 'novel_adapt' ? '小说改编' : r.stage} (${r.status === 'queued' ? '已排队' : '运行中'})`).join(' · ')}
                    </span>
                    <Spin size="small" />
                </div>
            )}

            {/* STEP 3 (FULL-BLEED PRO COMIC EDITOR) */}
            {activeStep === 3 ? (
                composedPages.length > 0 ? (
                    <BubbleCanvasEditor
                        episodeId={episodeId!}
                        pages={composedPages}
                        storyboard={draftStoryboard}
                        runs={runList}
                        writingMode={writingMode}
                        onWritingModeChange={setWritingMode}
                        onApplyAndRecompose={handleBubbleApplyAndRecompose}
                        recomposing={layoutMutation.isPending || showLettering}
                        onDirtyChange={episode.source === 'novel' ? setBubbleDirty : undefined}
                    />
                ) : (
                    <div className="flex-1 flex flex-col items-center justify-center gap-4 p-8">
                        <Empty description="暂无已排字的漫画页" />
                        <Button
                            theme="solid"
                            loading={layoutMutation.isPending || isLayoutRunning}
                            onClick={() => layoutMutation.mutate(writingMode)}
                        >
                            排字出稿
                        </Button>
                    </div>
                )
            ) : (
                <div className="flex-1 min-h-0 overflow-y-auto px-6 py-6">
                    <div className="max-w-[1200px] mx-auto space-y-6">
                {episode.source === 'novel' && <NovelPageProgress key={episode.id} pages={progressPages}
                    runs={runList} images={generatedImages} retryUrl={`${novelPlanUrl}&episode=${episode.id}`}
                    selected={selectedPage} onSelectPage={selectPage}
                    onPreview={firstNovelRender && activeStep !== 2 && serverStoryboard ? () => setActiveStep(2) : undefined} />}

                {/* STEP 0: CONFIGURE & GENERATE SCRIPT */}
                {activeStep === 0 && episode?.source === 'novel' && (
                    <div className="max-w-2xl space-y-3 pt-2">
                        {!runList.some(r => r.stage === 'novel_adapt') &&
                            <Empty description="小说分镜根据改编方案中的提纲和原文段落生成。" />}
                        <Link to={novelPlanUrl} className="text-sm text-[var(--accent)]">打开小说改编方案</Link>
                        {draftStoryboard && <Button onClick={() => setActiveStep(1)}>查看已有分镜脚本</Button>}
                    </div>
                )}
                {activeStep === 0 && episode?.source !== 'novel' && (
                    <div className="max-w-2xl space-y-5 pt-2">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                            <div>
                                <label className="block text-sm font-semibold mb-1.5">本话叙事基调</label>
                                <Select value={tone} onChange={(v) => setTone(String(v || 'main'))} style={{ width: '100%' }}>
                                    <Select.Option value="main">主线推进 (承接上话结尾并推进核心矛盾)</Select.Option>
                                    <Select.Option value="pit_resolve">伏笔揭秘与回收 (优先兑现高优未解伏笔)</Select.Option>
                                    <Select.Option value="climax">戏剧高潮与转折 (大跨页张力与关键冲突)</Select.Option>
                                    <Select.Option value="daily">日常互动与人物塑造 (强化性格口癖与关系)</Select.Option>
                                    <Select.Option value="filler">独立支线短章</Select.Option>
                                </Select>
                            </div>
                            <div>
                                <label className="block text-sm font-semibold mb-1.5">长程上下文策略</label>
                                <Select
                                    value={contextProfile}
                                    onChange={(v) => setContextProfile((v as 'quality' | 'balanced' | 'cost') || 'quality')}
                                    style={{ width: '100%' }}
                                >
                                    <Select.Option value="quality">效果优先 · 200K+ 模型 (64K 预算 / 近 10 话)</Select.Option>
                                    <Select.Option value="balanced">均衡模式 · 128K 模型 (28K 预算 / 近 5 话)</Select.Option>
                                    <Select.Option value="cost">成本优先 · 32K / 省 Token (10K 预算 / 近 3 话)</Select.Option>
                                </Select>
                            </div>
                        </div>
                        <div>
                            <label className="block text-sm font-semibold mb-1.5">导演剧情指令（可选）</label>
                            {(characterChips.length > 0 || openPitChips.length > 0) && (
                                <div className="mb-2 space-y-1.5 bg-[var(--bg-elevated)] rounded-[6px] p-2.5 border border-[var(--border)]">
                                    {characterChips.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[11px] font-medium text-[var(--text-muted)]">插入 @角色：</span>
                                            {characterChips.map((ch) => (
                                                <button
                                                    key={ch.id}
                                                    type="button"
                                                    onClick={() =>
                                                        setCustomInstructions((prev) =>
                                                            prev ? `${prev} @${ch.name}` : `聚焦 @${ch.name} `,
                                                        )
                                                    }
                                                    className="inline-flex items-center gap-1 text-[11px] bg-[var(--bg-panel)] hover:border-[var(--accent)] text-[var(--text-primary)] border border-[var(--border)] rounded-[4px] px-2 py-0.5 cursor-pointer transition-colors"
                                                >
                                                    {ch.preview_image_path && (
                                                        <img
                                                            src={storageFileUrl(ch.preview_image_path)}
                                                            alt={ch.name}
                                                            className="w-3.5 h-3.5 rounded-[2px] object-cover grayscale"
                                                        />
                                                    )}
                                                    @{ch.name}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                    {openPitChips.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="text-[11px] font-medium text-[var(--text-muted)]">回收 #伏笔：</span>
                                            {openPitChips.map((pit) => (
                                                <button
                                                    key={pit.id}
                                                    type="button"
                                                    onClick={() =>
                                                        setCustomInstructions((prev) =>
                                                            prev
                                                                ? `${prev}\n请在本话推进/回收伏笔【${pit.title}】`
                                                                : `请在本话推进/回收伏笔【${pit.title}】`,
                                                        )
                                                    }
                                                    className="text-[11px] bg-[var(--bg-panel)] hover:border-[var(--accent)] text-[var(--text-secondary)] border border-[var(--border)] rounded-[4px] px-2 py-0.5 cursor-pointer transition-colors"
                                                >
                                                    #{pit.title.slice(0, 18)}
                                                </button>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            )}
                            <TextArea
                                value={customInstructions}
                                onChange={setCustomInstructions}
                                placeholder="例如：本话开头紧接上一话发光的信件，揭示爷爷年轻时的约定，并出现关键新道具..."
                                rows={4}
                            />
                        </div>
                        <div className="flex flex-wrap gap-3">
                            <Button
                                theme="solid"
                                size="large"
                                icon={<IconBolt />}
                                loading={scriptMutation.isPending || isScriptRunning}
                                disabled={isScriptRunning}
                                onClick={() => scriptMutation.mutate()}
                            >
                                {isScriptRunning ? '正在创作并审校分镜脚本...' : draftStoryboard ? '重新生成分镜脚本' : '生成分镜脚本'}
                            </Button>
                            {draftStoryboard && (
                                <Button size="large" onClick={() => setActiveStep(1)}>
                                    查看已有分镜脚本 →
                                </Button>
                            )}
                        </div>
                    </div>
                )}

                {/* STEP 1: INTERACTIVE STORYBOARD EDITOR */}
                {activeStep === 1 && (
                    <div className="space-y-5 pt-2">
                        {!draftStoryboard ? (
                            <Empty description="尚未生成分镜脚本。" />
                        ) : (
                            <>
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 bg-[var(--bg-elevated)] rounded-[6px] p-4 border border-[var(--border)]">
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">本话标题</label>
                                        <Input
                                            value={draftStoryboard.title}
                                            onChange={(val) => {
                                                setDraftStoryboard({ ...draftStoryboard, title: val })
                                            }}
                                        />
                                    </div>
                                    <div>
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">本话主线衔接说明</label>
                                        <Input
                                            value={draftStoryboard.arc_connection || ''}
                                            onChange={(val) => {
                                                setDraftStoryboard({ ...draftStoryboard, arc_connection: val })
                                            }}
                                        />
                                    </div>
                                    <div className="md:col-span-2">
                                        <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">剧情大纲 (Synopsis)</label>
                                        <TextArea
                                            rows={2}
                                            value={draftStoryboard.synopsis}
                                            onChange={(val) => {
                                                setDraftStoryboard({ ...draftStoryboard, synopsis: val })
                                            }}
                                        />
                                    </div>
                                </div>

                                <div className="space-y-4">
                                    {draftStoryboard.pages.map((page, pIdx) => (
                                        episode.source === 'novel' && selectedPage && previewPage?.page_number !== page.page_number ? null :
                                        <div key={pIdx} className="border border-[var(--border)] rounded-[6px] p-4 space-y-4 bg-[var(--bg-panel)]">
                                            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--border)] pb-3">
                                                <span className="font-mono font-semibold text-[var(--text-primary)]">
                                                    第 {page.page_number} 页 ({page.panels.length} 格)
                                                </span>
                                                <div className="flex items-center gap-2">
                                                    <span className="text-xs text-[var(--text-muted)]">分格模板：</span>
                                                    <Select
                                                        size="small"
                                                        value={page.layout}
                                                        style={{ width: 230 }}
                                                        onChange={(v) => {
                                                            const next = structuredClone(draftStoryboard)
                                                            next.pages[pIdx].layout = String(v)
                                                            setDraftStoryboard(next)
                                                        }}
                                                    >
                                                        {LAYOUT_OPTIONS.map((opt) => (
                                                            <Select.Option key={opt.value} value={opt.value}>
                                                                {opt.label}
                                                            </Select.Option>
                                                        ))}
                                                    </Select>
                                                </div>
                                            </div>

                                            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3.5">
                                                {page.panels.map((panel, panIdx) => (
                                                    <div
                                                        key={panIdx}
                                                        className="rounded-[6px] bg-[var(--bg-elevated)] border border-[var(--border)] p-3.5 space-y-2.5"
                                                    >
                                                        <div className="flex items-center justify-between">
                                                            <span className="font-mono text-xs font-semibold text-[var(--accent)]">
                                                                Panel {panel.panel_id}
                                                            </span>
                                                            <span className="text-xs text-[var(--text-muted)]">景别：{panel.camera}</span>
                                                        </div>
                                                        {projectId && panel.source_refs && <NovelSourceLinks projectId={projectId} sources={panel.source_refs} />}
                                                        <div>
                                                            <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">画面动作与场景</label>
                                                            <Input
                                                                size="small"
                                                                value={panel.scene}
                                                                onChange={(val) => {
                                                                    const next = structuredClone(draftStoryboard)
                                                                    next.pages[pIdx].panels[panIdx].scene = val
                                                                    setDraftStoryboard(next)
                                                                }}
                                                            />
                                                        </div>
                                                        <div>
                                                            <label className="block text-[11px] text-[var(--text-muted)] mb-0.5">英文生图 Prompt</label>
                                                            <TextArea
                                                                rows={2}
                                                                value={panel.prompt}
                                                                onChange={(val) => {
                                                                    const next = structuredClone(draftStoryboard)
                                                                    next.pages[pIdx].panels[panIdx].prompt = val
                                                                    setDraftStoryboard(next)
                                                                }}
                                                            />
                                                        </div>
                                                        {panel.dialogue.length > 0 && (
                                                            <div className="space-y-1.5 pt-1">
                                                                <div className="text-[11px] text-[var(--text-muted)]">对白与旁白气泡</div>
                                                                {panel.dialogue.map((dlg, dIdx) => (
                                                                    <div key={dIdx} className="flex gap-1.5">
                                                                        <Input
                                                                            size="small"
                                                                            style={{ width: 96 }}
                                                                            placeholder="说话人"
                                                                            value={dlg.speaker}
                                                                            onChange={(val) => {
                                                                                const next = structuredClone(draftStoryboard)
                                                                                next.pages[pIdx].panels[panIdx].dialogue[dIdx].speaker = val
                                                                                setDraftStoryboard(next)
                                                                            }}
                                                                        />
                                                                        <Input
                                                                            size="small"
                                                                            value={dlg.text}
                                                                            onChange={(val) => {
                                                                                const next = structuredClone(draftStoryboard)
                                                                                next.pages[pIdx].panels[panIdx].dialogue[dIdx].text = val
                                                                                setDraftStoryboard(next)
                                                                            }}
                                                                        />
                                                                    </div>
                                                                ))}
                                                            </div>
                                                        )}
                                                    </div>
                                                ))}
                                            </div>
                                        </div>
                                    ))}
                                </div>

                                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                                    <Button onClick={() => setActiveStep(0)}>← 返回重写分镜</Button>
                                    <div className="flex gap-2">
                                        {storyboardDirty && (
                                            <Button
                                                loading={saveStoryboardMutation.isPending}
                                                onClick={() => saveStoryboardMutation.mutate(draftStoryboard)}
                                            >
                                                保存分镜修改
                                            </Button>
                                        )}
                                        <Button theme="solid" onClick={() => setActiveStep(2)}>
                                            {firstNovelRender ? '下一步预览整页绘制 →' : '确认分镜，下一步整页绘制 →'}
                                        </Button>
                                    </div>
                                </div>
                            </>
                        )}
                    </div>
                )}

                {/* STEP 2: RENDER PAGE ART */}
                {activeStep === 2 && (
                    <div className="space-y-5 pt-2">
                        {episode.source === 'novel' && !runs ? (runsError ? <Empty description="读取本话任务失败，请刷新重试。" /> : <Spin />) : firstNovelRender ? (
                            <section aria-label="本话绘制预览" className="space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <h2 className="m-0 text-base font-semibold">本话绘制预览</h2>
                                    <Button size="small" onClick={() => setActiveStep(1)}>返回分镜脚本</Button>
                                </div>
                                {storyboardDirty && draftStoryboard ? (
                                    <Button loading={saveStoryboardMutation.isPending}
                                        onClick={() => saveStoryboardMutation.mutate(draftStoryboard)}>保存分镜修改并预览</Button>
                                ) : storyboardMemory && serverStoryboard && typeof planIndex === 'number' && projectId ? (
                                    <ReviewForm key={storyboardMemory.id} projectId={projectId} episodeId={episode.id}
                                        title={episode.title || episode.label} memoryId={storyboardMemory.id} initial={serverStoryboard}
                                        disabled={activeRuns.length > 0} canRender pageNumber={previewPage?.page_number}
                                        onRender={async memoryId => {
                                            await novelService.generate(projectId, novelPlanId, planIndex, true, memoryId)
                                            await Promise.all([
                                                queryClient.invalidateQueries({ queryKey: ['generation-runs', episode.id] }),
                                                queryClient.invalidateQueries({ queryKey: ['novel-run', episode.id] }),
                                                queryClient.invalidateQueries({ queryKey: ['novel-plans', projectId] }),
                                            ])
                                        }} />
                                ) : serverStoryboard ? <Link to={novelPlanUrl} className="text-sm text-[var(--accent)]">查看此话所属的改编方案</Link>
                                    : <p className="text-sm text-[var(--text-secondary)]">本话分镜完成后可预览。</p>}
                            </section>
                        ) : <div className="grid grid-cols-1 md:grid-cols-4 gap-3 bg-[var(--bg-elevated)] rounded-[6px] p-4 border border-[var(--border)] items-end">
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">图像后端</label>
                                <Select
                                    value={imageBackend}
                                    onChange={(v) => setImageBackend(v ? String(v) : undefined)}
                                    style={{ width: '100%' }}
                                    placeholder="使用系统默认"
                                >
                                    <Select.Option value="antigravity">Antigravity (原生生图)</Select.Option>
                                    <Select.Option value="codex_imagegen">Codex ImageGen（本机）</Select.Option>
                                    <Select.Option value="openai">OpenAI (GPT-Image)</Select.Option>
                                    <Select.Option value="gemini">Gemini (Nano Banana)</Select.Option>
                                    <Select.Option value="comfyui">ComfyUI (本地工作流)</Select.Option>
                                    <Select.Option value="custom">Custom HTTP</Select.Option>
                                    <Select.Option value="mock">Mock 本地打样</Select.Option>
                                </Select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">模型覆盖</label>
                                <Select
                                    value={imageModel}
                                    onChange={(v) => setImageModel(v ? String(v) : undefined)}
                                    style={{ width: '100%' }}
                                    placeholder="使用默认模型"
                                >
                                    <Select.Option value="gpt-image-2">gpt-image-2</Select.Option>
                                    <Select.Option value="gemini-3.1-flash-image">gemini-3.1-flash-image</Select.Option>
                                    <Select.Option value="gemini-3-pro-image">gemini-3-pro-image</Select.Option>
                                </Select>
                            </div>
                            <div>
                                <label className="block text-xs font-medium text-[var(--text-secondary)] mb-1">整页画幅</label>
                                <Select
                                    value={imageSize}
                                    onChange={(v) => setImageSize(String(v || '1024x1024'))}
                                    style={{ width: '100%' }}
                                >
                                    <Select.Option value="1024x1024">自动 · 竖版漫画页</Select.Option>
                                    <Select.Option value="1024x1536">1024x1536</Select.Option>
                                </Select>
                            </div>
                            <Button
                                theme="solid"
                                icon={<IconBolt />}
                                loading={renderMutation.isPending || isRenderRunning}
                                disabled={isNovelRunning || isRenderRunning || !draftStoryboard?.pages?.length}
                                onClick={() => Modal.confirm({
                                    title: '确认整页绘制',
                                    content: describePageArt(draftStoryboard),
                                    okText: '开始绘制',
                                    onOk: () => renderMutation.mutateAsync(),
                                })}
                            >
                                {isRenderRunning ? '整页绘制中…' : generatedImages.length > 0 ? '再次按整页绘制' : '开始整页绘制'}
                            </Button>
                        </div>}

                        {isRenderRunning && !showPageRenderProgress && (
                            <div className="py-10 text-center space-y-2">
                                <Spin size="large" />
                                <div className="text-sm text-[var(--text-secondary)]">
                                    正在按各页版式绘制漫画原画…
                                </div>
                            </div>
                        )}

                        {generatedImages.length > 0 && (
                            <div className="space-y-4">
                                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3.5">
                                    {generatedImages.map((img) => {
                                        const pid = img.panel_id || img.id
                                        const candidates = candidatesByPanel.get(pid) || [img]
                                        const sourcePage = getSourcePageArt(img)
                                        const refNames = Array.isArray(img.meta?.reference_assets)
                                            ? (img.meta?.reference_assets as string[])
                                            : []
                                        return (
                                            <div key={img.id} className="border border-[var(--border)] rounded-[6px] p-2.5 bg-[var(--bg-panel)] space-y-2 flex flex-col">
                                                <div className="flex items-center justify-between">
                                                    <span className="font-mono text-xs font-semibold text-[var(--text-primary)]">
                                                        Panel {pid}
                                                    </span>
                                                    <Button
                                                        size="small"
                                                        theme="borderless"
                                                        icon={<IconRefresh />}
                                                        onClick={() => openPanelRerender(img)}
                                                    >
                                                        单格重绘
                                                    </Button>
                                                </div>
                                                <div className="mf-paper-sheet rounded-[4px] overflow-hidden">
                                                    <Image
                                                        src={storageFileUrl(img.image_path)}
                                                        alt={`Panel ${pid}`}
                                                        width="100%"
                                                        className="w-full mf-manga-img"
                                                        imgStyle={{ width: '100%', height: 'auto', display: 'block' }}
                                                    />
                                                </div>
                                                <div className="flex flex-wrap gap-x-2 text-xs text-[var(--text-secondary)]">
                                                    <span>{sourcePage ? '整页切出的画格' : '单格原画'}</span>
                                                    {sourcePage && (
                                                        <a href={storageFileUrl(sourcePage.path)} target="_blank" rel="noreferrer"
                                                            className="text-[var(--accent)] underline">查看{sourcePage.label}</a>
                                                    )}
                                                </div>
                                                {refNames.length > 0 && (
                                                    <div className="flex flex-wrap gap-1">
                                                        {refNames.slice(0, 3).map((rn, idx) => (
                                                            <span key={idx} className="text-[10px] px-1.5 py-0.5 rounded-[4px] bg-[var(--bg-elevated)] text-[var(--text-muted)] font-mono">
                                                                ref:{rn}
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                                {candidates.length > 1 && (
                                                    <div className="pt-1 border-t border-[var(--border)] space-y-1">
                                                        <div className="text-[10px] text-[var(--text-muted)] font-medium">
                                                            候选版本 ({candidates.length})
                                                        </div>
                                                        <div className="flex flex-wrap gap-1">
                                                            {candidates.map((cand, cIdx) => {
                                                                const isCur = cand.id === img.id
                                                                return (
                                                                    <button
                                                                        key={cand.id}
                                                                        type="button"
                                                                        disabled={selectCandidateMutation.isPending}
                                                                        onClick={() =>
                                                                            !isCur &&
                                                                            selectCandidateMutation.mutate({
                                                                                panelId: pid,
                                                                                imageId: cand.id,
                                                                            })
                                                                        }
                                                                        className={`px-1.5 py-0.5 rounded-[4px] text-[10px] font-mono border cursor-pointer ${
                                                                            isCur
                                                                                ? 'bg-[var(--accent)] text-white border-[var(--accent)] font-semibold'
                                                                                : 'bg-[var(--bg-elevated)] text-[var(--text-secondary)] border-[var(--border)] hover:border-[var(--accent)]'
                                                                        }`}
                                                                    >
                                                                        v{cIdx + 1}
                                                                    </button>
                                                                )
                                                            })}
                                                        </div>
                                                    </div>
                                                )}
                                            </div>
                                        )
                                    })}
                                </div>
                                <div className="flex justify-between pt-2">
                                    <Button theme="light" onClick={() => setActiveStep(1)}>← 返回调整分镜</Button>
                                    <Button
                                        theme="solid"
                                        loading={layoutMutation.isPending}
                                        onClick={() => layoutMutation.mutate(writingMode)}
                                    >
                                        进入排版与气泡画布 →
                                    </Button>
                                </div>
                            </div>
                        )}
                    </div>
                )}
                    </div>
                </div>
            )}

            {/* SINGLE PANEL RERENDER MODAL */}
            <Modal
                title={`单格精修重绘 · Panel ${rerenderPanelId || ''}`}
                visible={Boolean(rerenderPanelId)}
                onCancel={() => setRerenderPanelId(null)}
                okText="立即重绘此格（保留旧版候选）"
                confirmLoading={rerenderPanelMutation.isPending}
                onOk={() => rerenderPanelMutation.mutate()}
                width={680}
            >
                <div className="space-y-3.5 text-xs">
                    <p className="m-0 text-[var(--text-secondary)]">本次生图只针对选中的画格。重绘后可重新排字出稿。</p>
                    <div>
                        <label className="block font-medium text-[var(--text-secondary)] mb-1">单格画幅</label>
                        <Select value={rerenderSize} onChange={(value) => setRerenderSize(String(value || '1024x1024'))}>
                            <Select.Option value="1024x1024">1024x1024</Select.Option>
                            <Select.Option value="1024x1536">1024x1536</Select.Option>
                            <Select.Option value="1536x1024">1536x1024</Select.Option>
                        </Select>
                    </div>
                    <div>
                        <label className="block font-medium text-[var(--text-secondary)] mb-1">本格生图 Prompt</label>
                        <TextArea rows={4} value={rerenderPrompt} onChange={setRerenderPrompt} />
                    </div>
                    <div>
                        <label className="block font-medium text-[var(--text-secondary)] mb-1">负向约束 (Negative Prompt)</label>
                        <Input
                            value={rerenderNegPrompt}
                            onChange={setRerenderNegPrompt}
                            placeholder="speech bubble, text, watermark, blurry"
                        />
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                        <div>
                            <label className="block font-medium text-[var(--text-secondary)] mb-1">显式挂载参考资产（角色/道具/场景）</label>
                            <Select
                                multiple
                                filter
                                style={{ width: '100%' }}
                                value={rerenderRefIds}
                                onChange={(vals) => setRerenderRefIds(Array.isArray(vals) ? vals.map(String) : [])}
                                placeholder="留空则按分镜角色自动匹配"
                            >
                                {studioAssets.map((a) => (
                                    <Select.Option key={a.id} value={a.id}>
                                        [{a.type}] {a.name}
                                    </Select.Option>
                                ))}
                            </Select>
                        </div>
                        <div>
                            <label className="block font-medium text-[var(--text-secondary)] mb-1">生图后端</label>
                            <Select
                                style={{ width: '100%' }}
                                value={rerenderBackend}
                                onChange={(v) => setRerenderBackend(v ? String(v) : undefined)}
                                placeholder="沿用当前后端"
                            >
                                <Select.Option value="antigravity">Antigravity</Select.Option>
                                <Select.Option value="codex_imagegen">Codex ImageGen（本机）</Select.Option>
                                <Select.Option value="openai">OpenAI (GPT-Image)</Select.Option>
                                <Select.Option value="gemini">Gemini</Select.Option>
                                <Select.Option value="comfyui">ComfyUI (本地工作流)</Select.Option>
                                <Select.Option value="mock">Mock 打样</Select.Option>
                            </Select>
                        </div>
                    </div>
                </div>
            </Modal>

            {/* CONTEXT PREVIEW MODAL */}
            <Modal
                title={`第 ${episode.label} 话 LLM 续画上下文预览（严格截至前一话）`}
                visible={showContextModal}
                onCancel={() => setShowContextModal(false)}
                footer={null}
                width={860}
            >
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 mb-3 border-b border-[var(--border)]">
                    <span className="text-xs text-[var(--text-secondary)]">切换预算策略实时预览动态裁剪效果：</span>
                    <div className="flex items-center gap-1.5">
                        {(
                            [
                                { key: 'quality', label: '效果优先 (64K)' },
                                { key: 'balanced', label: '均衡 (28K)' },
                                { key: 'cost', label: '成本优先 (10K)' },
                            ] as const
                        ).map((p) => {
                            const active = (previewContext?.context_budget?.profile || contextProfile) === p.key
                            return (
                                <button
                                    key={p.key}
                                    type="button"
                                    onClick={() => {
                                        setContextProfile(p.key)
                                        loadContextPreview(p.key)
                                    }}
                                    className="px-2.5 py-1 rounded-[4px] border text-xs cursor-pointer transition-colors"
                                    style={{
                                        backgroundColor: active ? 'var(--accent)' : 'var(--bg-elevated)',
                                        borderColor: active ? 'var(--accent)' : 'var(--border)',
                                        color: active ? '#fff' : 'var(--text-secondary)',
                                    }}
                                >
                                    {p.label}
                                </button>
                            )
                        })}
                    </div>
                </div>

                {contextLoading ? (
                    <div className="py-12 flex justify-center">
                        <Spin size="large" />
                    </div>
                ) : previewContext ? (
                    <div className="space-y-4 max-h-[66vh] overflow-y-auto text-xs pr-1 text-[var(--text-secondary)]">
                        {previewContext.context_budget && (
                            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                    <span className="font-semibold text-[var(--text-primary)]">
                                        动态 Token 预算 · {previewContext.context_budget.profile_label}
                                    </span>
                                    <span className="font-mono text-[var(--text-primary)]">
                                        约 {previewContext.context_budget.estimated_tokens_after.toLocaleString()} /{' '}
                                        {previewContext.context_budget.budget_tokens.toLocaleString()} tokens (
                                        {previewContext.context_budget.utilization_pct}%)
                                    </span>
                                </div>
                                <div className="w-full h-1.5 rounded bg-[var(--bg-panel)] overflow-hidden">
                                    <div
                                        className="h-full"
                                        style={{
                                            width: `${Math.min(100, previewContext.context_budget.utilization_pct)}%`,
                                            backgroundColor:
                                                previewContext.context_budget.utilization_pct > 85
                                                    ? 'var(--accent)'
                                                    : 'var(--status-ok)',
                                        }}
                                    />
                                </div>
                                <div className="flex flex-wrap gap-x-3 gap-y-1 font-mono text-[11px] text-[var(--text-muted)]">
                                    <span>史料 {previewContext.context_budget.section_tokens.long_summary || 0}</span>
                                    <span>近窗 {previewContext.context_budget.section_tokens.recent_episodes || 0}</span>
                                    <span>角色 {previewContext.context_budget.section_tokens.character_dossier || 0}</span>
                                    <span>伏笔 {previewContext.context_budget.section_tokens.active_pits || 0}</span>
                                    <span>RAG {previewContext.context_budget.section_tokens.rag_memories || 0}</span>
                                    <span>桥接 {previewContext.context_budget.section_tokens.previous_bridge || 0}</span>
                                </div>
                                {previewContext.context_budget.trim_actions.length > 0 && (
                                    <div className="pt-1.5 border-t border-[var(--border)] space-y-0.5 text-[11px] text-[var(--accent)]">
                                        {previewContext.context_budget.trim_actions.map((act, idx) => (
                                            <div key={idx}>• {act}</div>
                                        ))}
                                    </div>
                                )}
                            </div>
                        )}

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                                <div className="font-semibold text-[var(--text-primary)]">主线核心矛盾</div>
                                <div>{previewContext.story_bible?.main_plot?.core_conflict || '（将从历史摘要推导）'}</div>
                            </div>
                            <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-elevated)] p-3.5 space-y-1">
                                <div className="font-semibold text-[var(--text-primary)]">上一话结尾无缝桥接</div>
                                <div>
                                    {previewContext.previous_bridge
                                        ? `第 ${previewContext.previous_bridge.episode_number} 话 · ${previewContext.previous_bridge.ending_state?.cliffhanger || previewContext.previous_bridge.summary}`
                                        : '暂无前置理解章节'}
                                </div>
                            </div>
                        </div>

                        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 space-y-1.5">
                            <div className="font-semibold text-[var(--text-primary)]">
                                传入的角色档案与原声样本 ({previewContext.character_dossier?.length || 0})
                            </div>
                            {(previewContext.character_dossier || []).map((c) => (
                                <div key={c.id} className="bg-[var(--bg-elevated)] border border-[var(--border)] rounded-[4px] p-2">
                                    <span className="font-semibold text-[var(--text-primary)]">{c.name}</span>：{c.description}
                                    {c.current_state && <div className="text-emerald-500 mt-0.5">累积状态：{c.current_state}</div>}
                                    {c.speech_samples && c.speech_samples.length > 0 && (
                                        <div className="text-[var(--text-muted)] mt-0.5">原声台词：{c.speech_samples.join(' / ')}</div>
                                    )}
                                </div>
                            ))}
                        </div>

                        {(previewContext.unavailable_characters || []).length > 0 && (
                            <div className="rounded-[6px] border border-[var(--accent)] bg-[var(--accent-soft)] p-3.5 space-y-1">
                                <div className="font-semibold text-[var(--accent)]">
                                    已故 / 封印 / 失踪状态硬锁定 ({previewContext.unavailable_characters?.length})
                                </div>
                                {(previewContext.unavailable_characters || []).map((uc) => (
                                    <div key={uc.id} className="text-[var(--text-primary)]">
                                        • <strong>{uc.name}</strong> [{uc.vital_status.toUpperCase()}
                                        {uc.vital_status_episode ? ` · 第${uc.vital_status_episode}话` : ''}]
                                        {uc.vital_status_note ? `：${uc.vital_status_note}` : ''}
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className="rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] p-3.5 space-y-1">
                            <div className="font-semibold text-[var(--text-primary)]">活跃待填伏笔 ({previewContext.active_pits.length})</div>
                            {previewContext.active_pits.map((p, idx) => (
                                <div key={idx}>
                                    • [{p.priority_label || p.priority}] {p.description}
                                </div>
                            ))}
                        </div>
                    </div>
                ) : (
                    <Empty description="暂无上下文" />
                )}
            </Modal>
        </div>
    )
}
