import ProjectCover from '@/components/ProjectCover'
import WorkspaceActions from '@/components/WorkspaceActions'
import { continuePageArt } from '@/utils/renderArt'
import { canStartNovelContinuation, formatEpisodeLabel } from '@/utils/episode'
import { projectTypeLabel } from '@/utils/project'
import { useState, useRef, useMemo, useEffect } from 'react'
import type { ReactNode } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Link, useParams, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Button,
    Table,
    Tag,
    Modal,
    Form,
    Toast,
    Input,
    TextArea,
    Descriptions,
    Checkbox,
    RadioGroup,
    Banner,
    Tooltip,
} from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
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


type StatusLabelKey =
    | 'status.imported'
    | 'status.understood'
    | 'status.scripted'
    | 'status.rendered'
    | 'status.published'
    | 'status.draft'
    | 'status.generating'

const STATUS_META: Record<string, { label: StatusLabelKey; color: TagColor }> = {
    imported: { label: 'status.imported', color: 'grey' },
    understood: { label: 'status.understood', color: 'grey' },
    scripted: { label: 'status.scripted', color: 'grey' },
    rendered: { label: 'status.rendered', color: 'grey' },
    published: { label: 'status.published', color: 'grey' },
    draft: { label: 'status.draft', color: 'grey' },
    generating: { label: 'status.generating', color: 'amber' },
}

type PitStatusLabelKey = 'pitStatus.open' | 'pitStatus.resolved' | 'pitStatus.abandoned'

const PIT_STATUS_META: Record<string, { label: PitStatusLabelKey; color: TagColor }> = {
    open: { label: 'pitStatus.open', color: 'blue' },
    resolved: { label: 'pitStatus.resolved', color: 'green' },
    abandoned: { label: 'pitStatus.abandoned', color: 'grey' },
}

type CategoryLabelKey = 'category.regular' | 'category.special' | 'category.extra'

/** i18n keys for episode categories; values missing here are shown raw. */
const CATEGORY_LABEL_KEYS: Record<string, CategoryLabelKey> = {
    regular: 'category.regular',
    special: 'category.special',
    extra: 'category.extra',
}

/** Asset-type filter options; resolve labels with `t(opt.label)` at render time. */
const ASSET_TYPE_OPTIONS = [
    { value: 'character', label: 'assetType.character' },
    { value: 'item', label: 'assetType.item' },
    { value: 'location', label: 'assetType.location' },
    { value: 'outfit', label: 'assetType.outfit' },
    { value: 'style', label: 'assetType.style' },
] as const

type AssetTypeKey = 'assetTypeShort.character' | 'assetTypeShort.item' | 'assetTypeShort.location' | 'assetTypeShort.outfit' | 'assetTypeShort.style'

/** Short asset-type labels; values missing here are shown raw. */
const ASSET_TYPE_KEYS: Record<string, AssetTypeKey> = {
    character: 'assetTypeShort.character',
    item: 'assetTypeShort.item',
    location: 'assetTypeShort.location',
    outfit: 'assetTypeShort.outfit',
    style: 'assetTypeShort.style',
}

type SourceLabelKey = 'source.novel' | 'source.generated' | 'source.importMangadex'

