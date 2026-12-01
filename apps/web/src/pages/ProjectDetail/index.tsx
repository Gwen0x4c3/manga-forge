import { CONTINUE_PAGE_ART } from '@/utils/renderArt'
import { canStartNovelContinuation, formatEpisodeLabel } from '@/utils/episode'
import { projectTypeLabel } from '@/utils/project'
import { useState, useRef, useMemo, useEffect } from 'react'
import type { ReactNode } from 'react'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Button,
    Table,
    Tag,
    Modal,
    Form,
    Select,
    Toast,
    Input,
    TextArea,
    Descriptions,
    Checkbox,
    RadioGroup,
    Banner,
    Tooltip,
} from '@douyinfe/semi-ui'
import type { TagColor } from '@douyinfe/semi-ui/lib/es/tag'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import {
    projectService,
    branchService,
    episodeService,
    memoryService,
    generationService,
    pitService,
    assetService,
    assetImageService,
    storageFileUrl,
} from '@/services/project'
import type {
    Episode,
    Pit,
    Branch,
    DiffResponse,
    MergeItem,
    Asset,
    AssetClusterResponse,
    AssetClusterItem,
} from '@/services/project'
import StoryAtlas from '@/components/StoryAtlas'
import UsagePanel from '@/components/UsagePanel'
import DeleteProjectButton from '@/components/DeleteProjectButton'
import NovelSourceMemory from './NovelSourceMemory'
import {
    IconPlus,
    IconForward,
    IconDelete,
    IconCopy,
    IconRefresh,
    IconSearch,
    IconLink,
    IconBolt,
    IconEdit,
} from "@/components/StudioIcons"

/** Two lines in a card column: the first `limit` characters, then an ellipsis; the full text rides in `title`. */
function brief(text: string, limit: number) {
    return text.length > limit ? `${text.slice(0, limit)}…` : text
}


const STATUS_META: Record<string, { label: string; color: TagColor }> = {
    imported: { label: '已导入，待理解', color: 'grey' },
    understood: { label: '已理解剧情', color: 'grey' },
    scripted: { label: '已生成分镜', color: 'grey' },
    rendered: { label: '已生成原画', color: 'grey' },
    published: { label: '已排版成稿', color: 'grey' },
    draft: { label: '草稿', color: 'grey' },
    generating: { label: '生成中', color: 'amber' },
}

const PIT_STATUS_META: Record<string, { label: string; color: TagColor }> = {
    open: { label: '待回收伏笔', color: 'blue' },
    resolved: { label: '已回收', color: 'green' },
    abandoned: { label: '已搁置', color: 'grey' },
}

const CATEGORY_LABELS: Record<string, string> = {
    regular: '正篇',
    special: '番外',
    extra: '加笔',
}

const ASSET_TYPE_OPTIONS = [
    { value: 'character', label: '核心角色' },
    { value: 'item', label: '关键物品/道具' },
    { value: 'location', label: '重要场景/地点' },
    { value: 'outfit', label: '服装造型' },
    { value: 'style', label: '画风基准' },
]

const ASSET_TYPE_META: Record<string, string> = {
    character: '角色',
    item: '道具物品',
    location: '关键场景',
    outfit: '服装造型',
    style: '画风基准',
}

const SOURCE_LABELS: Record<string, string> = {
    novel: '小说改编',
    generated: '自由续画',
    import_mangadex: '原作 (MangaDex)',
}

interface ImportFormValues {
    branch_id: string
    number: number
    label?: string
    title?: string
    category?: string
    auto_understand?: boolean
}

function splitPitClues(desc?: string): { summary: string; clues: string[] } {
    if (!desc) return { summary: '', clues: [] }
    const summaryLines: string[] = []
    const clues: string[] = []
    for (const raw of desc.split('\n')) {
        const line = raw.trim()
        if (!line) continue
        if (line.startsWith('[第') && line.includes('线索]')) {
            clues.push(line)
        } else {
            summaryLines.push(line)
        }
    }
    return { summary: summaryLines.join(' '), clues }
}

/** `2026-11-27T03:53:35` → `2026-11-27`: the recorded local date, no zone shift. */
function formatDate(iso: string) {
    return /^\d{4}-\d{2}-\d{2}/.test(iso) ? iso.slice(0, 10) : iso
}

function EmptyState({ title, children }: { title: string; children?: ReactNode }) {
    return (
        <div className="mf-empty">
            <div className="mf-empty-title text-[14px]">{title}</div>
            {children}
        </div>
    )
}

function LoadError({ text }: { text: string }) {
    return (
        <div
            role="alert"
            className="rounded-[6px] bg-[var(--status-danger-soft)] px-4 py-2.5 text-[13px] text-[var(--status-danger)]"
        >
            {text}
        </div>
    )
}

/** One figure with its label (and unit) for the header's stat row. */
function Stat({ label, value, unit }: { label: string; value: ReactNode; unit?: string }) {
    return (
        <div className="flex items-baseline gap-1.5">
            <dt className="mf-label">{label}</dt>
            <dd className="m-0 mf-num text-[13px] font-semibold leading-[1.5] text-[var(--text-primary)]">
                {value}
                {unit && <span className="ml-1 mf-label font-normal">{unit}</span>}
            </dd>
        </div>
    )
}

/** A term and its prose value; lives inside a <dl> whose rows are split by hairlines. */
function FactRow({ term, children }: { term: string; children: ReactNode }) {
    return (
        <div className="py-3 first:pt-0 last:pb-0">
            <dt className="mf-label">{term}</dt>
            <dd className="m-0 mt-1 text-[14px] leading-[1.7] text-[var(--text-primary)]">{children}</dd>
        </div>
    )
}

/** Table-shaped placeholder: a head rule and `rows` hairline rows of skeleton bars. */
function TableSkeleton({ rows = 8 }: { rows?: number }) {
    return (
        <div aria-busy="true" className="border-y border-[var(--border)]">
            <div className="flex gap-6 px-4 h-10 items-center">
                {[10, 24, 8, 14, 16, 10, 18].map((w, i) => (
                    <span key={i} className="mf-skeleton h-3" style={{ width: `${w}%` }} />
                ))}
            </div>
            {Array.from({ length: rows }, (_, r) => (
                <div
                    key={r}
                    className="flex gap-6 px-4 h-[52px] items-center border-t border-[var(--border-subtle)]"
                >
                    {[8, 26, 6, 12, 14, 8].map((w, i) => (
                        <span key={i} className="mf-skeleton h-3.5" style={{ width: `${w}%` }} />
                    ))}
                </div>
            ))}
        </div>
    )
}

/** Header-shaped placeholder while the project itself loads. */
function PageSkeleton() {
    return (
        <div aria-busy="true" className="space-y-6">
            <div className="space-y-3">
                <div className="flex items-start justify-between gap-4">
                    <div className="flex-1 space-y-2.5">
                        <div className="mf-skeleton h-7 w-56" />
                        <div className="mf-skeleton h-3.5 w-2/3" />
                    </div>
                    <div className="flex gap-2">
                        <div className="mf-skeleton h-8 w-28" />
                        <div className="mf-skeleton h-8 w-28" />
                        <div className="mf-skeleton h-8 w-32" />
                    </div>
                </div>
                <div className="flex gap-6">
                    <div className="mf-skeleton h-3.5 w-24" />
                    <div className="mf-skeleton h-3.5 w-20" />
                    <div className="mf-skeleton h-3.5 w-20" />
                </div>
            </div>
            <div className="mf-skeleton h-10" />
            <TableSkeleton rows={10} />
        </div>
    )
}

/** Grid-shaped placeholder for the asset gallery. */
function AssetGridSkeleton({ count = 8 }: { count?: number }) {
    return (
        <div aria-busy="true" className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
            {Array.from({ length: count }, (_, i) => (
                <div key={i} className="space-y-2">
                    <div className="mf-skeleton aspect-[3/4] rounded-lg" />
                    <div className="mf-skeleton h-4 w-2/3" />
                    <div className="mf-skeleton h-3 w-1/2" />
                </div>
            ))}
        </div>
    )
}