/** Episode-source labels; values missing here fall back to `source.manga`. */
const SOURCE_LABEL_KEYS: Record<string, SourceLabelKey> = {
    novel: 'source.novel',
    generated: 'source.generated',
    import_mangadex: 'source.importMangadex',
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
    const { t } = useTranslation(['projectDetail', 'common'])
    const { t: layoutLabel } = useTranslation('layout')
    const { projectId } = useParams<{ projectId: string }>()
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
    const episodeOptions = useMemo(() => episodes.map((episode) => ({
        value: episode.id,
        label: t('episodeOption', {
            number: episode.label,
            title: episode.title || (STATUS_META[episode.status] ? t(STATUS_META[episode.status].label) : episode.status),
        }),
    })), [episodes, t])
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
            m[ep.id] = t('common:episode.numbered', { number: ep.label || ep.number })
        }
        return m
    }, [episodes, t])

    const uploadImageMutation = useMutation({
        mutationFn: ({ assetId, file, kind, primary }: { assetId: string; file: File; kind: string; primary: boolean }) =>
            assetImageService.upload(assetId, file, kind, primary),
        onSuccess: (image, { primary }) => {
            queryClient.invalidateQueries({ queryKey: ['asset-images', image.asset_id] })
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            Toast.success(primary ? t('toast.setPrimary') : t('toast.referenceUploaded'))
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
            Toast.success(t('toast.setPrimary'))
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
            Toast.success(t('toast.episodeImported'))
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
                Toast.info(t('toast.nothingToUnderstand'))
                return
            }
            setBatchTaskNotice(
                t('notice.batchUnderstanding', { count: res.total, concurrency: res.concurrency }),
            )
            Toast.success(t('toast.batchSubmitted', { count: res.total, concurrency: res.concurrency }))
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['understand-progress', projectId] })
        },
        onError: () => {},
    })

    const singleUnderstandMutation = useMutation({
        mutationFn: (episodeId: string) => generationService.triggerUnderstand(episodeId, effectiveConcurrency),
        onSuccess: () => {
            Toast.success(t('toast.singleStarted', { concurrency: effectiveConcurrency }))
            setBatchTaskNotice(t('notice.singleUnderstanding'))
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['understand-progress', projectId] })
        },
        onError: () => {},
    })

    const continueMutation = useMutation({
        mutationFn: () => {
            const baseEpisode = continuationBase
            if (!baseEpisode || linkedBase) return Promise.reject(new Error(t('error.chooseBaseEpisode')))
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
            Toast.success(t('toast.continueStarted'))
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
            Toast.success(t('toast.pitCreated'))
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
            Toast.success(t('toast.pitResolved'))
        },
        onError: () => {},
    })

    const deleteEpisodeMutation = useMutation({
        mutationFn: (episodeId: string) => episodeService.delete(episodeId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            Toast.success(t('toast.episodeDeleted'))
        },
        onError: () => {},
    })

    const createBranchMutation = useMutation({
        mutationFn: (data: { name: string; description?: string }) => branchService.create(projectId!, data),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            setShowCreateBranch(false)
            Toast.success(t('toast.branchCreated'))
        },
        onError: () => {},
    })

    const deleteBranchMutation = useMutation({
        mutationFn: (branchId: string) => branchService.delete(branchId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['branches', projectId] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            Toast.success(t('toast.branchDeleted'))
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
            Toast.success(t('toast.branchForked'))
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
                Toast.warning(t('toast.mergeWithWarnings', { count: data.merged_items.length, warnings: data.errors.join(', ') }))
            } else {
                Toast.success(t('toast.mergeSuccess', { count: data.merged_items.length }))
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
            Toast.success(t('toast.assetCreated'))
        },
        onError: () => {},
    })

    const updateAssetMutation = useMutation({
        mutationFn: (data: { assetId: string; updates: { name?: string; description?: string; tags?: Record<string, unknown> } }) =>
            assetService.update(data.assetId, data.updates),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            setEditingAsset(null)
            Toast.success(t('toast.assetSaved'))
        },
        onError: () => {},
    })

    const deleteAssetMutation = useMutation({
        mutationFn: (assetId: string) => assetService.delete(assetId),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            Toast.success(t('toast.assetDeleted'))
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
            Toast.success(t('toast.assetsMerged'))
        },
        onError: () => {},
    })

    const updateLanguageMutation = useMutation({
        mutationFn: (language: string) => projectService.update(projectId!, { language }),
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
            Toast.success(t('toast.languageUpdated'))
        },
        onError: () => {},
    })

    const consolidateMemoryMutation = useMutation({
        mutationFn: () => memoryService.consolidate(projectId!),
        onSuccess: (res) => {
            queryClient.invalidateQueries({ queryKey: ['assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['pits', projectId] })
            queryClient.invalidateQueries({ queryKey: ['story-graph', projectId] })
            Toast.success(res.summary || t('toast.memoryConsolidated'))
        },
        onError: () => {},
    })

    if (projectLoading) return <PageSkeleton />
    if (projectError) return <LoadError text={t('error.projectLoad')} />
    if (!project) return <EmptyState title={t('error.projectNotFound')} />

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
            title: t('episodeCol.number'),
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
            title: t('episodeCol.title'),
            dataIndex: 'title',
            key: 'title',
            width: 240,
            render: (text: string, record: Episode) => (
                <span
                    className="text-[13px] font-medium text-[var(--text-primary)] hover:text-[var(--accent)] cursor-pointer transition-colors"
                    onClick={() => navigate(`/projects/${projectId}/episodes/${record.id}`)}
                >
                    {text || t('episodeCol.untitled')}
                </span>
            ),
        },
        {
            title: t('episodeCol.category'),
            dataIndex: 'category',
            key: 'category',
            width: 84,
            render: (text: string) => {
                const key: CategoryLabelKey | undefined = CATEGORY_LABEL_KEYS[text]
                return <span className="text-[13px] text-[var(--text-secondary)]">{key ? t(key) : text}</span>
            },
        },
        {
            title: t('episodeCol.source'),
            dataIndex: 'source',
            key: 'source',
            width: 134,
            render: (text: string, record: Episode) => (
                <span className="text-[13px] text-[var(--text-secondary)]">{record.continuation_plan_id || record.source_series_id ? t('source.linked') : t(SOURCE_LABEL_KEYS[text] || 'source.manga')}</span>
            ),
        },
        {
            title: t('episodeCol.status'),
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
                        <Tooltip content={understandProgress?.phase_label || t('episodeCol.understandingPhase')}>
                            <Tag color="violet">
                                <span role="status" className="inline-flex items-center gap-1.5 mf-num">
                                    <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-current" />
                                    <span>{t('episodeCol.understanding', { pct })}</span>
                                </span>
                            </Tag>
                        </Tooltip>
                    )
                }
                if (isQueued) {
                    return <Tag color="amber">{t('episodeCol.queued')}</Tag>
                }
                const m = STATUS_META[text]
                return <Tag color={m?.color || ('default' as TagColor)}>{m ? t(m.label) : text}</Tag>
            },
        },
        {
            title: t('episodeCol.updatedAt'),
            dataIndex: 'updated_at',
            key: 'updated_at',
            width: 120,
            render: (text: string) => (
                <span className="mf-num text-[13px] text-[var(--text-muted)]">{formatDate(text)}</span>
            ),
        },
        {
            title: t('episodeCol.actions'),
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
                            {t('action.readAndAnalyze')}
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
                                {isRunning ? t('episodeCol.understandingEllipsis') : isQueued ? t('episodeCol.queuedShort') : t('episodeCol.understandOne')}
                            </Button>
                        )}
                        {['generated', 'novel'].includes(record.source) && (
                            <Button
                                size="small"
                                theme="light"
                                onClick={() => navigate(`/projects/${projectId}/episodes/${record.id}/generate`)}
                            >
                                {t('action.storyboardStudio')}
                            </Button>
                        )}
                        {(canStartNovelContinuation(record) || ['understood', 'published'].includes(record.status)) && (
                            <Button
                                size="small"
                                theme="borderless"
                                icon={<IconForward />}
                                onClick={() => openContinueModal(record.id)}
                            >
                                {t('action.continue')}
                            </Button>
                        )}
                        <Button
                            size="small"
                            type="danger"
                            theme="borderless"
                            icon={<IconDelete />}
                            aria-label={t('action.deleteEpisode')}
                            onClick={() => {
                                Modal.confirm({
                                    title: t('confirm.deleteEpisodeTitle'),
                                    content: t('confirm.deleteEpisodeContent', { number: record.label, title: record.title || '' }),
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
            title: t('pitCol.priority'),
            dataIndex: 'priority',
            key: 'priority',
            width: 110,
            render: (prio: number) => (
                <span className="text-[13px] text-[var(--text-primary)]">
                    {t(prio >= 8 ? 'pitPriority.main' : prio >= 4 ? 'pitPriority.major' : 'pitPriority.detail')}
                    <span className="mf-num ml-1 text-[var(--text-muted)]">({prio})</span>
                </span>
            ),
        },
        {
            title: t('pitCol.detail'),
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
            title: t('pitCol.status'),
            dataIndex: 'status',
            key: 'status',
            width: 110,
            render: (text: string) => {
                const m = PIT_STATUS_META[text]
                return <Tag color={m?.color || ('default' as TagColor)}>{m ? t(m.label) : text}</Tag>
            },
        },
        {
            title: t('pitCol.episodes'),
            dataIndex: 'introduced_episode_id',
            key: 'introduced_episode_id',
            width: 160,
            render: (introId: string, record: Pit) => (
                <div className="space-y-1 text-[12px]">
                    <div>
                        <span className="text-[var(--text-muted)]">{t('pitCol.introduced')}</span>
                        <span
                            className="mf-link cursor-pointer"
                            onClick={() => navigate(`/projects/${projectId}/episodes/${introId}`)}
                        >
                            {epLabelById[introId] || t('pitCol.viewEpisode')}
                        </span>
                    </div>
                    {record.resolved_episode_id && (
                        <div>
                            <span className="text-[var(--text-muted)]">{t('pitCol.resolved')}</span>
                            <span
                                className="text-[var(--status-ok)] hover:underline cursor-pointer"
                                onClick={() => navigate(`/projects/${projectId}/episodes/${record.resolved_episode_id}`)}
                            >
                                {epLabelById[record.resolved_episode_id] || t('pitCol.viewEpisode')}
                            </span>
                        </div>
                    )}
                </div>
            ),
        },
        {
            title: t('pitCol.triggerHint'),
            dataIndex: 'trigger_hint',
            key: 'trigger_hint',
            width: 220,
            render: (text: string) => (
                <span className="text-[12px] text-[var(--text-muted)]">{text || t('fallback.notYet')}</span>
            ),
        },
        {
            title: t('pitCol.actions'),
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
                        {t('action.markResolved')}
                    </Button>
                ) : null,
        },
    ]

    const branchColumns = [
        {
            title: t('branchCol.name'),
            dataIndex: 'name',
            key: 'name',
            render: (text: string, record: Branch) => (
                <span className="flex items-center gap-2 text-[13px] font-medium text-[var(--text-primary)]">
                    {text}
                    {record.is_default && <Tag size="small">{t('branchCol.main')}</Tag>}
                </span>
            ),
        },
        {
            title: t('branchCol.description'),
            dataIndex: 'description',
            key: 'description',
            render: (text: string) => <span className="text-[13px] text-[var(--text-secondary)]">{text || t('fallback.notYet')}</span>,
        },
        {
            title: t('branchCol.episodeCount'),
            dataIndex: 'episode_count',
            key: 'episode_count',
            width: 90,
            render: (t: number) => <span className="mf-num text-[13px]">{t ?? 0}</span>,
        },
        {
            title: t('branchCol.latestEpisode'),
            dataIndex: 'latest_episode_number',
            key: 'latest_episode_number',
            width: 110,
            render: (value: number | null) => (
                <span className="mf-num text-[13px]">{value != null ? t('common:episode.numbered', { number: Number(value) }) : t('fallback.notYet')}</span>
            ),
        },
        {
            title: t('branchCol.forkedFrom'),
            dataIndex: 'base_branch_id',
            key: 'base_branch_id',
            width: 130,
            render: (text: string) => {
                if (!text) return <span className="text-[13px] text-[var(--text-secondary)]">{t('fallback.notYet')}</span>
                const b = branches?.find((item) => item.id === text)
                return <span className="text-[13px] text-[var(--text-secondary)]">{b ? b.name : text}</span>
            },
        },
        {
            title: t('branchCol.actions'),
            key: 'actions',
            width: 100,
            render: (_: unknown, record: Branch) =>
                !record.is_default ? (
                    <Button
                        size="small"
                        type="danger"
                        theme="light"
                        icon={<IconDelete />}
                        aria-label={t('action.deleteBranch')}
                        loading={deleteBranchMutation.isPending}
                        onClick={() => {
                            Modal.confirm({
                                title: t('confirm.deleteBranchTitle'),
                                content: t('confirm.deleteBranchContent', { name: record.name }),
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
    const viewTitle = {
        story: layoutLabel(hasSourceMemory ? 'breadcrumb.continuationStory' : 'view.story'),
        assets: layoutLabel('view.assets'), branches: layoutLabel('view.branches'),
        usage: layoutLabel('view.projectUsage'), pits: layoutLabel('view.pits'),
    }[activeView]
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
                                    {t(hasSourceMemory ? 'pitsToolbar.continuationTimeline' : 'pitsToolbar.timeline')}
                                </span>
                                <span className="mf-num shrink-0 text-[13px] text-[var(--text-muted)]">
                                    {pitStatusFilter === 'open' ? t('pitsToolbar.openCount', { count: pitsData?.total || 0 }) : t('pitsToolbar.count', { count: pitsData?.total || 0 })}
                                </span>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                                {hasSourceMemory && (
                                    <Link to="?view=pits&mode=source" className="mf-link text-[13px]">
                                        {t('pitsToolbar.viewSourcePits')}
                                    </Link>
                                )}
                                <Button size="small" theme="light" onClick={() => setPitViewMode('table')}>
                                    {t('pitsToolbar.manageList')}
                                </Button>
                                <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreatePit(true)}>
                                    {t('pitsToolbar.createPit')}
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
                <div className={isPitsTable ? 'mf-content space-y-6' : 'space-y-6'}>
                    {/* Page header: the work, its description, its figures, and the actions */}
                    {viewTitle ? (
                        <header className="mf-page-heading mf-section-heading">
                            <Link to={`/projects/${projectId}?view=episodes`} className="mf-crumb">{project.title}</Link>
                            <h1>{viewTitle}</h1>
                        </header>
                    ) : <header className="mf-page-heading mf-directory-heading space-y-3">
                        <div className="mf-directory-book">
                            {project.cover_image_path && <div className="mf-directory-cover"><ProjectCover project={project} /></div>}
                            <div className="min-w-0 space-y-2">
                                <div className="flex flex-wrap items-center gap-2">
                                    {projectTypeLabel(project).split(' / ').map(label => <Tag key={label}>{label}</Tag>)}
                                    {storyBible?.art_style && <Tag>{t('header.artStyleAnchored')}</Tag>}
                                </div>
                                <h1 className="m-0">{project.title}</h1>
                                {project.description && <p className="m-0 max-w-[80ch] text-[14px] leading-relaxed text-[var(--text-secondary)]">{project.description}</p>}
                            </div>
                        </div>
                        <div className="mf-directory-commands">
                            <Button theme="solid" icon={<IconForward />} disabled={episodes.length === 0} onClick={() => openContinueModal()}>
                                {t('action.continueNext')}
                            </Button>
                            <WorkspaceActions label={t('header.manageProject')}>
                                    <Button
                                        theme="light"
                                        icon={<IconLink />}
                                        onClick={() => navigate(`/projects/${projectId}/imports/mangadex`)}
                                    >
                                        {t('action.mangadexFetch')}
                                    </Button>
                                    <Button theme="light" icon={<IconPlus />} onClick={() => setShowImport(true)}>
                                        {t('action.importEpisodes')}
                                    </Button>
                                    <Tooltip content={t('header.concurrencyTooltip')}>
                                        <Select
                                            size="default"
                                            aria-label={t('header.concurrencyAria')}
                                            style={{ minWidth: 142 }}
                                            value={effectiveConcurrency}
                                            onChange={(v) => setUnderstandConcurrency(Number(v) || 1)}
                                        >
                                            <Select.Option value={1}>{t('concurrency.optionSerial', { value: 1 })}</Select.Option>
                                            <Select.Option value={2}>{t('concurrency.option', { value: 2 })}</Select.Option>
                                            <Select.Option value={3}>{t('concurrency.option', { value: 3 })}</Select.Option>
                                            <Select.Option value={4}>{t('concurrency.option', { value: 4 })}</Select.Option>
                                            <Select.Option value={6}>{t('concurrency.option', { value: 6 })}</Select.Option>
                                            <Select.Option value={8}>{t('concurrency.option', { value: 8 })}</Select.Option>
                                        </Select>
                                    </Tooltip>
                                    <Button
                                        theme="light"
                                        icon={<IconBolt />}
                                        loading={batchUnderstandMutation.isPending}
                                        onClick={() => batchUnderstandMutation.mutate(false)}
                                    >
                                        {t('action.understandAll')}{unanalyzedCount > 0 ? ` (${unanalyzedCount})` : ''}
                                    </Button>
                                    <DeleteProjectButton project={project} onDeleted={() => navigate('/projects', { replace: true })} />
                            </WorkspaceActions>
                        </div>
                        <dl className="m-0 flex flex-wrap items-baseline gap-x-6 gap-y-1">
                            <Stat label={t('stat.episodes')} value={episodesData?.total || 0} unit={t('unit.episode')} />
                            <Stat label={t('stat.understood')} value={understandProgress?.understood_count ?? understoodCount} />
                            <Stat label={t('stat.assets')} value={assetsData?.total || 0} unit={t('unit.items')} />
                            <Stat label={t('stat.pits')} value={pitsData?.total || 0} unit={t('unit.pits')} />
                            {mainPlot?.current_arc && (
                                <div className="flex min-w-0 items-baseline gap-1.5">
                                    <dt className="mf-label shrink-0">{t('stat.currentArc')}</dt>
                                    <dd className="m-0 max-w-[48ch] truncate text-[13px] font-medium leading-[1.5] text-[var(--text-primary)]">
                                        {mainPlot.current_arc}
                                    </dd>
                                </div>
                            )}
                            <div className="ml-auto flex items-center gap-2">
                                <dt className="mf-label shrink-0">{t('stat.outputLanguage')}</dt>
                                <dd className="m-0">
                                    <Select
                                        size="small"
                                        aria-label={t('header.languageAria')}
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
                    </header>}

                    {/* Whole-book understanding progress */}
                    {(activeView === 'episodes' || understandProgress?.active) && understandProgress && understandProgress.total_episodes > 0 && (
                        <div className="mf-well px-4">
                            <div className="flex min-h-10 flex-wrap items-center gap-x-3 gap-y-1 py-2 text-[12px]">
                                {understandProgress.active ? (
                                    <span role="status" className="flex shrink-0 items-center gap-2 font-medium text-[var(--text-primary)]">
                                        <span aria-hidden="true" className="w-2 h-2 rounded-full bg-[var(--accent)]" />
                                        {t('progress.understandingActive')}
                                    </span>
                                ) : (
                                    <span className="shrink-0 font-medium text-[var(--text-primary)]">{t('progress.title')}</span>
                                )}
                                <span className="mf-num shrink-0 text-[var(--text-secondary)]">
                                    {understandProgress.batch_total
                                        ? t('progress.batch', { done: understandProgress.batch_completed ?? 0, count: understandProgress.batch_total })
                                        : t('progress.total', { done: understandProgress.understood_count, count: understandProgress.total_episodes })}
                                </span>
                                {understandProgress.batch_total && (
                                    <span className="mf-num shrink-0 text-[var(--text-muted)]">
                                        {t('progress.library', { done: understandProgress.understood_count, count: understandProgress.total_episodes })}
                                    </span>
                                )}
                                <span className="mf-num shrink-0 text-[var(--text-muted)]">
                                    {t('concurrency.label', { value: understandProgress.concurrency })}
                                </span>
                                <div
                                    role="progressbar"
                                    aria-label={t('progress.title')}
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
                                    <span className="shrink-0">{t('progress.current', { number: understandProgress.current_episode_label })}</span>
                                    {understandProgress.phase_label && <span className="shrink-0">{understandProgress.phase_label}</span>}
                                    <span className="mf-num shrink-0">({understandProgress.episode_pct}%)</span>
                                    {typeof understandProgress.elapsed_sec === 'number' && (
                                        <span className="mf-num shrink-0">
                                            {Math.floor(understandProgress.elapsed_sec / 60)}m{String(understandProgress.elapsed_sec % 60).padStart(2, '0')}s
                                        </span>
                                    )}
                                    <span className="flex min-w-[200px] flex-1 items-center gap-2">
                                        <span className="shrink-0 text-[var(--text-muted)]">{t('progress.episodeStage')}</span>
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
                                        aria-label={t('episodes.sourceAria')}
                                        type="button"
                                        value={sourceGroup}
                                        options={[
                                            { label: t('sourceFilter.all'), value: '' },
                                            { label: t('source.manga'), value: 'import' },
                                            { label: t('source.novel'), value: 'novel' },
                                            { label: t('source.generated'), value: 'generated' },
                                            { label: t('source.linked'), value: 'linked' },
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
                                            {t('episodes.branchLabel')}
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
                                            <Select.Option value="">{t('episodes.allBranches')}</Select.Option>
                                            {branches?.map((b) => (
                                                <Select.Option key={b.id} value={b.id}>
                                                    {b.name} {b.is_default ? t('episodes.defaultSuffix') : ''}
                                                </Select.Option>
                                            ))}
                                        </Select>
                                    </div>
                                </div>
                                <div className="flex min-w-0 flex-wrap items-center gap-2">
                                    <Link to={`/projects/${projectId}/continuations`} className="mf-link text-[13px]">{t('episodes.continuationPlans')}</Link>
                                    {understoodCount > 0 && (
                                        <Button
                                            theme="light"
                                            loading={consolidateMemoryMutation.isPending}
                                            onClick={() => consolidateMemoryMutation.mutate()}
                                        >
                                            {t('action.consolidateMemory')}
                                        </Button>
                                    )}
                                    {episodes.length > 0 && (
                                        <Button
                                            theme="light"
                                            icon={<IconRefresh />}
                                            onClick={() => {
                                                Modal.confirm({
                                                    title: t('confirm.rerunTitle'),
                                                    content: t('confirm.rerunContent'),
                                                    onOk: () => batchUnderstandMutation.mutate(true),
                                                })
                                            }}
                                        >
                                            {t('action.rerunUnderstand')}
                                        </Button>
                                    )}
                                </div>
                            </div>

                            {directoryError && <LoadError text={t('error.episodesLoad')} />}
                            {directoryLoading ? (
                                <TableSkeleton />
                            ) : directoryEmpty && !sourceGroup ? (
                                <div className="border-y border-[var(--border)]">
                                    <EmptyState title={t('episodes.emptyTitle')}>
                                        <div>{t('episodes.emptyBody')}</div>
                                        <div className="flex gap-2 pt-2">
                                            <Button theme="light" icon={<IconPlus />} onClick={() => setShowImport(true)}>
                                                {t('action.importEpisodes')}
                                            </Button>
                                            <Button
                                                theme="light"
                                                icon={<IconLink />}
                                                onClick={() => navigate(`/projects/${projectId}/imports/mangadex`)}
                                            >
                                                {t('action.mangadexFetch')}
                                            </Button>
                                        </div>
                                    </EmptyState>
                                </div>
                            ) : (
                                <Table
                                    columns={episodeColumns}
                                    dataSource={directory?.items ?? []}
                                    empty={t('episodes.filteredEmpty')}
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
                        <section className="mf-reference-sheet space-y-6">
                            {hasSourceMemory && (
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <h2 className="mf-title m-0 text-[20px]">{t('story.continuationTitle')}</h2>
                                    <Link to="?view=story&mode=source" className="mf-link text-[14px]">
                                        {t('story.viewSourceFacts')}
                                    </Link>
                                </div>
                            )}

                            <div className="space-y-3">
                                <div className="flex flex-wrap items-start justify-between gap-2">
                                    <div className="space-y-1">
                                        <h2 className="mf-title m-0 text-[20px]">{t('story.mainPlotTitle')}</h2>
                                        <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                            {t('story.mainPlotHint')}
                                        </p>
                                    </div>
                                    {storyBible?.last_updated_episode && (
                                        <span className="mf-label shrink-0">
                                            <Trans ns="projectDetail" i18nKey="story.syncedTo" values={{ number: storyBible.last_updated_episode }} components={{ number: <span className="mf-num" /> }} />
                                        </span>
                                    )}
                                </div>

                                {!mainPlot?.core_conflict && !mainPlot?.current_arc ? (
                                    <EmptyState title={t('story.mainPlotEmpty')}>
                                        <div>{t('story.mainPlotEmptyBody')}</div>
                                    </EmptyState>
                                ) : (
                                    <dl className="m-0 divide-y divide-[var(--border)]">
                                        <FactRow term={t('story.coreConflict')}>{mainPlot?.core_conflict || t('fallback.notYet')}</FactRow>
                                        <FactRow term={t('story.currentArc')}>{mainPlot?.current_arc || t('fallback.notYet')}</FactRow>
                                        <FactRow term={t('story.protagonistGoal')}>{mainPlot?.protagonist_goal || t('fallback.notYet')}</FactRow>
                                        <FactRow term={t('story.nextHook')}>{mainPlot?.next_hook || mainPlot?.arc_progress || t('fallback.notYet')}</FactRow>
                                    </dl>
                                )}

                                {storyBible?.art_style && (
                                    <dl className="m-0 border-t border-[var(--border)] pt-3">
                                        <FactRow term={t('story.artStyleAnchor')}>{storyBible.art_style}</FactRow>
                                    </dl>
                                )}
                            </div>

                            {coreRules.length > 0 && (
                                <dl className="m-0">
                                    <dt className="mf-label border-b border-[var(--border)] pb-2">
                                        {t('story.coreRules')} <span className="mf-num">({coreRules.length})</span>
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
                                        {t('story.discoveredRules')} <span className="mf-num">({discoveredRules.length})</span>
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
                                        {t('story.arcSummaries')} <span className="mf-num">({arcSummaries.length})</span>
                                    </dt>
                                    <dd className="m-0 divide-y divide-[var(--border-subtle)]">
                                        {arcSummaries.map((arc, idx) => (
                                            <div key={arc.key || idx} className="space-y-1 py-2.5">
                                                <div className="mf-num text-[13px] font-semibold text-[var(--text-primary)]">
                                                    {t('story.arcRange', { start: arc.start_episode, end: arc.end_episode })}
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
                                            {t('story.longSummaryTitle')}
                                        </h3>
                                        <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                            {t('story.longSummaryHint')}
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
                                            {t('story.reviseSummary')}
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
                                                {t('common:action.cancel')}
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
                                                            Toast.success(t('toast.longSummarySaved'))
                                                        })
                                                        .catch(() => {})
                                                }}
                                            >
                                                {t('common:action.save')}
                                            </Button>
                                        </div>
                                    )}
                                </div>
                                {editingSummary ? (
                                    <TextArea value={longSummaryDraft} onChange={setLongSummaryDraft} rows={8} />
                                ) : (
                                    <p className="m-0 whitespace-pre-wrap text-[14px] leading-[1.7] text-[var(--text-secondary)]">
                                        {project.long_summary || t('story.longSummaryEmpty')}
                                    </p>
                                )}
                            </div>

                            {/* Manual canon rules + RAG search */}
                            <div className="grid grid-cols-1 gap-6 border-t border-[var(--border)] pt-4 lg:grid-cols-2">
                                <div className="space-y-2">
                                    <h3 className="m-0 text-[14px] font-semibold text-[var(--text-primary)]">
                                        {t('story.canonTitle')}
                                    </h3>
                                    <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                        {t('story.canonHint')}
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
                                        placeholder={t('story.canonPlaceholder')}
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
                                                        Toast.success(t('toast.canonSaved'))
                                                    })
                                                    .catch(() => {})
                                            }}
                                        >
                                            {t('story.saveCanon')}
                                        </Button>
                                        {!canonValid && (
                                            <span className="text-[12px] text-[var(--status-danger)]">{t('story.canonInvalid')}</span>
                                        )}
                                    </div>
                                </div>

                                <div className="space-y-2">
                                    <h3 className="m-0 text-[14px] font-semibold text-[var(--text-primary)]">
                                        {t('story.ragTitle')}
                                    </h3>
                                    <p className="m-0 text-[12px] text-[var(--text-muted)]">
                                        {t('story.ragHint')}
                                    </p>
                                    <div className="flex gap-2">
                                        <Input
                                            value={ragQuery}
                                            onChange={setRagQuery}
                                            aria-label={t('story.ragAria')}
                                            placeholder={t('story.ragPlaceholder')}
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
                                            {t('story.ragSearch')}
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
                                                            {t('common:episode.numbered', { number: String(r.payload.episode_number) })}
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
                        <section className="mf-reference-sheet space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                                <div className="flex flex-wrap items-center gap-2">
                                    <Select
                                        size="small"
                                        aria-label={t('assets.typeAria')}
                                        value={assetTypeFilter || ''}
                                        onChange={(v) => {
                                            setAssetTypeFilter(v ? String(v) : undefined)
                                            setAssetPage(1)
                                        }}
                                        style={{ width: 160 }}
                                    >
                                        <Select.Option value="">{t('assets.allTypes')}</Select.Option>
                                        {ASSET_TYPE_OPTIONS.map((opt) => (
                                            <Select.Option key={opt.value} value={opt.value}>
                                                {t(opt.label)}
                                            </Select.Option>
                                        ))}
                                    </Select>
                                    <RadioGroup
                                        type="button"
                                        buttonSize="small"
                                        aria-label={t('assets.viewAria')}
                                        value={assetViewMode}
                                        onChange={(e) => setAssetViewMode(e.target.value as 'gallery' | 'table')}
                                        options={[
                                            { label: t('assets.galleryView'), value: 'gallery' },
                                            { label: t('assets.listView'), value: 'table' },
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
                                            {t('assets.mergeSelected', { count: selectedAssetIds.length })}
                                        </Button>
                                    )}
                                    <Button
                                        size="small"
                                        theme="light"
                                        icon={<IconSearch />}
                                        loading={clusterMutation.isPending}
                                        onClick={() => clusterMutation.mutate()}
                                    >
                                        {t('assets.cluster')}
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreateAsset(true)}>
                                        {t('assets.create')}
                                    </Button>
                                </div>
                            </div>

                            {assetsError && <LoadError text={t('error.assetsLoad')} />}
                            {assetsLoading ? (
                                <AssetGridSkeleton />
                            ) : assets.length === 0 ? (
                                <EmptyState title={t('assets.emptyTitle')}>
                                    <div>{t('assets.emptyBody')}</div>
                                    <Button
                                        size="small"
                                        theme="light"
                                        icon={<IconPlus />}
                                        className="mt-2"
                                        onClick={() => setShowCreateAsset(true)}
                                    >
                                        {t('assets.create')}
                                    </Button>
                                </EmptyState>
                            ) : assetViewMode === 'gallery' ? (
                                <div className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-4">
                                    {assets.map((asset) => {
                                        const typeKey: AssetTypeKey | undefined = ASSET_TYPE_KEYS[asset.type]
                                        const typeLabel = typeKey ? t(typeKey) : asset.type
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
                                                    aria-label={t('assets.viewReferencesAria', { name: asset.name })}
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
                                                            aria-label={t('assets.selectAria', { name: asset.name })}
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
                                                        {epCount > 0 && <span className="mf-num">{t('unit.episodeCount', { count: epCount })}</span>}
                                                        {asset.tags?.role && <span>{asset.tags.role}</span>}
                                                        {aliases.length > 0 && (
                                                            <span className="truncate">{t('assets.aliasesLabel')}{aliases.join(' / ')}</span>
                                                        )}
                                                    </div>
                                                    <p className="m-0 text-[13px] leading-[1.6] text-[var(--text-secondary)]" title={asset.description || undefined}>
                                                        {asset.description ? brief(asset.description, 30) : t('assets.noDescription')}
                                                    </p>
                                                    {asset.tags?.speech_style && (
                                                        <p className="m-0 text-[12px] leading-[1.5] text-[var(--text-secondary)]">
                                                            <span className="font-medium text-[var(--text-primary)]">{t('assets.speechStyle')}</span>
                                                            {asset.tags.speech_style}
                                                        </p>
                                                    )}
                                                    {vtags.length > 0 && (
                                                        <div className="flex flex-wrap gap-1">
                                                            {vtags.slice(0, 4).map((tag, idx) => (
                                                                <span
                                                                    key={idx}
                                                                    className="rounded border border-[var(--border)] px-2 py-1.5 text-[12px] leading-[1.4] text-[var(--text-muted)]"
                                                                >
                                                                    {String(tag)}
                                                                </span>
                                                            ))}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="flex items-center justify-between gap-2 border-t border-[var(--border)] px-3 py-2">
                                                    <div className="flex items-center gap-1">
                                                        <Button size="small" theme="light" onClick={() => setImageAsset(asset)}>
                                                            {t('assets.references', { count: asset.image_count || 0 })}
                                                        </Button>
                                                        <Button size="small" theme="light" onClick={() => setEditingAsset(asset)}>
                                                            {t('common:action.edit')}
                                                        </Button>
                                                    </div>
                                                    <div className="flex items-center gap-1">
                                                        <Button
                                                            size="small"
                                                            theme="borderless"
                                                            icon={<IconSearch />}
                                                            aria-label={t('assets.findSimilarAria')}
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
                                                            aria-label={t('assets.deleteAria', { name: asset.name })}
                                                            onClick={() => {
                                                                Modal.confirm({
                                                                    title: t('confirm.deleteAssetTitle', { name: asset.name }),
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
                                            title: t('field.name'),
                                            dataIndex: 'name',
                                            key: 'name',
                                            width: 150,
                                            render: (text: string) => <span className="font-medium text-[var(--text-primary)]">{text}</span>,
                                        },
                                        {
                                            title: t('field.type'),
                                            dataIndex: 'type',
                                            key: 'type',
                                            width: 110,
                                            render: (type: string) => {
                                                const key: AssetTypeKey | undefined = ASSET_TYPE_KEYS[type]
                                                return <span className="text-[var(--text-secondary)]">{key ? t(key) : type}</span>
                                            },
                                        },
                                        { title: t('assets.colDescription'), dataIndex: 'description', key: 'description' },
                                        {
                                            title: t('assets.colReferences'),
                                            dataIndex: 'image_count',
                                            key: 'image_count',
                                            width: 90,
                                            render: (c: number) => <span className="mf-num">{t('assets.imageCount', { count: c || 0 })}</span>,
                                        },
                                        {
                                            title: t('assets.colActions'),
                                            key: 'actions',
                                            width: 180,
                                            render: (_: unknown, record: Asset) => (
                                                <div className="flex gap-1">
                                                    <Button size="small" theme="light" onClick={() => setImageAsset(record)}>
                                                        {t('assets.referencesShort')}
                                                    </Button>
                                                    <Button size="small" theme="light" onClick={() => setEditingAsset(record)}>
                                                        {t('common:action.edit')}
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
                                        {t('pitsTable.statusLabel')}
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
                                        <Select.Option value="">{t('pitsTable.all')}</Select.Option>
                                        <Select.Option value="open">{t('pitStatus.open')}</Select.Option>
                                        <Select.Option value="resolved">{t('pitsTable.resolved')}</Select.Option>
                                        <Select.Option value="abandoned">{t('pitStatus.abandoned')}</Select.Option>
                                    </Select>
                                </div>
                                <div className="flex flex-wrap items-center gap-2">
                                    {hasSourceMemory && (
                                        <Link to="?view=pits&mode=source" className="mf-link text-[13px]">
                                            {t('pitsToolbar.viewSourcePits')}
                                        </Link>
                                    )}
                                    <Button size="small" theme="light" onClick={() => setPitViewMode('timeline')}>
                                        {t('pitsToolbar.backToTimeline')}
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreatePit(true)}>
                                        {t('pitsToolbar.createPitNew')}
                                    </Button>
                                </div>
                            </div>

                            {pitsError && <LoadError text={t('error.pitsLoad')} />}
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
                                    {t('branches.hint')}
                                </p>
                                <div className="flex flex-wrap items-center gap-2">
                                    <Button size="small" theme="light" icon={<IconCopy />} onClick={() => setShowFork(true)}>
                                        {t('branches.fork')}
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
                                        {t('branches.diff')}
                                    </Button>
                                    <Button
                                        size="small"
                                        theme="light"
                                        onClick={() => {
                                            setDiffResult(null)
                                            setShowMerge(true)
                                        }}
                                    >
                                        {t('branches.merge')}
                                    </Button>
                                    <Button size="small" theme="solid" icon={<IconPlus />} onClick={() => setShowCreateBranch(true)}>
                                        {t('branches.createEmpty')}
                                    </Button>
                                </div>
                            </div>

                            {branchesError && <LoadError text={t('error.branchesLoad')} />}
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
                title={t('importModal.title')}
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
                    <Form.Select field="branch_id" label={t('importModal.branch')} style={{ width: '100%' }}>
                        {branches?.map((b) => (
                            <Select.Option key={b.id} value={b.id}>
                                {b.name}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.InputNumber
                            field="number"
                            label={t('importModal.order')}
                            min={0.01}
                            step={1}
                            style={{ width: '100%' }}
                            rules={[{ required: true }]}
                        />
                        <Form.Input field="label" label={t('importModal.displayLabel')} />
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <Form.Select field="category" label={t('importModal.category')} style={{ width: '100%' }} initValue="regular">
                            <Select.Option key={t('category.regular')} value="regular">{t('category.regular')}</Select.Option>
                            <Select.Option key={t('category.special')} value="special">{t('category.special')}</Select.Option>
                            <Select.Option key={t('category.extra')} value="extra">{t('category.extra')}</Select.Option>
                        </Form.Select>
                        <Form.Input field="title" label={t('importModal.titleField')} />
                    </div>
                    <Form.Checkbox field="auto_understand" label={t('importModal.autoUnderstand')} />
                    <div className="mb-4">
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('importModal.filesLabel')}</label>
                        <input
                            type="file"
                            multiple
                            accept="image/*,.zip"
                            onChange={(e) => e.target.files && setUploadFiles(Array.from(e.target.files))}
                            className="block w-full text-sm text-[var(--text-secondary)] file:mr-4 file:py-1.5 file:px-3 file:rounded-[4px] file:border file:border-[var(--border)] file:text-xs file:font-medium file:bg-[var(--bg-elevated)] file:text-[var(--text-primary)] hover:file:border-[var(--accent)]"
                        />
                        {uploadFiles.length > 0 && (
                            <div className="mt-1.5 text-[12px] text-[var(--accent)]">{t('importModal.filesSelected', { count: uploadFiles.length })}</div>
                        )}
                    </div>
                    <div className="flex justify-end gap-2">
                        <Button onClick={() => setShowImport(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={importMutation.isPending}>
                            {t('importModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            {/* MODAL: CONTINUE GENERATION */}
            <Modal
                title={t('action.continueNext')}
                visible={showContinue}
                onCancel={() => setShowContinue(false)}
                footer={null}
                width={560}
            >
                <div className="space-y-4">
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('continueModal.baseLabel')}</label>
                        <Select
                            value={continueForm.base_episode_id}
                            onChange={(v) => setContinueForm({ ...continueForm, base_episode_id: String(v || '') })}
                            style={{ width: '100%' }}
                            placeholder={t('continueModal.basePlaceholder')}
                        >
                            {continuationEpisodes.map((e: Episode) => (
                                <Select.Option key={e.id} value={e.id}>
                                    {t('episodeOption', { number: e.label, title: e.title || (STATUS_META[e.status] ? t(STATUS_META[e.status].label) : e.status) })}
                                </Select.Option>
                            ))}
                        </Select>
                    </div>
                    <Button theme="solid"
                        disabled={!continuationBase || !canStartNovelContinuation(continuationBase)}
                        onClick={() => {
                            setShowContinue(false)
                            navigate(`/projects/${projectId}/episodes/${continueForm.base_episode_id}?continue=novel`)
                        }}>{t('continueModal.bySource')}</Button>
                    {!linkedBase && <>
                    <div className="space-y-1 border-t border-[var(--border)] pt-3">
                        <h3 className="m-0 text-[14px] font-semibold">{t('source.generated')}</h3>
                        <p className="m-0 text-[13px] text-[var(--text-secondary)]">{t('continueModal.freeHint')}{continuePageArt()}</p>
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <div>
                            <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('continueModal.tone')}</label>
                            <Select
                                value={continueForm.tone}
                                onChange={(v) => setContinueForm({ ...continueForm, tone: String(v || 'main') })}
                                style={{ width: '100%' }}
                            >
                                <Select.Option value="main">{t('tone.main')}</Select.Option>
                                <Select.Option value="pit_resolve">{t('tone.pitResolve')}</Select.Option>
                                <Select.Option value="climax">{t('tone.climax')}</Select.Option>
                                <Select.Option value="daily">{t('tone.daily')}</Select.Option>
                                <Select.Option value="filler">{t('tone.filler')}</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('continueModal.contextProfile')}</label>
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
                                <Select.Option value="quality">{t('contextProfile.quality')}</Select.Option>
                                <Select.Option value="balanced">{t('contextProfile.balanced')}</Select.Option>
                                <Select.Option value="cost">{t('contextProfile.cost')}</Select.Option>
                            </Select>
                        </div>
                    </div>
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('continueModal.customTitle')}</label>
                        <Input
                            value={continueForm.title}
                            onChange={(v) => setContinueForm({ ...continueForm, title: v })}
                            placeholder={t('continueModal.customTitlePlaceholder')}
                        />
                    </div>
                    <div>
                        <label className="mb-1 block text-[13px] font-medium text-[var(--text-primary)]">{t('continueModal.instructions')}</label>
                        <TextArea
                            value={continueForm.custom_instructions}
                            onChange={(v) => setContinueForm({ ...continueForm, custom_instructions: v })}
                            placeholder={t('continueModal.instructionsPlaceholder')}
                            rows={3}
                        />
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">{t('continueModal.imageBackend')}</label>
                            <Select
                                value={continueForm.image_backend}
                                onChange={(v) => setContinueForm({ ...continueForm, image_backend: v ? String(v) : undefined })}
                                style={{ width: '100%' }}
                                placeholder={t('continueModal.defaultBackend')}
                            >
                                <Select.Option value="antigravity">{t('imageBackend.antigravity')}</Select.Option>
                                <Select.Option value="codex_imagegen">{t('imageBackend.codex')}</Select.Option>
                                <Select.Option value="openai">OpenAI (GPT-Image)</Select.Option>
                                <Select.Option value="gemini">Gemini (Nano Banana)</Select.Option>
                                <Select.Option value="custom">Custom HTTP</Select.Option>
                                <Select.Option value="mock">{t('imageBackend.mock')}</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">{t('continueModal.imageModel')}</label>
                            <Select
                                value={continueForm.image_model}
                                onChange={(v) => setContinueForm({ ...continueForm, image_model: v ? String(v) : undefined })}
                                style={{ width: '100%' }}
                                placeholder={t('continueModal.defaultModel')}
                            >
                                <Select.Option value="gpt-image-2">gpt-image-2</Select.Option>
                                <Select.Option value="gemini-3.1-flash-image">gemini-3.1-flash-image (NB2)</Select.Option>
                                <Select.Option value="gemini-3-pro-image">gemini-3-pro-image</Select.Option>
                            </Select>
                        </div>
                        <div>
                            <label className="mb-1 block text-[12px] font-medium text-[var(--text-secondary)]">{t('continueModal.imageSize')}</label>
                            <Select
                                value={continueForm.image_size}
                                onChange={(v) => setContinueForm({ ...continueForm, image_size: String(v || '1024x1024') })}
                                style={{ width: '100%' }}
                            >
                                <Select.Option value="1024x1024">{t('imageSize.auto')}</Select.Option>
                                <Select.Option value="1024x1536">{t('imageSize.portrait')}</Select.Option>
                            </Select>
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button onClick={() => setShowContinue(false)}>{t('common:action.cancel')}</Button>
                        <Button
                            theme="solid"
                            loading={continueMutation.isPending}
                            disabled={!continueForm.base_episode_id}
                            onClick={() => continueMutation.mutate()}
                        >
                            {t('continueModal.start')}
                        </Button>
                    </div>
                    </>}
                </div>
            </Modal>

            {/* MODAL: CREATE PIT */}
            <Modal title={t('pitsToolbar.createPit')} visible={showCreatePit} onCancel={() => setShowCreatePit(false)} footer={null}>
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
                    <Form.Input field="title" label={t('pitModal.titleField')} rules={[{ required: true }]} />
                    <Form.TextArea field="description" label={t('pitModal.descriptionField')} rows={3} />
                    <Form.InputNumber field="priority" label={t('pitModal.priorityField')} min={0} max={10} />
                    <Form.Select field="introduced_episode_id" label={t('pitModal.introducedField')} style={{ width: '100%' }} rules={[{ required: true }]} optionList={episodeOptions} />
                    <Form.Input field="trigger_hint" label={t('pitModal.triggerHintField')} />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreatePit(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={createPitMutation.isPending}>
                            {t('pitModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            {/* MODAL: RESOLVE PIT */}
            <Modal
                title={t('resolveModal.title')}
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
                        <Form.Select field="resolved_episode_id" label={t('resolveModal.episodeField')} style={{ width: '100%' }} rules={[{ required: true }]} optionList={episodeOptions} />
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setShowResolvePit(false)}>{t('common:action.cancel')}</Button>
                            <Button htmlType="submit" theme="solid" loading={resolvePitMutation.isPending}>
                                {t('resolveModal.submit')}
                            </Button>
                        </div>
                    </Form>
                )}
            </Modal>

            {/* MODAL: ASSET IMAGES */}
            <Modal
                title={t('imagesModal.title', { name: imageAsset?.name || '' })}
                visible={!!imageAsset}
                onCancel={() => setImageAsset(null)}
                footer={null}
                width={700}
            >
                <div className="flex flex-wrap items-center gap-3 mb-4">
                    <Select value={uploadImageKind} onChange={(v) => setUploadImageKind(String(v))} style={{ width: 170 }}>
                        <Select.Option value="reference">{t('imageKind.reference')}</Select.Option>
                        <Select.Option value="turnaround">{t('imageKind.turnaround')}</Select.Option>
                        <Select.Option value="thumbnail">{t('imageKind.thumbnail')}</Select.Option>
                        <Select.Option value="lora_dataset">{t('imageKind.loraDataset')}</Select.Option>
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
                        {t('imagesModal.upload')}
                    </Button>
                    <Button
                        loading={uploadImageMutation.isPending}
                        onClick={() => {
                            uploadAsPrimary.current = true
                            fileInputRef.current?.click()
                        }}
                    >
                        {t('imagesModal.uploadPrimary')}
                    </Button>
                    <span className="text-[12px] text-[var(--text-muted)]">{t('imagesModal.replaceHint')}</span>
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
                    <EmptyState title={t('imagesModal.emptyTitle')}>
                        <div>{t('imagesModal.emptyBody')}</div>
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
                                                    ? t('imageBadge.primary')
                                                    : isAutomaticPrimary
                                                      ? t('imageBadge.autoPrimary')
                                                      : img.kind === 'reference'
                                                        ? t('imageBadge.reference')
                                                        : img.kind === 'turnaround'
                                                          ? t('imageBadge.turnaround')
                                                          : t('imageBadge.candidate')}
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
                                                    {t('imagesModal.setPrimary')}
                                                </Button>
                                            )}
                                            <Button
                                                size="small"
                                                type="danger"
                                                theme="borderless"
                                                icon={<IconDelete />}
                                                aria-label={t('imagesModal.deleteAria')}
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
                                                    {t('imagesModal.viewSource')}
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
            <Modal title={t('createAssetModal.title')} visible={showCreateAsset} onCancel={() => setShowCreateAsset(false)} footer={null}>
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
                    <Form.Select field="type" label={t('createAssetModal.typeField')} style={{ width: '100%' }} rules={[{ required: true }]}>
                        {ASSET_TYPE_OPTIONS.map((opt) => (
                            <Select.Option key={t(opt.label)} value={opt.value}>
                                {t(opt.label)}
                            </Select.Option>
                        ))}
                    </Form.Select>
                    <Form.Input field="name" label={t('field.name')} rules={[{ required: true }]} />
                    <Form.TextArea field="description" label={t('createAssetModal.descriptionField')} rows={4} />
                    <Form.Input field="visual_tags" label={t('createAssetModal.tagsField')} placeholder="pink twin-tails, blue sailor uniform, star-shaped key" />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreateAsset(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={createAssetMutation.isPending}>
                            {t('createAssetModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title={t('editAssetModal.title')} visible={!!editingAsset} onCancel={() => setEditingAsset(null)} footer={null}>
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
                        <Form.Input field="name" label={t('field.name')} rules={[{ required: true }]} />
                        <Form.TextArea field="description" label={t('editAssetModal.descriptionField')} rows={4} />
                        <Form.Input field="visual_tags" label={t('editAssetModal.tagsField')} />
                        {editingAsset.type === 'character' && (
                            <Form.Input field="speech_style" label={t('editAssetModal.speechStyleField')} />
                        )}
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setEditingAsset(null)}>{t('common:action.cancel')}</Button>
                            <Button htmlType="submit" theme="solid" loading={updateAssetMutation.isPending}>
                                {t('editAssetModal.submit')}
                            </Button>
                        </div>
                    </Form>
                )}
            </Modal>

            <Modal
                title={t('mergeAssetModal.title', { count: selectedAssetIds.length })}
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
                    <Form.Input field="target_name" label={t('mergeAssetModal.nameField')} rules={[{ required: true }]} />
                    <Form.TextArea field="target_description" label={t('mergeAssetModal.descriptionField')} rows={3} />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowAssetMerge(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={assetMergeMutation.isPending}>
                            {t('mergeAssetModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title={t('similarModal.title')} visible={showSimilar} onCancel={() => setShowSimilar(false)} footer={null}>
                {similarAssets.length === 0 ? (
                    <EmptyState title={t('similarModal.empty')} />
                ) : (
                    <Table
                        dataSource={similarAssets}
                        rowKey="asset_id"
                        pagination={false}
                        size="small"
                        columns={[
                            { title: t('field.name'), dataIndex: 'name', key: 'name' },
                            { title: t('field.type'), dataIndex: 'asset_type', key: 'asset_type', width: 90 },
                            {
                                title: t('similarModal.similarity'),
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
                title={t('clusterModal.title')}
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
                                { key: t('clusterModal.totalAssets'), value: String(clusterData.total_assets) },
                                { key: t('clusterModal.duplicateClusters'), value: String(clusterData.clusters.length) },
                                { key: t('clusterModal.standaloneAssets'), value: String(clusterData.unclustered) },
                            ]}
                        />
                        {clusterData.clusters.length === 0 ? (
                            <EmptyState title={t('clusterModal.empty')} />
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
                                            {t('clusterModal.mergeCluster')}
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
            <Modal title={t('createBranchModal.title')} visible={showCreateBranch} onCancel={() => setShowCreateBranch(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        createBranchMutation.mutate({
                            name: String(values.name || ''),
                            description: values.description ? String(values.description) : undefined,
                        })
                    }}
                >
                    <Form.Input field="name" label={t('branchCol.name')} rules={[{ required: true }]} />
                    <Form.TextArea field="description" label={t('createBranchModal.descriptionField')} />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowCreateBranch(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={createBranchMutation.isPending}>
                            {t('createBranchModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal title={t('forkModal.title')} visible={showFork} onCancel={() => setShowFork(false)} footer={null}>
                <Form
                    onSubmit={(values: Record<string, unknown>) => {
                        forkMutation.mutate({
                            episode_id: String(values.episode_id || ''),
                            branch_name: String(values.branch_name || ''),
                            description: values.description ? String(values.description) : undefined,
                        })
                    }}
                >
                    <Form.Select field="episode_id" label={t('forkModal.episodeField')} style={{ width: '100%' }} rules={[{ required: true }]} optionList={episodeOptions} />
                    <Form.Input field="branch_name" label={t('forkModal.nameField')} placeholder={t('forkModal.namePlaceholder')} rules={[{ required: true }]} />
                    <Form.TextArea field="description" label={t('forkModal.descriptionField')} />
                    <div className="flex justify-end gap-2 mt-4">
                        <Button onClick={() => setShowFork(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={forkMutation.isPending}>
                            {t('forkModal.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal
                title={t('diffModal.title')}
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
                        <Form.Select field="source_branch_id" label={t('diffModal.sourceField')} style={{ width: '100%' }} rules={[{ required: true }]}>
                            {branches?.map((b) => (
                                <Select.Option key={b.id} value={b.id}>
                                    {b.name}
                                </Select.Option>
                            ))}
                        </Form.Select>
                        <Form.Select field="target_branch_id" label={t('diffModal.targetField')} style={{ width: '100%' }} rules={[{ required: true }]}>
                            {branches?.map((b) => (
                                <Select.Option key={b.id} value={b.id}>
                                    {b.name}
                                </Select.Option>
                            ))}
                        </Form.Select>
                    </div>
                    <div className="flex justify-end gap-2 mt-3">
                        <Button htmlType="submit" theme="solid" loading={diffMutation.isPending}>
                            {t('branches.diff')}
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
                                { title: t('diffModal.numberCol'), dataIndex: 'label', key: 'label', width: 80 },
                                { title: t('diffModal.sourceTitle'), dataIndex: 'title_source', key: 'title_source', render: (text: string | null) => text || t('fallback.none') },
                                { title: t('diffModal.targetTitle'), dataIndex: 'title_target', key: 'title_target', render: (text: string | null) => text || t('fallback.none') },
                                { title: t('diffModal.sourceStatus'), dataIndex: 'source_status', key: 'source_status', width: 100, render: (text: string | null) => text || t('fallback.none') },
                                { title: t('diffModal.targetStatus'), dataIndex: 'target_status', key: 'target_status', width: 100, render: (text: string | null) => text || t('fallback.none') },
                            ]}
                        />
                    </div>
                )}
            </Modal>

            <Modal
                title={t('mergeModal.title')}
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
                            <Form.Select field="source_branch_id" label={t('mergeModal.sourceField')} style={{ width: '100%' }} rules={[{ required: true }]}>
                                {branches?.map((b) => (
                                    <Select.Option key={b.id} value={b.id}>
                                        {b.name}
                                    </Select.Option>
                                ))}
                            </Form.Select>
                            <Form.Select field="target_branch_id" label={t('mergeModal.targetField')} style={{ width: '100%' }} rules={[{ required: true }]}>
                                {branches?.map((b) => (
                                    <Select.Option key={b.id} value={b.id}>
                                        {b.name}
                                    </Select.Option>
                                ))}
                            </Form.Select>
                        </div>
                        <div className="flex justify-end gap-2 mt-4">
                            <Button onClick={() => setShowMerge(false)}>{t('common:action.cancel')}</Button>
                            <Button htmlType="submit" theme="solid" loading={diffMutation.isPending}>
                                {t('mergeModal.analyze')}
                            </Button>
                        </div>
                    </Form>
                ) : (
                    <div className="space-y-4">
                        {mergeItems.length === 0 ? (
                            <EmptyState title={t('mergeModal.empty')} />
                        ) : (
                            <Table
                                size="small"
                                pagination={false}
                                dataSource={mergeItems}
                                rowKey={(r?: MergeItem) => `${r?.item_type}-${r?.source_id}`}
                                columns={[
                                    { title: t('field.type'), dataIndex: 'item_type', key: 'item_type', width: 100 },
                                    { title: t('mergeModal.idCol'), dataIndex: 'source_id', key: 'source_id' },
                                    {
                                        title: t('mergeModal.decisionCol'),
                                        dataIndex: 'action',
                                        key: 'action',
                                        width: 180,
                                        render: (action: string, _r: MergeItem, index: number) => (
                                            <RadioGroup
                                                type="button"
                                                value={action}
                                                options={[
                                                    { label: t('mergeModal.adopt'), value: 'adopt' },
                                                    { label: t('mergeModal.skip'), value: 'skip' },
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
                            <Button onClick={() => setShowMerge(false)}>{t('common:action.cancel')}</Button>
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
                                {t('mergeModal.confirm', { count: mergeItems.filter((i) => i.action === 'adopt').length })}
                            </Button>
                        </div>
                    </div>
                )}
            </Modal>
        </div>
    )
}