export default function ProjectDetail() {
    const { id: projectId } = useParams<{ id: string }>()
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const sourceParam = searchParams.get('source')
    const sourceGroup = sourceParam && ['import', 'generated', 'novel', 'linked'].includes(sourceParam) ? sourceParam : ''
    const queryClient = useQueryClient()

    const rawView = searchParams.get('view') || 'episodes'
    const activeView = rawView === 'atlas' ? 'characters' : rawView === 'world' ? 'story' : rawView
    const mode = searchParams.get('mode')
    const [pitViewMode, setPitViewMode] = useState<'timeline' | 'table'>('timeline')
    const [showImport, setShowImport] = useState(false)
    const [showContinue, setShowContinue] = useState(false)
    const [showCreatePit, setShowCreatePit] = useState(false)
    const [showResolvePit, setShowResolvePit] = useState(false)
    const [resolvingPit, setResolvingPit] = useState<Pit | null>(null)
    const selectedBranch = searchParams.get('branch') || undefined
    const [uploadFiles, setUploadFiles] = useState<File[]>([])

    const [canonDraft, setCanonDraft] = useState<string | null>(null)
    const [canonValid, setCanonValid] = useState(true)
    const [longSummaryDraft, setLongSummaryDraft] = useState('')
    const [editingSummary, setEditingSummary] = useState(false)

    const [ragQuery, setRagQuery] = useState('')
    const [ragResults, setRagResults] = useState<Array<{ score: number; payload: Record<string, unknown> }>>([])
    const [pitStatusFilter, setPitStatusFilter] = useState<string | undefined>('open')
    const [batchTaskNotice, setBatchTaskNotice] = useState<string | null>(null)
    const [understandConcurrency, setUnderstandConcurrency] = useState<number | undefined>(undefined)
    const prevUnderstoodRef = useRef<number | null>(null)
    const prevActiveUnderstandRef = useRef<boolean>(false)

    const [continueForm, setContinueForm] = useState({
        base_episode_id: '',
        tone: 'main',
        context_profile: 'quality' as 'quality' | 'balanced' | 'cost',
        custom_instructions: '',
        title: '',
        image_backend: undefined as string | undefined,
        image_model: undefined as string | undefined,
        image_size: '1024x1024',
    })

    const [showCreateBranch, setShowCreateBranch] = useState(false)
    const [showFork, setShowFork] = useState(false)
    const [showDiff, setShowDiff] = useState(false)
    const [showMerge, setShowMerge] = useState(false)
    const [diffResult, setDiffResult] = useState<DiffResponse | null>(null)
    const [mergeItems, setMergeItems] = useState<MergeItem[]>([])
    const [mergeSourceBranch, setMergeSourceBranch] = useState('')
    const [mergeTargetBranch, setMergeTargetBranch] = useState('')

    const [assetTypeFilter, setAssetTypeFilter] = useState<string | undefined>()
    const [assetViewMode, setAssetViewMode] = useState<'gallery' | 'table'>('gallery')
    const [showCreateAsset, setShowCreateAsset] = useState(false)
    const [editingAsset, setEditingAsset] = useState<Asset | null>(null)
    const [showClusterResult, setShowClusterResult] = useState(false)
    const [clusterData, setClusterData] = useState<AssetClusterResponse | null>(null)
    const [showSimilar, setShowSimilar] = useState(false)
    const [similarAssets, setSimilarAssets] = useState<AssetClusterItem[]>([])
    const [imageAsset, setImageAsset] = useState<Asset | null>(null)
    const [uploadImageKind, setUploadImageKind] = useState<string>('reference')
    const fileInputRef = useRef<HTMLInputElement>(null)
    const uploadAsPrimary = useRef(false)
    const [selectedAssetIds, setSelectedAssetIds] = useState<string[]>([])
    const [showAssetMerge, setShowAssetMerge] = useState(false)

    const [episodePage, setEpisodePage] = useState(1)
    const [episodePageSize, setEpisodePageSize] = useState(50)
    const [assetPage, setAssetPage] = useState(1)
    const assetPageSize = 48
    const [pitPage, setPitPage] = useState(1)
    const [pitPageSize, setPitPageSize] = useState(50)

    const { data: project, isLoading: projectLoading, isError: projectError } = useQuery({
        queryKey: ['project', projectId],
        queryFn: () => projectService.get(projectId!),
        enabled: !!projectId,
        refetchInterval: batchTaskNotice ? 4000 : false,
    })

    const { data: branches, isError: branchesError } = useQuery({
        queryKey: ['branches', projectId],
        queryFn: () => branchService.list(projectId!),
        enabled: !!projectId,
    })

    const unfilteredPage = sourceGroup ? 1 : episodePage
    const { data: episodesData, isLoading: episodesLoading, isError: episodesError } = useQuery({
        queryKey: ['episodes', projectId, selectedBranch, unfilteredPage, episodePageSize],
        queryFn: () => episodeService.list(projectId!, selectedBranch, { page: unfilteredPage, page_size: episodePageSize }),
        enabled: !!projectId,
        refetchInterval: batchTaskNotice ? 3500 : false,
    })

    const filtered = useQuery({
        queryKey: ['episodes', projectId, selectedBranch, episodePage, episodePageSize, sourceGroup],
        queryFn: () => episodeService.list(projectId!, selectedBranch, {
            page: episodePage, page_size: episodePageSize, source_group: sourceGroup,
        }),
        enabled: Boolean(projectId && sourceGroup && activeView === 'episodes'),
        refetchInterval: batchTaskNotice ? 3500 : false,
    })
    const directory = sourceGroup ? filtered.data : episodesData

    const { data: pitsData, isLoading: pitsLoading, isError: pitsError } = useQuery({
        queryKey: ['pits', projectId, pitStatusFilter, pitPage, pitPageSize],
        queryFn: () => pitService.list(projectId!, pitStatusFilter || undefined, { page: pitPage, page_size: pitPageSize }),
        enabled: !!projectId,
        refetchInterval: batchTaskNotice ? 4500 : false,
    })

    const { data: assetsData, isLoading: assetsLoading, isError: assetsError } = useQuery({
        queryKey: ['assets', projectId, assetTypeFilter, assetPage, assetPageSize],
        queryFn: () => assetService.list(projectId!, assetTypeFilter || undefined, { page: assetPage, page_size: assetPageSize }),
        enabled: !!projectId,
        refetchInterval: batchTaskNotice ? 4500 : false,
    })

    const { data: assetImagesData, isLoading: assetImagesLoading } = useQuery({
        queryKey: ['asset-images', imageAsset?.id],
        queryFn: () => assetImageService.list(imageAsset!.id),
        enabled: !!imageAsset,
    })

    const activeBranchIdForProgress = selectedBranch || branches?.find((b) => b.is_default)?.id
    const { data: understandProgress } = useQuery({
        queryKey: ['understand-progress', projectId, activeBranchIdForProgress],
        queryFn: () => generationService.getUnderstandProgress(projectId!, activeBranchIdForProgress),
        enabled: !!projectId,
        refetchInterval: (query) => {
            const d = query.state.data
            if (d?.active || batchTaskNotice) return 2500
            return 15000
        },
    })

    useEffect(() => {
        if (!understandProgress) return
        const curDone = understandProgress.understood_count
        const curActive = understandProgress.active
        if (prevUnderstoodRef.current !== null && curDone !== prevUnderstoodRef.current) {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
        }
        if (prevActiveUnderstandRef.current && !curActive) {
            setBatchTaskNotice(null)
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
        }
        prevUnderstoodRef.current = curDone
        prevActiveUnderstandRef.current = curActive
    }, [understandProgress, projectId, queryClient])

    const effectiveConcurrency = understandConcurrency ?? understandProgress?.concurrency ?? 1

    const defaultCanonText = useMemo(() => {
        if (!project) return '{}'
        const rawCanon = { ...(project.canon_rules || {}) }
        delete rawCanon.story_bible
        return JSON.stringify(rawCanon, null, 2)
    }, [project])
    const canonText = canonDraft ?? defaultCanonText

    const mainBranch = useMemo(
        () => branches?.find((b) => b.is_default) || branches?.[0],
        [branches],
    )

    const episodes = useMemo(() => episodesData?.items || [], [episodesData])
    const unanalyzedCount = useMemo(
        () => episodes.filter((e) => e.status === 'imported').length,
        [episodes],
    )
    const understoodCount = useMemo(
        () => episodes.filter((e) => ['understood', 'scripted', 'rendered', 'published'].includes(e.status)).length,
        [episodes],
    )

    const activeBatchNotice = batchTaskNotice && unanalyzedCount > 0 ? batchTaskNotice : null

    const continuationEpisodes = [...new Map([...episodes, ...(directory?.items || [])].map(item => [item.id, item])).values()]
    const continuationBase = continuationEpisodes.find(item => item.id === continueForm.base_episode_id)
    const linkedBase = Boolean(continuationBase?.continuation_plan_id || continuationBase?.source_series_id)

    // Default base episode for Continue modal = latest episode on branch
    const openContinueModal = (presetEpisodeId?: string) => {
        const defaultEp =
            (presetEpisodeId && continuationEpisodes.find((e) => e.id === presetEpisodeId)) ||
            [...episodes].reverse().find((e) => ['understood', 'published'].includes(e.status)) ||
            episodes[episodes.length - 1]
        setContinueForm((prev) => ({
            ...prev,
            base_episode_id: defaultEp?.id || '',
        }))
        setShowContinue(true)
    }

    const epLabelById = useMemo(() => {
        const m: Record<string, string> = {}
        for (const ep of episodes) {
            m[ep.id] = `第 ${ep.label || ep.number} 话`
        }
        return m
    }, [episodes])

    const uploadImageMutation = useMutation({
        mutationFn: ({ assetId, file, kind, primary }: { assetId: string; file: File; kind: string; primary: boolean }) =>
            assetImageService.upload(assetId, file, kind, primary),
        onSuccess: (image, { primary }) => {
            queryClient.invalidateQueries({ queryKey: ['asset-images', image.asset_id] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            Toast.success(primary ? '已上传并设为主图' : '参考图已上传')
        },
        onError: () => {},
    })

    const deleteImageMutation = useMutation({
        mutationFn: (imageId: string) => assetImageService.remove(imageId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['asset-images', imageAsset?.id] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
        },
        onError: () => {},
    })

    const setPrimaryImageMutation = useMutation({
        mutationFn: (imageId: string) => assetImageService.setPrimary(imageId),
        onSuccess: (image) => {
            queryClient.invalidateQueries({ queryKey: ['asset-images', image.asset_id] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            Toast.success('已设为主图，后续出图将优先使用')
        },
        onError: () => {},
    })

    const importMutation = useMutation({
        mutationFn: async (data: {
            branch_id: string
            number: number
            label?: string
            title?: string
            category?: string
            auto_understand?: boolean
            files: File[]
        }) => {
            const formData = new FormData()
            formData.append('branch_id', data.branch_id)
            formData.append('number', String(data.number))
            if (data.label) formData.append('label', data.label)
            if (data.title) formData.append('title', data.title)
            if (data.category) formData.append('category', data.category)
            if (data.auto_understand) formData.append('auto_understand', 'true')
            data.files.forEach((f) => formData.append('files', f))
            return episodeService.importFiles(projectId!, formData)
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            setShowImport(false)
            setUploadFiles([])
            Toast.success('章节已导入')
        },
        onError: () => {},
    })

    const batchUnderstandMutation = useMutation({
        mutationFn: (force: boolean) =>
            generationService.triggerBatchUnderstand({
                project_id: projectId!,
                branch_id: selectedBranch || mainBranch?.id,
                force,
                concurrency: effectiveConcurrency,
            }),
        onSuccess: (res) => {
            if (res.total === 0) {
                Toast.info('当前分支没有待理解的新章节')
                return
            }
            setBatchTaskNotice(
                `正在按话数顺序理解全书（共 ${res.total} 话，并发 x${res.concurrency}），人物设定、主线脉络与伏笔将自动跨话传递...`,
            )
            Toast.success(`已提交 ${res.total} 话按序理解任务（单话并发 x${res.concurrency}）`)
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['understand-progress', projectId] })
        },
        onError: () => {},
    })

    const singleUnderstandMutation = useMutation({
        mutationFn: (episodeId: string) => generationService.triggerUnderstand(episodeId, effectiveConcurrency),
        onSuccess: () => {
            Toast.success(`已启动本话多模态理解（并发 x${effectiveConcurrency}）`)
            setBatchTaskNotice('正在执行章节多模态剧情与人物识别...')
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['understand-progress', projectId] })
        },
        onError: () => {},
    })

    const continueMutation = useMutation({
        mutationFn: () => {
            const baseEpisode = continuationBase
            if (!baseEpisode || linkedBase) return Promise.reject(new Error('请选择作为续画起点的基础章节'))
            return generationService.triggerContinue({
                project_id: projectId!,
                branch_id: baseEpisode.branch_id,
                base_episode_number: baseEpisode.number,
                tone: continueForm.tone,
                context_profile: continueForm.context_profile,
                custom_instructions: continueForm.custom_instructions || undefined,
                title: continueForm.title || undefined,
                image_backend: continueForm.image_backend,
                image_model: continueForm.image_model,
                image_size: continueForm.image_size || '1024x1024',
            })
        },
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            setShowContinue(false)
            Toast.success('全流程续画流水线已启动')
            navigate(`/projects/${projectId}/episodes/${data.episode_id}/generate`)
        },
        onError: () => {},
    })

    const createPitMutation = useMutation({
        mutationFn: (data: {
            title: string
            description?: string
            priority?: number
            introduced_episode_id: string
            trigger_hint?: string
        }) => pitService.create(projectId!, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            setShowCreatePit(false)
            Toast.success('伏笔已记录')
        },
        onError: () => {},
    })

    const resolvePitMutation = useMutation({
        mutationFn: (data: { pitId: string; resolvedEpisodeId: string }) =>
            pitService.resolve(data.pitId, data.resolvedEpisodeId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            setShowResolvePit(false)
            setResolvingPit(null)
            Toast.success('伏笔已标记为回收')
        },
        onError: () => {},
    })

    const deleteEpisodeMutation = useMutation({
        mutationFn: (episodeId: string) => episodeService.delete(episodeId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            Toast.success('章节已删除')
        },
        onError: () => {},
    })

    const createBranchMutation = useMutation({
        mutationFn: (data: { name: string; description?: string }) => branchService.create(projectId!, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            setShowCreateBranch(false)
            Toast.success('分支已创建')
        },
        onError: () => {},
    })

    const deleteBranchMutation = useMutation({
        mutationFn: (branchId: string) => branchService.delete(branchId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            Toast.success('分支已删除')
        },
        onError: () => {},
    })

    const forkMutation = useMutation({
        mutationFn: (data: { episode_id: string; branch_name: string; description?: string }) =>
            branchService.fork(projectId!, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            setShowFork(false)
            Toast.success('已从指定章节派生平行世界线分支')
        },
        onError: () => {},
    })

    const diffMutation = useMutation({
        mutationFn: (data: { source_branch_id: string; target_branch_id: string; episode_number?: number }) =>
            branchService.diff(projectId!, data),
        onSuccess: (data) => {
            setDiffResult(data)
        },
        onError: () => {},
    })

    const mergeMutation = useMutation({
        mutationFn: (data: { source_branch_id: string; target_branch_id: string; items: MergeItem[] }) =>
            branchService.merge(projectId!, data),
        onSuccess: (data) => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            setShowMerge(false)
            setDiffResult(null)
            setMergeItems([])
            if (data.errors.length > 0) {
                Toast.warning(`已合并 ${data.merged_items.length} 项，警告：${data.errors.join(', ')}`)
            } else {
                Toast.success(`成功合并 ${data.merged_items.length} 项变更`)
            }
        },
        onError: () => {},
    })

    const createAssetMutation = useMutation({
        mutationFn: (data: { type: string; name: string; description?: string; visual_tags?: string }) => {
            const vtags = (data.visual_tags || '')
                .split(/[,，]/)
                .map((s) => s.trim())
                .filter(Boolean)
            return assetService.create(projectId!, {
                type: data.type,
                name: data.name.trim(),
                description: data.description,
                tags: vtags.length ? { visual_tags: vtags } : undefined,
            })
        },
        onSuccess: (asset) => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            setShowCreateAsset(false)
            setUploadImageKind('reference')
            setImageAsset(asset)
            Toast.success('视觉资产已创建')
        },
        onError: () => {},
    })

    const updateAssetMutation = useMutation({
        mutationFn: (data: { assetId: string; updates: { name?: string; description?: string; tags?: Record<string, unknown> } }) =>
            assetService.update(data.assetId, data.updates),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            setEditingAsset(null)
            Toast.success('资产信息已保存')
        },
        onError: () => {},
    })

    const deleteAssetMutation = useMutation({
        mutationFn: (assetId: string) => assetService.delete(assetId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            Toast.success('资产已删除')
        },
        onError: () => {},
    })

    const clusterMutation = useMutation({
        mutationFn: () => assetService.cluster(projectId!, assetTypeFilter),
        onSuccess: (data) => {
            setClusterData(data)
            setShowClusterResult(true)
        },
        onError: () => {},
    })

    const assetMergeMutation = useMutation({
        mutationFn: (data: { source_asset_ids: string[]; target_name: string; target_description?: string }) =>
            assetService.merge(projectId!, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            setShowAssetMerge(false)
            setSelectedAssetIds([])
            Toast.success('同名/相似资产已合并')
        },
        onError: () => {},
    })

    const updateLanguageMutation = useMutation({
        mutationFn: (language: string) => projectService.update(projectId!, { language }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
            Toast.success('记忆与输出偏好语言已更新')
        },
        onError: () => {},
    })

    const consolidateMemoryMutation = useMutation({
        mutationFn: () => memoryService.consolidate(projectId!),
        onSuccess: (res) => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            Toast.success(res.summary || '记忆库整理完成')
        },
        onError: () => {},
    })

    if (projectLoading) return <PageSkeleton />
    if (projectError) return <LoadError text="作品信息加载失败，请稍后刷新重试。" />
    if (!project) return <EmptyState title="未找到该连载项目" />

    const hasSourceMemory = project.workspace_kind === 'novel' || project.workspace_kind === 'mixed'
    if ((activeView === 'pits' || activeView === 'story') && hasSourceMemory
        && (mode === 'source' || (project.workspace_kind === 'novel' && mode !== 'continuation'))) {
        return <NovelSourceMemory project={project} view={activeView} />
    }

    const storyBible = project.canon_rules?.story_bible
    const mainPlot = storyBible?.main_plot
    const coreRules = storyBible?.core_rules || []
    const discoveredRules = storyBible?.discovered_rules || []
    const arcSummaries = storyBible?.arc_summaries || []

    const handleDiffForMerge = (sourceId: string, targetId: string) => {
        setMergeSourceBranch(sourceId)
        setMergeTargetBranch(targetId)
        diffMutation.mutate(
            { source_branch_id: sourceId, target_branch_id: targetId },
            {
                onSuccess: (data) => {
                    const items: MergeItem[] = []
                    data.episodes.forEach((ep) => {
                        if (ep.source_episode_id && ep.source_status && !ep.target_status) {
                            items.push({ item_type: 'episode', source_id: ep.source_episode_id, action: 'adopt' })
                        }
                    })
                    data.assets.forEach((asset) => {
                        if (asset.asset_id && asset.in_source && !asset.in_target) {
                            items.push({ item_type: 'asset', source_id: asset.asset_id, action: 'adopt' })
                        }
                    })
                    data.pits.forEach((pit) => {
                        if (pit.source_pit_id && pit.status_source && !pit.status_target) {
                            items.push({ item_type: 'pit', source_id: pit.source_pit_id, action: 'adopt' })
                        }
                    })
                    setMergeItems(items)
                },
            },
        )
    }

    const episodeColumns = [
        {
            title: '话数',
            dataIndex: 'label',
            key: 'label',
            width: 100,
            render: (text: string, record: Episode) => (
                <span className="mf-num text-[13px] font-semibold text-[var(--text-primary)]">
                    {formatEpisodeLabel(text, record.number)}
                </span>
            ),
        },
        {
            title: '章节标题',
            dataIndex: 'title',
            key: 'title',
            width: 240,
            render: (text: string, record: Episode) => (
                <span
                    className="text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--accent)] cursor-pointer transition-colors"
                    onClick={() => navigate(`/projects/${projectId}/episodes/${record.id}`)}
                >
                    {text || '（未命名章节）'}
                </span>
            ),
        },
        {
            title: '类型',
            dataIndex: 'category',
            key: 'category',
            width: 84,
            render: (text: string) => (
                <span className="text-[13px] text-[var(--text-secondary)]">{CATEGORY_LABELS[text] || text}</span>
            ),
        },
        {
            title: '来源',
            dataIndex: 'source',
            key: 'source',
            width: 134,
            render: (text: string, record: Episode) => (
                <span className="text-[13px] text-[var(--text-secondary)]">{record.continuation_plan_id || record.source_series_id ? '原著续画' : SOURCE_LABELS[text] || '漫画原作'}</span>
            ),
        },
        {
            title: '当前状态',
            dataIndex: 'status',
            key: 'status',
            width: 150,
            render: (text: string, record: Episode) => {
                const isRunning =
                    understandProgress?.active &&
                    (understandProgress.current_episode_id === record.id ||
                        (understandProgress.active_episode_ids || []).includes(record.id))
                const isQueued =
                    understandProgress?.active && (understandProgress.queued_episode_ids || []).includes(record.id)
                if (isRunning) {
                    const pct = understandProgress?.episode_pct ?? 0
                    return (
                        <Tooltip content={understandProgress?.phase_label || '正在执行多模态剧情理解...'}>
                            <Tag color="violet">
                                <span role="status" className="inline-flex items-center gap-1.5 mf-num">
                                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-current" />
                                    <span>理解中 {pct}%</span>
                                </span>
                            </Tag>
                        </Tooltip>
                    )
                }
                if (isQueued) {
                    return <Tag color="amber">排队等待理解</Tag>
                }
                const m = STATUS_META[text]
                return <Tag color={m?.color || ('default' as TagColor)}>{m?.label || text}</Tag>
            },
        },
        {
            title: '更新时间',
            dataIndex: 'updated_at',
            key: 'updated_at',
            width: 120,
            render: (text: string) => (
                <span className="mf-num text-[13px] text-[var(--text-muted)]">{formatDate(text)}</span>
            ),
        },
        {
            title: '操作',
            key: 'actions',
            width: 330,
            render: (_: unknown, record: Episode) => {
                const isRunning =
                    understandProgress?.active &&
                    (understandProgress.current_episode_id === record.id ||
                        (understandProgress.active_episode_ids || []).includes(record.id))
                const isQueued =
                    understandProgress?.active && (understandProgress.queued_episode_ids || []).includes(record.id)
                return (
                    <div className="flex flex-nowrap items-center gap-1.5 whitespace-nowrap">
                        <Button
                            size="small"
                            theme="light"
                            onClick={() => navigate(`/projects/${projectId}/episodes/${record.id}`)}
                        >
                            阅读与解析
                        </Button>
                        {record.status === 'imported' && (
                            <Button
                                size="small"
                                theme="light"
                                type="primary"
                                icon={<IconBolt />}
                                loading={isRunning || singleUnderstandMutation.isPending}
                                disabled={isRunning || isQueued}
                                onClick={() => singleUnderstandMutation.mutate(record.id)}
                            >
                                {isRunning ? '理解中...' : isQueued ? '排队中' : '理解本话'}
                            </Button>
                        )}
                        {['generated', 'novel'].includes(record.source) && (
                            <Button
                                size="small"
                                theme="light"
                                onClick={() => navigate(`/projects/${projectId}/episodes/${record.id}/generate`)}
                            >
                                分镜工坊
                            </Button>
                        )}
                        {(canStartNovelContinuation(record) || ['understood', 'published'].includes(record.status)) && (
                            <Button
                                size="small"
                                theme="borderless"
                                icon={<IconForward />}
                                onClick={() => openContinueModal(record.id)}
                            >
                                续画
                            </Button>
                        )}
                        <Button
                            size="small"
                            type="danger"
                            theme="borderless"
                            icon={<IconDelete />}
                            aria-label="删除章节"
                            onClick={() => {
                                Modal.confirm({
                                    title: '确认删除该章节？',
                                    content: `将删除“第 ${record.label} 话 ${record.title || ''}”，关联伏笔状态将自动安全回退。`,
                                    onOk: () => deleteEpisodeMutation.mutate(record.id),
                                })
                            }}
                        />
                    </div>
                )
            },
        },
    ]

    const pitColumns = [
        {
            title: '优先级',
            dataIndex: 'priority',
            key: 'priority',
            width: 110,
            render: (prio: number) => (
                <span className="text-[13px] text-[var(--text-primary)]">
                    {prio >= 8 ? '主线核心' : prio >= 4 ? '重要支线' : '细节线索'}
                    <span className="mf-num ml-1 text-[var(--text-muted)]">({prio})</span>
                </span>
            ),
        },
        {
            title: '伏笔与悬念详情',
            dataIndex: 'title',
            key: 'title',
            render: (_: string, record: Pit) => {
                const { summary, clues } = splitPitClues(record.description || record.title)
                return (
                    <div className="space-y-1.5 py-1">
                        <div className="text-[14px] font-semibold text-[var(--text-primary)]">{record.title}</div>
                        {summary && summary !== record.title && (
                            <div className="text-[12px] leading-relaxed text-[var(--text-secondary)]">{summary}</div>
                        )}
                        {clues.length > 0 && (
                            <div className="space-y-1 pt-1">
                                {clues.map((c, idx) => (
                                    <div
                                        key={idx}
                                        className="rounded bg-[var(--bg-elevated)] px-2 py-1.5 text-[12px] leading-relaxed text-[var(--text-secondary)]"
                                    >
                                        {c}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>
                )
            },
        },
        {
            title: '状态',
            dataIndex: 'status',
            key: 'status',
            width: 110,
            render: (text: string) => {
                const m = PIT_STATUS_META[text]
                return <Tag color={m?.color || ('default' as TagColor)}>{m?.label || text}</Tag>
            },
        },
        {
            title: '埋设 / 回收章节',
            dataIndex: 'introduced_episode_id',
            key: 'introduced_episode_id',
            width: 160,
            render: (introId: string, record: Pit) => (
                <div className="space-y-1 text-[12px]">
                    <div>
                        <span className="text-[var(--text-muted)]">埋设：</span>
                        <span
                            className="mf-link cursor-pointer"
                            onClick={() => navigate(`/projects/${projectId}/episodes/${introId}`)}
                        >
                            {epLabelById[introId] || '查看章节'}
                        </span>
                    </div>
                    {record.resolved_episode_id && (
                        <div>
                            <span className="text-[var(--text-muted)]">回收：</span>
                            <span
                                className="text-[var(--status-ok)] hover:underline cursor-pointer"
                                onClick={() => navigate(`/projects/${projectId}/episodes/${record.resolved_episode_id}`)}
                            >
                                {epLabelById[record.resolved_episode_id] || '查看章节'}
                            </span>
                        </div>
                    )}
                </div>
            ),
        },
        {
            title: '回收触发条件',
            dataIndex: 'trigger_hint',
            key: 'trigger_hint',
            width: 220,
            render: (text: string) => (
                <span className="text-[12px] text-[var(--text-muted)]">{text || '暂无'}</span>
            ),
        },
        {
            title: '操作',
            key: 'actions',
            width: 110,
            render: (_: unknown, record: Pit) =>
                record.status === 'open' ? (
                    <Button
                        size="small"
                        theme="light"
                        type="primary"
                        onClick={() => {
                            setResolvingPit(record)
                            setShowResolvePit(true)
                        }}
                    >
                        标记回收
                    </Button>
                ) : null,
        },
    ]

    const branchColumns = [
        {
            title: '分支名称',
            dataIndex: 'name',
            key: 'name',
            render: (text: string, record: Branch) => (
                <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                    {text}
                    {record.is_default && <Tag size="small">主世界线</Tag>}
                </span>
            ),
        },
        {
            title: '分支说明',
            dataIndex: 'description',
            key: 'description',
            render: (t: string) => <span className="text-[13px] text-[var(--text-secondary)]">{t || '暂无'}</span>,
        },
        {
            title: '章节数',
            dataIndex: 'episode_count',
            key: 'episode_count',
            width: 90,
            render: (t: number) => <span className="mf-num text-[13px]">{t ?? 0}</span>,
        },
        {
            title: '最新话数',
            dataIndex: 'latest_episode_number',
            key: 'latest_episode_number',
            width: 110,
            render: (t: number | null) => (
                <span className="mf-num text-[13px]">{t != null ? `第 ${Number(t)} 话` : '暂无'}</span>
            ),
        },
        {
            title: '派生自',
            dataIndex: 'base_branch_id',
            key: 'base_branch_id',
            width: 130,
            render: (t: string) => {
                if (!t) return <span className="text-[13px] text-[var(--text-secondary)]">暂无</span>
                const b = branches?.find((item) => item.id === t)
                return <span className="text-[13px] text-[var(--text-secondary)]">{b ? b.name : t}</span>
            },
        },
        {
            title: '操作',
            key: 'actions',
            width: 100,
            render: (_: unknown, record: Branch) =>
                !record.is_default ? (
                    <Button
                        size="small"
                        type="danger"
                        theme="light"
                        icon={<IconDelete />}
                        aria-label="删除分支"
                        loading={deleteBranchMutation.isPending}
                        onClick={() => {
                            Modal.confirm({
                                title: '删除平行分支',
                                content: `确认删除分支 "${record.name}" 及其下属章节？`,
                                onOk: () => deleteBranchMutation.mutate(record.id),
                            })
                        }}
                    />
                ) : null,
        },
    ]

    const assets = assetsData?.items || []
    const isFullBleedAtlas =
        activeView === 'characters' ||
        activeView === 'qa' ||
        (activeView === 'pits' && pitViewMode === 'timeline')
    // The pits table renders inside the full-bleed shell, so it owns its scrolling and padding.
    const isPitsTable = activeView === 'pits' && pitViewMode === 'table'
    const directoryLoading = sourceGroup ? filtered.isLoading : episodesLoading
    const directoryError = sourceGroup ? filtered.isError : episodesError
    const directoryEmpty = !directoryLoading && !directoryError && (directory?.items?.length || 0) === 0

    return (
        <div
            className={
                isFullBleedAtlas
                    ? 'h-full w-full flex flex-col overflow-hidden'
                    : isPitsTable
                      ? 'h-full overflow-y-auto'
                      : undefined
            }
        >
            {isFullBleedAtlas ? (
                <div className="flex-1 min-h-0 flex flex-col">
                    {activeView === 'pits' && (
                        <div className="mf-toolbar shrink-0 justify-between">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[13px] text-[var(--text-muted)] truncate">
                                    {hasSourceMemory ? '续作伏笔时间线' : '伏笔追踪时间线'}
                                </span>
                                <span className="mf-num shrink-0 text-[13px] text-[var(--text-muted)]">
                                    {pitsData?.total || 0} 条{pitStatusFilter === 'open' ? '待回收' : ''}
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                {hasSourceMemory && (
                                    <Link to="?view=pits&mode=source" className="mf-link text-[13px]">
                                        查看原著伏笔
                                    </Link>
                                )}
                                <Button size="small" theme="light" onClick={() => setPitViewMode('table')}>
                                    管理列表
                                </Button>
                                <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreatePit(true)}>
                                    手动埋设伏笔
                                </Button>
                            </div>
                        </div>
                    )}
                    <div className="flex-1 min-h-0 flex flex-col">
                        {projectId && (
                            <StoryAtlas
                                projectId={projectId}
                                defaultBranchId={selectedBranch}
                                mode={activeView as 'characters' | 'pits' | 'qa'}
                                novelCharacters={activeView === 'characters' && project.workspace_kind === 'novel'}
                            />
                        )}
                    </div>
                </div>
            ) : (
                <div className={isPitsTable ? 'max-w-[1380px] mx-auto px-6 py-6 space-y-6' : 'space-y-6'}>
                    {/* Page header: the work, its description, its figures, and the actions */}
                    <header className="space-y-3">
                        <div className="flex flex-col gap-4 xl:flex-row xl:items-start xl:justify-between">
                            <div className="min-w-0 flex-1 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    <h1 className="mf-title m-0 text-[24px]">{project.title}</h1>
                                    {storyBible?.art_style && <Tag>画风已锚定</Tag>}
                                    {projectTypeLabel(project).split(' / ').map((label) => (
                                        <Tag key={label}>{label}</Tag>
                                    ))}
                                </div>
                                <p className="m-0 max-w-[72ch] text-[14px] leading-relaxed text-[var(--text-secondary)]">
                                    {project.description || '导入连载章节并执行多模态理解后，系统将自动提取人物/道具/场景设定、主线脉络与伏笔。'}
                                </p>
                            </div>
                            <div className="flex shrink-0 flex-wrap items-center gap-2 xl:justify-end">
                                    <Button
                                        theme="light"
                                        icon={<IconLink />}
                                        onClick={() => navigate(`/projects/${projectId}/imports/mangadex`)}
                                    >
                                        MangaDex 抓取
                                    </Button>
                                    <Button theme="light" icon={<IconPlus />} onClick={() => setShowImport(true)}>
                                        导入章节
                                    </Button>
                                    <Tooltip content="单话内多模态读图与裁剪并发度（话间始终严格串行；高并发 API 服务商建议调至 3x～6x）">
                                        <Select
                                            size="default"
                                            aria-label="单话理解并发度"
                                            style={{ width: 142 }}
                                            value={effectiveConcurrency}
                                            onChange={(v) => setUnderstandConcurrency(Number(v) || 1)}
                                        >
                                            <Select.Option value={1}>并发 1x (串行)</Select.Option>
                                            <Select.Option value={2}>并发 2x</Select.Option>
                                            <Select.Option value={3}>并发 3x</Select.Option>
                                            <Select.Option value={4}>并发 4x</Select.Option>
                                            <Select.Option value={6}>并发 6x</Select.Option>
                                            <Select.Option value={8}>并发 8x</Select.Option>
                                        </Select>
                                    </Tooltip>
                                    <Button
                                        theme="light"
                                        icon={<IconBolt />}
                                        loading={batchUnderstandMutation.isPending}
                                        onClick={() => batchUnderstandMutation.mutate(false)}
                                    >
                                        一键理解全书{unanalyzedCount > 0 ? ` (${unanalyzedCount})` : ''}
                                    </Button>
                                    <Button
                                        icon={<IconForward />}
                                        theme={activeView === 'episodes' ? 'solid' : 'light'}
                                        disabled={episodes.length === 0}
                                        onClick={() => openContinueModal()}
                                    >
                                        续画下一话
                                    </Button>
                                    <DeleteProjectButton project={project} onDeleted={() => navigate('/projects', { replace: true })} />
                                </div>
                        </div>
                        <dl className="m-0 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                            <Stat label="连载" value={episodesData?.total || 0} unit="话" />
                            <Stat label="已理解" value={understandProgress?.understood_count ?? understoodCount} />
                            <Stat label="资产" value={assetsData?.total || 0} unit="项" />
                            <Stat label="伏笔" value={pitsData?.total || 0} unit="条" />
                            {mainPlot?.current_arc && (
                                <div className="flex min-w-0 items-baseline gap-1.5">
                                    <dt className="mf-label shrink-0">当前篇章</dt>
                                    <dd className="m-0 max-w-[48ch] truncate text-[13px] font-medium leading-[1.5] text-[var(--text-primary)]">
                                        {mainPlot.current_arc}
                                    </dd>
                                </div>
                            )}
                            <div className="ml-auto flex items-center gap-2">
                                <dt className="mf-label shrink-0">输出语言</dt>
                                <dd className="m-0">
                                    <Select
                                        size="small"
                                        aria-label="记忆与输出偏好语言"
                                        value={project.language || 'zh'}
                                        loading={updateLanguageMutation.isPending}
                                        onChange={(val) => updateLanguageMutation.mutate(String(val))}
                                        style={{ width: 112 }}
                                        optionList={[
                                            { value: 'zh', label: '简体中文' },
                                            { value: 'en', label: 'English' },
                                            { value: 'ja', label: '日本語' },
                                        ]}
                                    />
                                </dd>
                            </div>
                        </dl>
                    </header>

                    {/* Whole-book understanding progress */}
                    {understandProgress && understandProgress.total_episodes > 0 && (
                        <div className="mf-well px-4">
                            <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[12px]">
                                {understandProgress.active ? (
                                    <span role="status" className="flex shrink-0 items-center gap-2 font-medium text-[var(--text-primary)]">
                                        <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[var(--accent)]" />
                                        正在按序理解剧情
                                    </span>
                                ) : (
                                    <span className="shrink-0 font-medium text-[var(--text-primary)]">全书理解进度</span>
                                )}
                                <span className="mf-num shrink-0 text-[var(--text-secondary)]">
                                    {understandProgress.batch_total
                                        ? `批次 ${understandProgress.batch_completed ?? 0} / ${understandProgress.batch_total} 话`
                                        : `${understandProgress.understood_count} / ${understandProgress.total_episodes} 话`}
                                </span>
                                {understandProgress.batch_total && (
                                    <span className="mf-num shrink-0 text-[var(--text-muted)]">
                                        总库 {understandProgress.understood_count} / {understandProgress.total_episodes} 话
                                    </span>
                                )}
                                <span className="mf-num shrink-0 text-[var(--text-muted)]">
                                    并发 x{understandProgress.concurrency}
                                </span>
                                <div
                                    role="progressbar"
                                    aria-label="全书理解进度"
                                    aria-valuemin={0}
                                    aria-valuemax={100}
                                    aria-valuenow={Math.round(understandProgress.overall_pct)}
                                    className="h-1 min-w-[64px] flex-1 overflow-hidden rounded-full bg-[var(--bg-hover)]"
                                >
                                    <div
                                        className="h-full rounded-full"
                                        style={{
                                            width: `${Math.max(understandProgress.active ? 2 : 0, Math.min(100, understandProgress.overall_pct))}%`,
                                            backgroundColor: understandProgress.overall_pct >= 100 ? 'var(--status-ok)' : 'var(--accent)',
                                        }}
                                    />
                                </div>
                                <strong
                                    className="mf-num shrink-0 text-[13px] font-semibold"
                                    style={{
                                        color: understandProgress.overall_pct >= 100 ? 'var(--status-ok)' : 'var(--accent)',
                                    }}
                                >
                                    {understandProgress.overall_pct.toFixed(1)}%
                                </strong>
                            </div>

                            {understandProgress.active && understandProgress.current_episode_label && (
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pb-3 text-[12px] text-[var(--text-secondary)]">
                                    <span className="shrink-0">当前：第 {understandProgress.current_episode_label} 话</span>
                                    {understandProgress.phase_label && <span className="shrink-0">{understandProgress.phase_label}</span>}
                                    <span className="mf-num shrink-0">({understandProgress.episode_pct}%)</span>
                                    {typeof understandProgress.elapsed_sec === 'number' && (
                                        <span className="mf-num shrink-0">
                                            {Math.floor(understandProgress.elapsed_sec / 60)}m{String(understandProgress.elapsed_sec % 60).padStart(2, '0')}s
                                        </span>
                                    )}
                                    <span className="flex min-w-[200px] flex-1 items-center gap-2">
                                        <span className="shrink-0 text-[var(--text-muted)]">本话阶段进度</span>
                                        <span className="h-1 flex-1 overflow-hidden rounded-full bg-[var(--bg-hover)]">
                                            <span
                                                className="block h-full rounded-full bg-[var(--accent)]"
                                                style={{ width: `${Math.max(4, understandProgress.episode_pct)}%` }}
                                            />
                                        </span>
                                        <span className="mf-num shrink-0">{understandProgress.episode_pct}%</span>
                                    </span>
                                </div>
                            )}
                        </div>
                    )}

                    {activeBatchNotice && !understandProgress?.active && (
                        <Banner
                            type="info"
                            description={activeBatchNotice}
                            onClose={() => setBatchTaskNotice(null)}
                        />
                    )}

                    {/* VIEW: EPISODES */}
                    {activeView === 'episodes' && (
                        <section className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <RadioGroup
                                        aria-label="章节来源"
                                        type="button"
                                        value={sourceGroup}
                                        options={[
                                            { label: '全部章节', value: '' },
                                            { label: '漫画原作', value: 'import' },
                                            { label: '小说改编', value: 'novel' },
                                            { label: '自由续画', value: 'generated' },
                                            { label: '原著续画', value: 'linked' },
                                        ]}
                                        onChange={(e) => {
                                            const next = new URLSearchParams(searchParams)
                                            if (e.target.value) next.set('source', e.target.value)
                                            else next.delete('source')
                                            setEpisodePage(1)
                                            setSearchParams(next, { replace: true })
                                        }}
                                    />
                                    <div className="flex items-center gap-2">
                                        <span className="mf-label" id="episode-branch-label">
                                            世界线分支
                                        </span>
                                        <Select
                                            size="small"
                                            aria-labelledby="episode-branch-label"
                                            value={selectedBranch || ''}
                                            onChange={(v) => {
                                                const next = new URLSearchParams(searchParams)
                                                if (v) next.set('branch', String(v))
                                                else next.delete('branch')
                                                setEpisodePage(1)
                                                setSearchParams(next, { replace: true })
                                            }}
                                            style={{ width: 180 }}
                                        >
                                            <Select.Option value="">全部分支</Select.Option>
                                            {branches?.map((b) => (
                                                <Select.Option key={b.id} value={b.id}>
                                                    {b.name} {b.is_default ? '(默认)' : ''}
                                                </Select.Option>
                                            ))}
                                        </Select>
                                    </div>
                                </div>
                                <div className="flex items-center gap-2">
                                    <Link to={`/projects/${projectId}/continuations`} className="mf-link text-[13px]">原著续画方案</Link>
                                    {understoodCount > 0 && (
                                        <Button
                                            theme="light"
                                            loading={consolidateMemoryMutation.isPending}
                                            onClick={() => consolidateMemoryMutation.mutate()}
                                        >
                                            一键整理记忆库
                                        </Button>
                                    )}
                                    {episodes.length > 0 && (
                                        <Button
                                            theme="light"
                                            icon={<IconRefresh />}
                                            onClick={() => {
                                                Modal.confirm({
                                                    title: '重新按序理解全部章节？',
                                                    content: '将从第 1 话起按顺序重新分析本分支所有章节，刷新人物档案、主线与伏笔。',
                                                    onOk: () => batchUnderstandMutation.mutate(true),
                                                })
                                            }}
                                        >
                                            全分支重跑理解
                                        </Button>
                                    )}
                                </div>
                            </div>

                            {directoryError && <LoadError text="章节目录加载失败，请稍后刷新重试。" />}
                            {directoryLoading ? (
                                <TableSkeleton />
                            ) : directoryEmpty && !sourceGroup ? (
                                <div className="border-y border-[var(--border)]">
                                    <EmptyState title="还没有章节">
                                        <div>导入漫画章节或从 MangaDex 抓取后，这里会按话数列出目录。</div>
                                        <div className="flex gap-2 pt-2">
                                            <Button theme="light" icon={<IconPlus />} onClick={() => setShowImport(true)}>
                                                导入章节
                                            </Button>
                                            <Button
                                                theme="light"
                                                icon={<IconLink />}
                                                onClick={() => navigate(`/projects/${projectId}/imports/mangadex`)}
                                            >
                                                MangaDex 抓取
                                            </Button>
                                        </div>
                                    </EmptyState>
                                </div>
                            ) : (
                                <Table
                                    columns={episodeColumns}
                                    dataSource={directory?.items ?? []}
                                    empty="当前筛选下没有章节"
                                    scroll={{ x: 1150 }}
                                    rowKey="id"
                                    pagination={{
                                        currentPage: episodePage,
                                        pageSize: episodePageSize,
                                        total: directory?.total || 0,
                                        showTotal: true,
                                        onChange: (cp: number, ps: number) => {
                                            setEpisodePage(cp)
                                            setEpisodePageSize(ps)
                                        },
                                    }}
                                />
                            )}
                        </section>
                    )}

                    {/* VIEW: STORY BIBLE & MAIN PLOTLINE */}
                    {activeView === 'story' && (
                        <section className="max-w-[880px] space-y-6">
                            {hasSourceMemory && (
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <h2 className="mf-title m-0 text-[20px]">续作设定与剧情记忆</h2>
                                    <Link to="?view=story&mode=source" className="mf-link text-[14px]">
                                        查看原著事实与设定
                                    </Link>
                                </div>
                            )}

                            <div className="space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="space-y-1">
                                        <h2 className="mf-title m-0 text-[20px]">主线核心脉络与篇章追踪</h2>
                                        <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                            由多模态理解引擎随章节推进自动提炼，续画分镜时作为最高优先级叙事纲领注入
                                        </p>
                                    </div>
                                    {storyBible?.last_updated_episode && (
                                        <span className="mf-label shrink-0">
                                            同步至第 <span className="mf-num">{storyBible.last_updated_episode}</span> 话
                                        </span>
                                    )}
                                </div>

                                {!mainPlot?.core_conflict && !mainPlot?.current_arc ? (
                                    <EmptyState title="尚未提炼主线脉络">
                                        <div>请先导入章节并执行「一键理解全书」。</div>
                                    </EmptyState>
                                ) : (
                                    <dl className="m-0 divide-y divide-[var(--border)]">
                                        <FactRow term="全书核心矛盾">{mainPlot?.core_conflict || '暂无'}</FactRow>
                                        <FactRow term="当前所在篇章">{mainPlot?.current_arc || '暂无'}</FactRow>
                                        <FactRow term="主角当前目标">{mainPlot?.protagonist_goal || '暂无'}</FactRow>
                                        <FactRow term="下一话衔接钩子">{mainPlot?.next_hook || mainPlot?.arc_progress || '暂无'}</FactRow>
                                    </dl>
                                )}

                                {storyBible?.art_style && (
                                    <dl className="m-0 border-t border-[var(--border)] pt-3">
                                        <FactRow term="原作画风特征锚点">{storyBible.art_style}</FactRow>
                                    </dl>
                                )}
                            </div>

                            {coreRules.length > 0 && (
                                <dl className="m-0">
                                    <dt className="mf-label border-b border-[var(--border)] pb-2">
                                        奠基核心设定法则 <span className="mf-num">({coreRules.length})</span>
                                    </dt>
                                    <dd className="m-0">
                                        <ul className="m-0 list-none p-0 divide-y divide-[var(--border-subtle)]">
                                            {coreRules.map((rule, idx) => (
                                                <li key={idx} className="py-2.5 text-[14px] leading-[1.7] text-[var(--text-primary)]">
                                                    {rule}
                                                </li>
                                            ))}
                                        </ul>
                                    </dd>
                                </dl>
                            )}

                            {discoveredRules.length > 0 && (
                                <dl className="m-0">
                                    <dt className="mf-label border-b border-[var(--border)] pb-2">
                                        自动提炼的世界观与设定法则 <span className="mf-num">({discoveredRules.length})</span>
                                    </dt>
                                    <dd className="m-0">
                                        <ul className="m-0 list-disc space-y-2 p-0 pl-5 pt-2.5">
                                            {discoveredRules.map((rule, idx) => (
                                                <li key={idx} className="text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                                                    {rule}
                                                </li>
                                            ))}
                                        </ul>
                                    </dd>
                                </dl>
                            )}

                            {arcSummaries.length > 0 && (
                                <dl className="m-0">
                                    <dt className="mf-label border-b border-[var(--border)] pb-2">
                                        层级篇章压缩摘要 <span className="mf-num">({arcSummaries.length})</span>
                                    </dt>
                                    <dd className="m-0 divide-y divide-[var(--border-subtle)]">
                                        {arcSummaries.map((arc, idx) => (
                                            <div key={arc.key || idx} className="space-y-1 py-2.5">
                                                <div className="mf-num text-[13px] font-semibold text-[var(--text-primary)]">
                                                    第 {arc.start_episode} 至 {arc.end_episode} 话
                                                </div>
                                                <div className="text-[14px] leading-[1.7] text-[var(--text-secondary)]">{arc.summary}</div>
                                            </div>
                                        ))}
                                    </dd>
                                </dl>
                            )}

                            {/* Rolling long summary (editable) */}
                            <div className="space-y-2 border-t border-[var(--border)] pt-4">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="space-y-0.5">
                                        <h3 className="m-0 text-[14px] font-semibold text-[var(--text-primary)]">
                                            长程滚动剧情记忆 (Long Summary)
                                        </h3>
                                        <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                            按话数去重累积，超出预算时自动保真压缩关键状态与伏笔
                                        </p>
                                    </div>
                                    {!editingSummary ? (
                                        <Button
                                            size="small"
                                            theme="light"
                                            icon={<IconEdit />}
                                            onClick={() => {
                                                setLongSummaryDraft(project.long_summary || '')
                                                setEditingSummary(true)
                                            }}
                                        >
                                            修订摘要
                                        </Button>
                                    ) : (
                                        <div className="flex gap-2">
                                            <Button
                                                size="small"
                                                theme="light"
                                                onClick={() => {
                                                    setEditingSummary(false)
                                                    setLongSummaryDraft(project.long_summary || '')
                                                }}
                                            >
                                                取消
                                            </Button>
                                            <Button
                                                size="small"
                                                theme="solid"
                                                onClick={() => {
                                                    memoryService
                                                        .updateLongSummary(projectId!, longSummaryDraft)
                                                        .then(() => {
                                                            setEditingSummary(false)
                                                            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
                                                            Toast.success('长程摘要已保存')
                                                        })
                                                        .catch(() => {})
                                                }}
                                            >
                                                保存
                                            </Button>
                                        </div>
                                    )}
                                </div>
                                {editingSummary ? (
                                    <TextArea value={longSummaryDraft} onChange={setLongSummaryDraft} rows={8} />
                                ) : (
                                    <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                                        {project.long_summary || '暂无长程摘要，执行章节理解后自动生成。'}
                                    </p>
                                )}
                            </div>

                            {/* Manual canon rules + RAG search */}
                            <div className="grid grid-cols-1 gap-6 border-t border-[var(--border)] pt-4 lg:grid-cols-2">
                                <div className="space-y-2">
                                    <h3 className="m-0 text-[14px] font-semibold text-[var(--text-primary)]">
                                        作者硬设定 (Canon Rules JSON)
                                    </h3>
                                    <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                        人工录入不可违背的世界法则、战力体系或人物铁律（自动保留 story_bible）
                                    </p>
                                    <TextArea
                                        value={canonText}
                                        onChange={(val: string) => {
                                            setCanonDraft(val)
                                            try {
                                                JSON.parse(val)
                                                setCanonValid(true)
                                            } catch {
                                                setCanonValid(false)
                                            }
                                        }}
                                        rows={7}
                                        placeholder='{"魔法规则": "咏唱需要星之匣共鸣", "禁忌": "不可在白天开启阁楼暗门"}'
                                    />
                                    <div className="flex items-center gap-2">
                                        <Button
                                            theme="solid"
                                            size="small"
                                            disabled={!canonValid}
                                            onClick={() => {
                                                const parsed = JSON.parse(canonText)
                                                memoryService
                                                    .updateCanonRules(projectId!, parsed)
                                                    .then(() => {
                                                        setCanonDraft(null)
                                                        queryClient.invalidateQueries({ queryKey: ['project', projectId] })
                                                        Toast.success('硬设定已更新')
                                                    })
                                                    .catch(() => {})
                                            }}
                                        >
                                            保存硬设定
                                        </Button>
                                        {!canonValid && (
                                            <span className="text-[12px] text-[var(--status-danger)]">JSON 格式有误</span>
                                        )}
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <h3 className="m-0 text-[14px] font-semibold text-[var(--text-primary)]">
                                        跨章节剧情记忆检索 (RAG / 分词召回)
                                    </h3>
                                    <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                        输入人物、道具或事件关键词，测试跨话历史记忆召回效果
                                    </p>
                                    <div className="flex gap-2">
                                        <Input
                                            value={ragQuery}
                                            onChange={setRagQuery}
                                            aria-label="检索跨章节剧情记忆"
                                            placeholder="例如：星之匣 / 炎龙 / 冰精灵…"
                                        />
                                        <Button
                                            theme="light"
                                            icon={<IconSearch />}
                                            onClick={() => {
                                                if (!ragQuery.trim()) return
                                                memoryService
                                                    .searchRag(projectId!, ragQuery)
                                                    .then((res) => setRagResults(res.results))
                                                    .catch(() => {})
                                            }}
                                        >
                                            检索
                                        </Button>
                                    </div>
                                    <div className="max-h-56 space-y-2 overflow-y-auto pt-1">
                                        {ragResults.map((r, i) => (
                                            <div
                                                key={i}
                                                className="space-y-1 border-t border-[var(--border)] pt-2 first:border-t-0 first:pt-0"
                                            >
                                                <div className="flex items-center gap-2 text-[12px]">
                                                    {r.payload?.episode_number != null && (
                                                        <span className="mf-num font-semibold text-[var(--accent)]">
                                                            第 {String(r.payload.episode_number)} 话
                                                        </span>
                                                    )}
                                                    <span className="text-[var(--text-muted)]">
                                                        {String(r.payload?.type || 'memory')}
                                                    </span>
                                                    <span className="mf-num ml-auto text-[var(--text-muted)]">
                                                        {r.score?.toFixed(3)}
                                                    </span>
                                                </div>
                                                <div className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                                                    {String(r.payload?.content || '')}
                                                </div>
                                            </div>
                                        ))}
                                    </div>
                                </div>
                            </div>
                        </section>
                    )}

                    {/* VIEW: VISUAL ASSETS GALLERY */}
                    {activeView === 'assets' && (
                        <section className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                        size="small"
                                        aria-label="资产类型"
                                        value={assetTypeFilter || ''}
                                        onChange={(v) => {
                                            setAssetTypeFilter(v ? String(v) : undefined)
                                            setAssetPage(1)
                                        }}
                                        style={{ width: 160 }}
                                    >
                                        <Select.Option value="">全部资产类型</Select.Option>
                                        {ASSET_TYPE_OPTIONS.map((opt) => (
                                            <Select.Option key={opt.value} value={opt.value}>
                                                {opt.label}
                                            </Select.Option>
                                        ))}
                                    </Select>
                                    <RadioGroup
                                        type="button"
                                        buttonSize="small"
                                        aria-label="资产视图"
                                        value={assetViewMode}
                                        onChange={(e) => setAssetViewMode(e.target.value as 'gallery' | 'table')}
                                        options={[
                                            { label: '图鉴', value: 'gallery' },
                                            { label: '列表', value: 'table' },
                                        ]}
                                    />
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {selectedAssetIds.length >= 2 && (
                                        <Button
                                            size="small"
                                            theme="light"
                                            icon={<IconCopy />}
                                            onClick={() => setShowAssetMerge(true)}
                                        >
                                            合并选中 ({selectedAssetIds.length})
                                        </Button>
                                    )}
                                    <Button
                                        size="small"
                                        theme="light"
                                        icon={<IconSearch />}
                                        loading={clusterMutation.isPending}
                                        onClick={() => clusterMutation.mutate()}
                                    >
                                        相似聚类去重
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreateAsset(true)}>
                                        新增资产
                                    </Button>
                                </div>
                            </div>

                            {assetsError && <LoadError text="创作资产加载失败，请稍后刷新重试。" />}
                            {assetsLoading ? (
                                <AssetGridSkeleton />
                            ) : assets.length === 0 ? (
                                <EmptyState title="暂无资产记录">
                                    <div>理解漫画章节后会自动识别角色、关键道具与场景，并截取参考图；也可以手动新增。</div>
                                    <Button
                                        size="small"
                                        theme="light"
                                        icon={<IconPlus />}
                                        className="mt-2"
                                        onClick={() => setShowCreateAsset(true)}
                                    >
                                        新增资产
                                    </Button>
                                </EmptyState>
                            ) : assetViewMode === 'gallery' ? (
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                                    {assets.map((asset) => {
                                        const typeLabel = ASSET_TYPE_META[asset.type] || asset.type
                                        const epCount = Object.keys(asset.episode_ids || {}).length
                                        const vtags = asset.tags?.visual_tags || []
                                        const aliases = asset.tags?.aliases || []
                                        const checked = selectedAssetIds.includes(asset.id)
                                        return (
                                            <article
                                                key={asset.id}
                                                className={`flex flex-col overflow-hidden rounded-lg border transition-colors ${
                                                    checked
                                                        ? 'border-[var(--accent)] bg-[var(--accent-soft)]'
                                                        : 'border-[var(--border)] bg-[var(--bg-panel)] hover:border-[var(--text-muted)]'
                                                }`}
                                            >
                                                <button
                                                    type="button"
                                                    onClick={() => setImageAsset(asset)}
                                                    aria-label={`查看 ${asset.name} 的参考图`}
                                                    className="block w-full aspect-[3/4] cursor-pointer overflow-hidden bg-[var(--bg-elevated)] hover:bg-[var(--bg-hover)]"
                                                >
                                                    {asset.preview_image_path ? (
                                                        <img
                                                            src={storageFileUrl(asset.preview_image_path)}
                                                            alt={asset.name}
                                                            loading="lazy"
                                                            className="h-full w-full object-cover"
                                                        />
                                                    ) : (
                                                        <span className="flex h-full w-full items-center justify-center px-3 text-center">
                                                            <span className="mf-title text-[16px] text-[var(--text-secondary)]">
                                                                {asset.name}
                                                            </span>
                                                        </span>
                                                    )}
                                                </button>
                                                <div className="flex flex-1 flex-col gap-2 p-3">
                                                    <div className="flex items-start justify-between gap-2">
                                                        <h3
                                                            className="m-0 min-w-0 flex-1 truncate text-[14px] font-semibold leading-[1.4] text-[var(--text-primary)]"
                                                            title={asset.name}
                                                        >
                                                            {asset.name}
                                                        </h3>
                                                        <Checkbox
                                                            checked={checked}
                                                            aria-label={`选择 ${asset.name}`}
                                                            onChange={(e) => {
                                                                if (e.target.checked) {
                                                                    setSelectedAssetIds([...selectedAssetIds, asset.id])
                                                                } else {
                                                                    setSelectedAssetIds(selectedAssetIds.filter((id) => id !== asset.id))
                                                                }
                                                            }}
                                                        />
                                                    </div>
                                                    <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-[12px] text-[var(--text-muted)]">
                                                        <span>{typeLabel}</span>
                                                        {epCount > 0 && <span className="mf-num">{epCount} 话</span>}
                                                        {asset.tags?.role && <span>{asset.tags.role}</span>}
                                                        {aliases.length > 0 && (
                                                            <span className="truncate">别名：{aliases.join(' / ')}</span>
                                                        )}
                                                    </div>
                                                    <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]" title={asset.description || undefined}>
                                                        {asset.description ? brief(asset.description, 30) : '暂无外貌或设定描述'}
                                                    </p>
                                                    {asset.tags?.speech_style && (
                                                        <p className="m-0 text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                                                            <span className="font-medium text-[var(--text-primary)]">语气：</span>
                                                            {asset.tags.speech_style}
                                                        </p>
                                                    )}
                                                    {vtags.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                            {vtags.slice(0, 4).map((t, idx) => (
                                                                <span
                                                                    key={idx}
                                                                    className="rounded border border-[var(--border)] px-2 py-1.5 text-[12px] leading-[1.4] text-[var(--text-muted)]"
                                                                >
                                                                    {String(t)}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-3 py-2">
                                                    <div className="flex items-center gap-1">
                                                        <Button size="small" theme="light" onClick={() => setImageAsset(asset)}>
                                                            参考图 ({asset.image_count || 0})
                                                        </Button>
                                                        <Button size="small" theme="light" onClick={() => setEditingAsset(asset)}>
                                                            编辑
                                                        </Button>
                                                    </div>
                                                    <div className="flex items-center gap-1">
                                                        <Button
                                                            size="small"
                                                            theme="borderless"
                                                            icon={<IconSearch />}
                                                            aria-label="查看相似资产"
                                                            onClick={() => {
                                                                assetService
                                                                    .findSimilar(asset.id)
                                                                    .then((res) => {
                                                                        setSimilarAssets(res)
                                                                        setShowSimilar(true)
                                                                    })
                                                                    .catch(() => {})
                                                            }}
                                                        />
                                                        <Button
                                                            size="small"
                                                            type="danger"
                                                            theme="borderless"
                                                            icon={<IconDelete />}
                                                            aria-label={`删除 ${asset.name}`}
                                                            onClick={() => {
                                                                Modal.confirm({
                                                                    title: `确认删除资产 "${asset.name}"？`,
                                                                    onOk: () => deleteAssetMutation.mutate(asset.id),
                                                                })
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                            </article>
                                        )
                                    })}
                                </div>
                            ) : (
                                <Table
                                    rowKey="id"
                                    dataSource={assets}
                                    pagination={false}
                                    columns={[
                                        {
                                            title: '名称',
                                            dataIndex: 'name',
                                            key: 'name',
                                            width: 150,
                                            render: (t: string) => <span className="font-medium text-[var(--text-primary)]">{t}</span>,
                                        },
                                        {
                                            title: '类型',
                                            dataIndex: 'type',
                                            key: 'type',
                                            width: 110,
                                            render: (t: string) => (
                                                <span className="text-[var(--text-secondary)]">{ASSET_TYPE_META[t] || t}</span>
                                            ),
                                        },
                                        { title: '外貌与设定描述', dataIndex: 'description', key: 'description' },
                                        {
                                            title: '参考图',
                                            dataIndex: 'image_count',
                                            key: 'image_count',
                                            width: 90,
                                            render: (c: number) => <span className="mf-num">{c || 0} 张</span>,
                                        },
                                        {
                                            title: '操作',
                                            key: 'actions',
                                            width: 180,
                                            render: (_: unknown, record: Asset) => (
                                                <div className="flex gap-1">
                                                    <Button size="small" theme="light" onClick={() => setImageAsset(record)}>
                                                        参考图
                                                    </Button>
                                                    <Button size="small" theme="light" onClick={() => setEditingAsset(record)}>
                                                        编辑
                                                    </Button>
                                                </div>
                                            ),
                                        },
                                    ]}
                                />
                            )}
                        </section>
                    )}

                    {/* VIEW: PITS TABLE MODE */}
                    {isPitsTable && (
                        <section className="space-y-3">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex items-center gap-2">
                                    <span className="mf-label" id="pit-status-label">
                                        伏笔状态
                                    </span>
                                    <Select
                                        size="small"
                                        aria-labelledby="pit-status-label"
                                        value={pitStatusFilter ?? ''}
                                        onChange={(v) => {
                                            setPitStatusFilter(v ? String(v) : undefined)
                                            setPitPage(1)
                                        }}
                                        style={{ width: 150 }}
                                    >
                                        <Select.Option value="">全部伏笔</Select.Option>
                                        <Select.Option value="open">待回收伏笔</Select.Option>
                                        <Select.Option value="resolved">已回收伏笔</Select.Option>
                                        <Select.Option value="abandoned">已搁置</Select.Option>
                                    </Select>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {hasSourceMemory && (
                                        <Link to="?view=pits&mode=source" className="mf-link text-[13px]">
                                            查看原著伏笔
                                        </Link>
                                    )}
                                    <Button size="small" theme="light" onClick={() => setPitViewMode('timeline')}>
                                        返回时间线轨道视图
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreatePit(true)}>
                                        手动埋设新伏笔
                                    </Button>
                                </div>
                            </div>

                            {pitsError && <LoadError text="伏笔加载失败，请稍后刷新重试。" />}
                            {pitsLoading ? (
                                <TableSkeleton rows={4} />
                            ) : (
                                <Table
                                    columns={pitColumns}
                                    dataSource={pitsData?.items || []}
                                    rowKey="id"
                                    pagination={{
                                        currentPage: pitPage,
                                        pageSize: pitPageSize,
                                        total: pitsData?.total || 0,
                                        showTotal: true,
                                        onChange: (cp: number, ps: number) => {
                                            setPitPage(cp)
                                            setPitPageSize(ps)
                                        },
                                    }}
                                />
                            )}
                        </section>
                    )}

                    {/* VIEW: BRANCHES */}
                    {activeView === 'branches' && (
                        <section className="space-y-4">
                            {projectId && (
                                <StoryAtlas projectId={projectId} defaultBranchId={selectedBranch} mode="branches" />
                            )}

                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <p className="m-0 max-w-[60ch] text-[13px] text-[var(--text-muted)]">
                                    从选定章节派生分支续画 IF 剧情。成稿写回可能更新项目共享的故事圣经、资产和伏笔。
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button size="small" theme="light" icon={<IconCopy />} onClick={() => setShowFork(true)}>
                                        派生分支 (Fork)
                                    </Button>
                                    <Button
                                        size="small"
                                        theme="light"
                                        icon={<IconSearch />}
                                        onClick={() => {
                                            setDiffResult(null)
                                            setShowDiff(true)
                                        }}
                                    >
                                        对比差异
                                    </Button>
                                    <Button
                                        size="small"
                                        theme="light"
                                        onClick={() => {
                                            setDiffResult(null)
                                            setShowMerge(true)
                                        }}
                                    >
                                        合并成果
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreateBranch(true)}>
                                        新建空分支
                                    </Button>
                                </div>
                            </div>

                            {branchesError && <LoadError text="分支加载失败，请稍后刷新重试。" />}
                            <Table
                                columns={branchColumns}
                                dataSource={branches || []}
                                rowKey="id"
                                pagination={false}
                            />
                        </section>
                    )}

                    {/* VIEW: MODEL USAGE & IMAGE LOGS */}
                    {activeView === 'usage' && (
                        <section>
                            <UsagePanel projectId={projectId} />
                        </section>
                    )}
                </div>
            )}

            {/* MODAL: IMPORT EPISODE */}
            <Modal
                title="导入漫画章节 (图片或 ZIP)"
                visible={showImport}
                onCancel={() => {
                    setShowImport(false)
                    setUploadFiles([])
                }}
                footer={null}
            >
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        const formValues = values as unknown as ImportFormValues
                        importMutation.mutate({
                            branch_id: formValues.branch_id || mainBranch?.id || '',
                            number: formValues.number,
                            label: formValues.label || String(formValues.number),
                            title: formValues.title,
                            category: formValues.category,
                            auto_understand: formValues.auto_understand,
                            files: uploadFiles,
                        })
                    }}
                    initValues={{
                        branch_id: selectedBranch || mainBranch?.id,
                        number: episodes.length > 0 ? Math.floor(episodes[episodes.length - 1].number) + 1 : 1,
                        auto_understand: true,
                    }}
                >
                    <Form.Select field="branch_id" label="所属分支" style={{ width: '100%' }}>
                        {branches?.map((b) => (
                            <Select.Option key={b.id} value={b.id}>
                                {b.name}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.InputNumber
                            field="number"
                            label="排序序号"
                            min={0.01}
                            step={1}
                            style={{ width: '100%' }}
                            rules={[{ required: true }]}
                        />
                        <Form.Input field="label" label="展示话数 (如 12, 12.5, 番外1)" />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.Select field="category" label="章节分类" style={{ width: '100%' }} initValue="regular">
                            <Select.Option value="regular">正篇</Select.Option>
                            <Select.Option value="special">番外</Select.Option>
                            <Select.Option value="extra">加笔</Select.Option>
                        </Form.Select>
                        <Form.Input field="title" label="章节标题（可选）" />
                    </div>
                    <Form.Checkbox field="auto_understand" label="导入后立即执行多模态剧情理解（若一次导入多话，建议取消勾选后用「一键按序理解全书」）" />
                    <div className="mb-4">
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">漫画页面图片或单话 ZIP 压缩包</label>
                        <input
                            type="file"
                            multiple
                            accept="image/*,.zip"
                            onChange={(e) => e.target.files && setUploadFiles(Array.from(e.target.files))}
                            className="block w-full text-sm text-[var(--text-secondary)] file:mr-4 file:py-1.5 file:px-3 file:rounded-[4px] file:border file:border-[var(--border)] file:text-xs file:font-medium file:bg-[var(--bg-elevated)] file:text-[var(--text-primary)] hover:file:border-[var(--accent)]"
                        />
                        {uploadFiles.length > 0 && (
                            <div className="mt-1.5 text-[12px] text-[var(--accent)]">已选择 {uploadFiles.length} 个文件（将按文件名自然序排列页码）</div>
                        )}
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button onClick={() => setShowImport(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={importMutation.isPending}>
                            开始导入
                        </Button>
                    </div>
                </Form>
            </Modal>

            {/* MODAL: CONTINUE GENERATION */}
            <Modal
                title="续画下一话"
                visible={showContinue}
                onCancel={() => setShowContinue(false)}
                footer={null}
                width={560}
            >
                <div className="space-y-4">
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">接续自哪一话（严格截断未来剧透）</label>
                        <Select
                            value={continueForm.base_episode_id}
                            onChange={(v) => setContinueForm({ ...continueForm, base_episode_id: String(v || '') })}
                            style={{ width: '100%' }}
                            placeholder="选择基础章节"
                        >
                            {continuationEpisodes.map((e: Episode) => (
                                <Select.Option key={e.id} value={e.id}>
                                    第 {e.label} 话：{e.title || STATUS_META[e.status]?.label || e.status}
                                </Select.Option>
                            ))}
                        </Select>
                    </div>
                    <Button theme="solid"
                        disabled={!continuationBase || !canStartNovelContinuation(continuationBase)}
                        onClick={() => {
                            setShowContinue(false)
                            navigate(`/projects/${projectId}/episodes/${continueForm.base_episode_id}?continue=novel`)
                        }}>按原著续画</Button>
                    {!linkedBase && <>
                    <div className="space-y-1 border-t border-[var(--border)] pt-3">
                        <h3 className="m-0 text-[14px] font-semibold">自由续画</h3>
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">根据上话结尾、角色状态和未解伏笔编写并审校分镜。{CONTINUE_PAGE_ART}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">本话叙事基调</label>
                            <Select
                                value={continueForm.tone}
                                onChange={(v) => setContinueForm({ ...continueForm, tone: String(v || 'main') })}
                                style={{ width: '100%' }}
                            >
                                <Select.Option value="main">主线推进 (Main Plot)</Select.Option>
                                <Select.Option value="pit_resolve">伏笔回收揭秘 (Resolve Pit)</Select.Option>
                                <Select.Option value="climax">高潮决战 / 转折 (Climax)</Select.Option>
                                <Select.Option value="daily">日常互动 / 羁绊升温 (Daily)</Select.Option>
                                <Select.Option value="filler">支线过渡章 (Side Story)</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">上下文预算策略</label>
                            <Select
                                value={continueForm.context_profile}
                                onChange={(v) =>
                                    setContinueForm({
                                        ...continueForm,
                                        context_profile: (v as 'quality' | 'balanced' | 'cost') || 'quality',
                                    })
                                }
                                style={{ width: '100%' }}
                            >
                                <Select.Option value="quality">效果优先 200K+ (64K 预算)</Select.Option>
                                <Select.Option value="balanced">均衡模式 128K (28K 预算)</Select.Option>
                                <Select.Option value="cost">成本优先 32K (10K 预算)</Select.Option>
                            </Select>
                        </div>
                    </div>
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">自定义新话标题（可选）</label>
                        <Input
                            value={continueForm.title}
                            onChange={(v) => setContinueForm({ ...continueForm, title: v })}
                            placeholder="留空则由编剧模型自动拟定"
                        />
                    </div>
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">导演剧情指令（可选）</label>
                        <TextArea
                            value={continueForm.custom_instructions}
                            onChange={(v) => setContinueForm({ ...continueForm, custom_instructions: v })}
                            placeholder="例如：本话让小樱和阿明解读爷爷留下的发光信件，揭示星之匣真正的来历，结尾引出新的神秘人物…"
                            rows={3}
                        />
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">生图引擎</label>
                            <Select
                                value={continueForm.image_backend}
                                onChange={(v) => setContinueForm({ ...continueForm, image_backend: v ? String(v) : undefined })}
                                style={{ width: '100%' }}
                                placeholder="默认配置"
                            >
                                <Select.Option value="antigravity">Antigravity (原生生图)</Select.Option>
                                <Select.Option value="codex_imagegen">Codex ImageGen（本机）</Select.Option>
                                <Select.Option value="openai">OpenAI (GPT-Image)</Select.Option>
                                <Select.Option value="gemini">Gemini (Nano Banana)</Select.Option>
                                <Select.Option value="custom">Custom HTTP</Select.Option>
                                <Select.Option value="mock">Mock 预览模式</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">生图模型</label>
                            <Select
                                value={continueForm.image_model}
                                onChange={(v) => setContinueForm({ ...continueForm, image_model: v ? String(v) : undefined })}
                                style={{ width: '100%' }}
                                placeholder="默认模型"
                            >
                                <Select.Option value="gpt-image-2">gpt-image-2</Select.Option>
                                <Select.Option value="gemini-3.1-flash-image">gemini-3.1-flash-image (NB2)</Select.Option>
                                <Select.Option value="gemini-3-pro-image">gemini-3-pro-image</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">整页画幅</label>
                            <Select
                                value={continueForm.image_size}
                                onChange={(v) => setContinueForm({ ...continueForm, image_size: String(v || '1024x1024') })}
                                style={{ width: '100%' }}
                            >
                                <Select.Option value="1024x1024">自动 (竖版漫画页)</Select.Option>
                                <Select.Option value="1024x1536">1024x1536 (竖构图)</Select.Option>
                            </Select>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button onClick={() => setShowContinue(false)}>取消</Button>
                        <Button
                            theme="solid"
                            loading={continueMutation.isPending}
                            disabled={!continueForm.base_episode_id}
                            onClick={() => continueMutation.mutate()}
                        >
                            启动自由续画
                        </Button>
                    </div>
                    </>}
                </div>
            </Modal>

            {/* MODAL: CREATE PIT */}
            <Modal title="手动埋设伏笔" visible={showCreatePit} onCancel={() => setShowCreatePit(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        createPitMutation.mutate({
                            title: String(values.title || ''),
                            description: values.description ? String(values.description) : undefined,
                            priority: values.priority ? Number(values.priority) : 5,
                            introduced_episode_id: String(values.introduced_episode_id || ''),
                            trigger_hint: values.trigger_hint ? String(values.trigger_hint) : undefined,
                        })
                    }}
                    initValues={{ priority: 8, introduced_episode_id: episodes[episodes.length - 1]?.id }}
                >
                    <Form.Input field="title" label="伏笔简述标题" rules={[{ required: true }]} />
                    <Form.TextArea field="description" label="详细悬念说明" rows={3} />
                    <Form.InputNumber field="priority" label="重要度 (0-10，≥8 为核心主线)" min={0} max={10} />
                    <Form.Select field="introduced_episode_id" label="埋设章节" style={{ width: '100%' }} rules={[{ required: true }]}>
                        {episodes.map((e: Episode) => (
                            <Select.Option key={e.id} value={e.id}>
                                第 {e.label} 话：{e.title || e.status}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <Form.Input field="trigger_hint" label="回收触发时机提示（可选）" />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreatePit(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={createPitMutation.isPending}>
                            保存伏笔
                        </Button>
                    </div>
                </Form>
            </Modal>

            {/* MODAL: RESOLVE PIT */}
            <Modal
                title="标记伏笔回收"
                visible={showResolvePit}
                onCancel={() => {
                    setShowResolvePit(false)
                    setResolvingPit(null)
                }}
                footer={null}
            >
                {resolvingPit && (
                    <Form
                        onSubmit={(values: Record<string, unknown>) => {
                            resolvePitMutation.mutate({
                                pitId: resolvingPit.id,
                                resolvedEpisodeId: String(values.resolved_episode_id || ''),
                            })
                        }}
                        initValues={{ resolved_episode_id: episodes[episodes.length - 1]?.id }}
                    >
                        <div className="mb-4 rounded-[6px] bg-[var(--bg-elevated)] p-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                            <div className="mb-1 font-semibold text-[var(--text-primary)]">{resolvingPit.title}</div>
                            <div>{resolvingPit.description}</div>
                        </div>
                        <Form.Select field="resolved_episode_id" label="在哪一话完成回收" style={{ width: '100%' }} rules={[{ required: true }]}>
                            {episodes.map((e: Episode) => (
                                <Select.Option key={e.id} value={e.id}>
                                    第 {e.label} 话：{e.title || e.status}
                                </Select.Option>
                            ))}
                        </Form.Select>
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setShowResolvePit(false)}>取消</Button>
                            <Button htmlType="submit" theme="solid" loading={resolvePitMutation.isPending}>
                                确认已回收
                            </Button>
                        </div>
                    </Form>
                )}
            </Modal>

            {/* MODAL: ASSET IMAGES */}
            <Modal
                title={`视觉参考锚点：${imageAsset?.name || ''}`}
                visible={!!imageAsset}
                onCancel={() => setImageAsset(null)}
                footer={null}
                width={700}
            >
                <div className="flex flex-wrap items-center gap-3 mb-4">
                    <Select value={uploadImageKind} onChange={(v) => setUploadImageKind(String(v))} style={{ width: 170 }}>
                        <Select.Option value="reference">标准设定图</Select.Option>
                        <Select.Option value="turnaround">多视角三视图</Select.Option>
                        <Select.Option value="thumbnail">漫画原画截框</Select.Option>
                        <Select.Option value="lora_dataset">训练集素材</Select.Option>
                    </Select>
                    <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/png,image/jpeg,image/webp,image/gif"
                        hidden
                        onChange={(e) => {
                            const file = e.target.files?.[0]
                            const primary = uploadAsPrimary.current
                            if (file && imageAsset) uploadImageMutation.mutate({
                                assetId: imageAsset.id,
                                file,
                                kind: primary ? 'reference' : uploadImageKind,
                                primary,
                            })
                            e.target.value = ''
                        }}
                    />
                    <Button
                        icon={<IconPlus />}
                        theme="solid"
                        loading={uploadImageMutation.isPending}
                        onClick={() => {
                            uploadAsPrimary.current = false
                            fileInputRef.current?.click()
                        }}
                    >
                        上传参考图
                    </Button>
                    <Button
                        loading={uploadImageMutation.isPending}
                        onClick={() => {
                            uploadAsPrimary.current = true
                            fileInputRef.current?.click()
                        }}
                    >
                        上传并设为主图
                    </Button>
                    <span className="text-[12px] text-[var(--text-muted)]">更换主图会保留旧参考图，之后出图优先使用新主图。</span>
                </div>

                {assetImagesLoading ? (
                    <div aria-busy="true" className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
                        {Array.from({ length: 3 }, (_, i) => (
                            <div key={i} className="space-y-2 rounded-lg border border-[var(--border)] p-2.5">
                                <div className="mf-skeleton aspect-[4/3]" />
                                <div className="mf-skeleton h-6 w-1/2" />
                            </div>
                        ))}
                    </div>
                ) : (assetImagesData?.items || []).length === 0 ? (
                    <EmptyState title="暂无参考图">
                        <div>可上传角色立绘或漫画截图。</div>
                    </EmptyState>
                ) : (
                    <div className="grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3">
                        {(assetImagesData?.items || []).map((img) => {
                            const isPrimary = Boolean(img.meta?.manual_primary)
                            const isAutomaticPrimary = !isPrimary && Boolean(img.meta?.is_primary)
                            const score = img.meta?.portrait_score
                            const sourceNote = typeof img.meta?.source_note === 'string' ? img.meta.source_note : ''
                            const sourceUrl = typeof img.meta?.source_url === 'string' ? img.meta.source_url : ''
                            return (
                                <div
                                    key={img.id}
                                    className="space-y-2 rounded-lg border border-[var(--border)] bg-[var(--bg-panel)] p-2.5"
                                    style={isPrimary ? { borderColor: 'var(--accent)' } : undefined}
                                >
                                    <div className="flex aspect-[4/3] w-full items-center justify-center overflow-hidden bg-[var(--bg-canvas)]">
                                        <img
                                            src={storageFileUrl(img.image_path)}
                                            alt={img.kind}
                                            className="max-h-full max-w-full object-contain"
                                        />
                                    </div>
                                    <div className="flex items-center justify-between gap-1.5">
                                        <div className="flex min-w-0 items-center gap-1.5">
                                            <Tag size="small" style={isPrimary || isAutomaticPrimary ? { backgroundColor: 'var(--accent-subtle)', color: 'var(--accent)' } : undefined}>
                                                {isPrimary
                                                    ? '主图'
                                                    : isAutomaticPrimary
                                                      ? '自动主图'
                                                      : img.kind === 'reference'
                                                        ? '设定图'
                                                        : img.kind === 'turnaround'
                                                          ? '三视图'
                                                          : '候选图'}
                                            </Tag>
                                            {typeof score === 'number' && score > 0 && (
                                                <span className="mf-num whitespace-nowrap text-[12px] text-[var(--text-muted)]">
                                                    {score.toFixed(1)}
                                                </span>
                                            )}
                                        </div>
                                        <div className="flex shrink-0 items-center gap-0.5">
                                            {!isPrimary && (
                                                <Button
                                                    size="small"
                                                    theme="borderless"
                                                    loading={setPrimaryImageMutation.isPending}
                                                    onClick={() => setPrimaryImageMutation.mutate(img.id)}
                                                >
                                                    设为主图
                                                </Button>
                                            )}
                                            <Button
                                                size="small"
                                                type="danger"
                                                theme="borderless"
                                                icon={<IconDelete />}
                                                aria-label="删除参考图"
                                                loading={deleteImageMutation.isPending}
                                                onClick={() => deleteImageMutation.mutate(img.id)}
                                            />
                                        </div>
                                    </div>
                                    {(sourceNote || sourceUrl) && (
                                        <div className="space-y-0.5 text-[12px] text-[var(--text-muted)]">
                                            {sourceNote && <div className="truncate" title={sourceNote}>{sourceNote}</div>}
                                            {/^https?:\/\//i.test(sourceUrl) && (
                                                <a
                                                    className="mf-link block truncate"
                                                    href={sourceUrl}
                                                    rel="noreferrer"
                                                    target="_blank"
                                                    title={sourceUrl}
                                                >
                                                    查看来源
                                                </a>
                                            )}
                                        </div>
                                    )}
                                </div>
                            )
                        })}
                    </div>
                )}
            </Modal>

            {/* MODAL: CREATE / EDIT / MERGE / SIMILAR / CLUSTER ASSETS */}
            <Modal title="手动新增视觉资产" visible={showCreateAsset} onCancel={() => setShowCreateAsset(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        createAssetMutation.mutate({
                            type: String(values.type || 'character'),
                            name: String(values.name || ''),
                            description: values.description ? String(values.description) : undefined,
                            visual_tags: values.visual_tags ? String(values.visual_tags) : undefined,
                        })
                    }}
                    initValues={{ type: 'character' }}
                >
                    <Form.Select field="type" label="资产类型" style={{ width: '100%' }} rules={[{ required: true }]}>
                        {ASSET_TYPE_OPTIONS.map((opt) => (
                            <Select.Option key={opt.value} value={opt.value}>
                                {opt.label}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <Form.Input field="name" label="名称" rules={[{ required: true }]} />
                    <Form.TextArea field="description" label="外貌 / 材质 / 场景视觉细节描述" rows={4} />
                    <Form.Input field="visual_tags" label="英文视觉 Prompt 标签（逗号分隔，可选）" placeholder="pink twin-tails, blue sailor uniform, star-shaped key" />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreateAsset(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={createAssetMutation.isPending}>
                            创建资产
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title="编辑资产设定" visible={!!editingAsset} onCancel={() => setEditingAsset(null)} footer={null}>
                {editingAsset && (
                    <Form
                        onSubmit={(values: Record<string, unknown>) => {
                            const vtags = String(values.visual_tags || '')
                                .split(/[,，]/)
                                .map((s) => s.trim())
                                .filter(Boolean)
                            updateAssetMutation.mutate({
                                assetId: editingAsset.id,
                                updates: {
                                    name: String(values.name || ''),
                                    description: values.description ? String(values.description) : undefined,
                                    tags: {
                                        ...(editingAsset.tags || {}),
                                        visual_tags: vtags,
                                        speech_style: values.speech_style ? String(values.speech_style) : editingAsset.tags?.speech_style,
                                    },
                                },
                            })
                        }}
                        initValues={{
                            name: editingAsset.name,
                            description: editingAsset.description || '',
                            visual_tags: (editingAsset.tags?.visual_tags || []).join(', '),
                            speech_style: editingAsset.tags?.speech_style || '',
                        }}
                    >
                        <Form.Input field="name" label="名称" rules={[{ required: true }]} />
                        <Form.TextArea field="description" label="视觉与背景描述" rows={4} />
                        <Form.Input field="visual_tags" label="英文视觉标签（逗号分隔）" />
                        {editingAsset.type === 'character' && (
                            <Form.Input field="speech_style" label="角色说话语气 / 口癖特征" />
                        )}
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setEditingAsset(null)}>取消</Button>
                            <Button htmlType="submit" theme="solid" loading={updateAssetMutation.isPending}>
                                保存修改
                            </Button>
                        </div>
                    </Form>
                )}
            </Modal>

            <Modal
                title={`合并选中的 ${selectedAssetIds.length} 项资产`}
                visible={showAssetMerge}
                onCancel={() => setShowAssetMerge(false)}
                footer={null}
            >
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        assetMergeMutation.mutate({
                            source_asset_ids: selectedAssetIds,
                            target_name: String(values.target_name || ''),
                            target_description: values.target_description ? String(values.target_description) : undefined,
                        })
                    }}
                >
                    <Form.Input field="target_name" label="合并后的标准名称" rules={[{ required: true }]} />
                    <Form.TextArea field="target_description" label="合并后描述（留空则自动拼接保留全部细节）" rows={3} />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowAssetMerge(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={assetMergeMutation.isPending}>
                            执行合并
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title="相似资产检索结果" visible={showSimilar} onCancel={() => setShowSimilar(false)} footer={null}>
                {similarAssets.length === 0 ? (
                    <EmptyState title="未找到其他相似资产" />
                ) : (
                    <Table
                        dataSource={similarAssets}
                        rowKey="asset_id"
                        pagination={false}
                        size="small"
                        columns={[
                            { title: '名称', dataIndex: 'name', key: 'name' },
                            { title: '类型', dataIndex: 'asset_type', key: 'asset_type', width: 90 },
                            {
                                title: '相似度',
                                dataIndex: 'similarity',
                                key: 'similarity',
                                width: 100,
                                render: (v: number) => <span className="mf-num">{(v * 100).toFixed(1)}%</span>,
                            },
                        ]}
                    />
                )}
            </Modal>

            <Modal
                title="资产相似聚类结果"
                visible={showClusterResult}
                onCancel={() => setShowClusterResult(false)}
                footer={null}
                width={720}
            >
                {clusterData && (
                    <div className="space-y-4">
                        <Descriptions
                            row
                            data={[
                                { key: '总资产数', value: String(clusterData.total_assets) },
                                { key: '潜在重复簇', value: String(clusterData.clusters.length) },
                                { key: '独立资产', value: String(clusterData.unclustered) },
                            ]}
                        />
                        {clusterData.clusters.length === 0 ? (
                            <EmptyState title="当前资产命名清晰，未发现重复簇" />
                        ) : (
                            clusterData.clusters.map((group, idx) => (
                                <div key={idx} className="space-y-2 rounded-lg border border-[var(--border)] p-3">
                                    <div className="flex items-center justify-between">
                                        <span className="text-[14px] font-semibold text-[var(--text-primary)]">{group.representative_name}</span>
                                        <Button
                                            size="small"
                                            theme="light"
                                            onClick={() => {
                                                setSelectedAssetIds(group.items.map((it) => it.asset_id))
                                                setShowClusterResult(false)
                                                setShowAssetMerge(true)
                                            }}
                                        >
                                            一键合并此簇
                                        </Button>
                                    </div>
                                    <div className="flex flex-wrap gap-1.5">
                                        {group.items.map((it) => (
                                            <Tag key={it.asset_id}>
                                                {it.name} ({(it.similarity * 100).toFixed(0)}%)
                                            </Tag>
                                        ))}
                                    </div>
                                </div>
                            ))
                        )}
                    </div>
                )}
            </Modal>

            {/* BRANCH MODALS: CREATE / FORK / DIFF / MERGE */}
            <Modal title="新建平行分支" visible={showCreateBranch} onCancel={() => setShowCreateBranch(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        createBranchMutation.mutate({
                            name: String(values.name || ''),
                            description: values.description ? String(values.description) : undefined,
                        })
                    }}
                >
                    <Form.Input field="name" label="分支名称" rules={[{ required: true }]} />
                    <Form.TextArea field="description" label="分支剧情走向备注（可选）" />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreateBranch(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={createBranchMutation.isPending}>
                            创建分支
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title="从指定章节派生 IF 世界线 (Fork)" visible={showFork} onCancel={() => setShowFork(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        forkMutation.mutate({
                            episode_id: String(values.episode_id || ''),
                            branch_name: String(values.branch_name || ''),
                            description: values.description ? String(values.description) : undefined,
                        })
                    }}
                >
                    <Form.Select field="episode_id" label="分叉起点章节（继承该话及之前的章节记忆与页面）" style={{ width: '100%' }} rules={[{ required: true }]}>
                        {episodes.map((e: Episode) => (
                            <Select.Option key={e.id} value={e.id}>
                                第 {e.label} 话：{e.title || e.status}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <Form.Input field="branch_name" label="新世界线名称" placeholder="例如：if-route-keep-box-sealed" rules={[{ required: true }]} />
                    <Form.TextArea field="description" label="IF 线构想说明（可选）" />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowFork(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={forkMutation.isPending}>
                            确认派生分支
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal
                title="对比分支差异 (Diff)"
                visible={showDiff}
                onCancel={() => {
                    setShowDiff(false)
                    setDiffResult(null)
                }}
                footer={null}
                width={860}
            >
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        diffMutation.mutate({
                            source_branch_id: String(values.source_branch_id || ''),
                            target_branch_id: String(values.target_branch_id || ''),
                        })
                    }}
                >
                    <div className="grid grid-cols-2 gap-4">
                        <Form.Select field="source_branch_id" label="源分支 (Source)" style={{ width: '100%' }} rules={[{ required: true }]}>
                            {branches?.map((b) => (
                                <Select.Option key={b.id} value={b.id}>
                                    {b.name}
                                </Select.Option>
                            ))}
                        </Form.Select>
                        <Form.Select field="target_branch_id" label="目标分支 (Target)" style={{ width: '100%' }} rules={[{ required: true }]}>
                            {branches?.map((b) => (
                                <Select.Option key={b.id} value={b.id}>
                                    {b.name}
                                </Select.Option>
                            ))}
                        </Form.Select>
                    </div>
                    <div className="flex justify-end gap-2 mt-3">
                        <Button htmlType="submit" theme="solid" loading={diffMutation.isPending}>
                            对比差异
                        </Button>
                    </div>
                </Form>
                {diffResult && (
                    <div className="space-y-4 mt-4 max-h-96 overflow-y-auto">
                        <Table
                            size="small"
                            pagination={false}
                            dataSource={diffResult.episodes}
                            rowKey={(r?: { number: number }) => String(r?.number ?? '')}
                            columns={[
                                { title: '话数', dataIndex: 'label', key: 'label', width: 80 },
                                { title: '源分支标题', dataIndex: 'title_source', key: 'title_source', render: (t: string | null) => t || '无' },
                                { title: '目标分支标题', dataIndex: 'title_target', key: 'title_target', render: (t: string | null) => t || '无' },
                                { title: '源状态', dataIndex: 'source_status', key: 'source_status', width: 100, render: (t: string | null) => t || '无' },
                                { title: '目标状态', dataIndex: 'target_status', key: 'target_status', width: 100, render: (t: string | null) => t || '无' },
                            ]}
                        />
                    </div>
                )}
            </Modal>

            <Modal
                title="合并分支成果 (Merge)"
                visible={showMerge}
                onCancel={() => {
                    setShowMerge(false)
                    setDiffResult(null)
                    setMergeItems([])
                }}
                footer={null}
                width={820}
            >
                {!diffResult ? (
                    <Form
                        onSubmit={(values: Record<string, unknown>) => {
                            handleDiffForMerge(String(values.source_branch_id || ''), String(values.target_branch_id || ''))
                        }}
                    >
                        <div className="grid grid-cols-2 gap-4">
                            <Form.Select field="source_branch_id" label="从哪个分支合并 (Source)" style={{ width: '100%' }} rules={[{ required: true }]}>
                                {branches?.map((b) => (
                                    <Select.Option key={b.id} value={b.id}>
                                        {b.name}
                                    </Select.Option>
                                ))}
                            </Form.Select>
                            <Form.Select field="target_branch_id" label="合并入目标分支 (Target)" style={{ width: '100%' }} rules={[{ required: true }]}>
                                {branches?.map((b) => (
                                    <Select.Option key={b.id} value={b.id}>
                                        {b.name}
                                    </Select.Option>
                                ))}
                            </Form.Select>
                        </div>
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setShowMerge(false)}>取消</Button>
                            <Button htmlType="submit" theme="solid" loading={diffMutation.isPending}>
                                分析可合并条目
                            </Button>
                        </div>
                    </Form>
                ) : (
                    <div className="space-y-4">
                        {mergeItems.length === 0 ? (
                            <EmptyState title="源分支没有目标分支缺失的新增章节、资产或伏笔" />
                        ) : (
                            <Table
                                size="small"
                                pagination={false}
                                dataSource={mergeItems}
                                rowKey={(r?: MergeItem) => `${r?.item_type}-${r?.source_id}`}
                                columns={[
                                    { title: '类型', dataIndex: 'item_type', key: 'item_type', width: 100 },
                                    { title: '条目 ID', dataIndex: 'source_id', key: 'source_id' },
                                    {
                                        title: '决策',
                                        dataIndex: 'action',
                                        key: 'action',
                                        width: 180,
                                        render: (action: string, _r: MergeItem, index: number) => (
                                            <RadioGroup
                                                type="button"
                                                value={action}
                                                options={[
                                                    { label: '采纳', value: 'adopt' },
                                                    { label: '跳过', value: 'skip' },
                                                ]}
                                                onChange={(e) => {
                                                    const next = [...mergeItems]
                                                    next[index] = { ...next[index], action: e.target.value as 'adopt' | 'skip' }
                                                    setMergeItems(next)
                                                }}
                                            />
                                        ),
                                    },
                                ]}
                            />
                        )}
                        <div className="flex justify-end gap-2">
                            <Button onClick={() => setShowMerge(false)}>取消</Button>
                            <Button
                                theme="solid"
                                disabled={mergeItems.length === 0}
                                loading={mergeMutation.isPending}
                                onClick={() =>
                                    mergeMutation.mutate({
                                        source_branch_id: mergeSourceBranch,
                                        target_branch_id: mergeTargetBranch,
                                        items: mergeItems,
                                    })
                                }
                            >
                                确认合并 ({mergeItems.filter((i) => i.action === 'adopt').length} 项)
                            </Button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    )
}
