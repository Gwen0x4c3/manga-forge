import { useEffect, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Banner, Button, Empty, Input, InputNumber, Modal, Select, Spin, TabPane, Tabs, Tag, TextArea, Toast } from '@douyinfe/semi-ui'
import { novelService } from '@/services/novel'
import type { NovelBulkRun, NovelChapter, NovelSeries, NovelVisualProfile } from '@/services/novel'
import { projectService } from '@/services/project'
import NovelOutputLanguage from '@/components/NovelOutputLanguage'
import DeleteProjectButton from '@/components/DeleteProjectButton'
import { defaultNovelLanguage, normalizeNovelLanguage } from '@/utils/novelLanguage'
import NovelPlanning from './NovelPlanning'
import AssetReadiness from './AssetReadiness'
import Illustrations from './Illustrations'
import ImportChapter from './ImportChapter'
import StyleReferences from './StyleReferences'
import SourceFindings from './SourceFindings'
import { colorLabels, presetLabels } from './visualLabels'

import { Field, panelClass } from './fields'

const analysisLabels: Record<NovelChapter['analysis_status'], string> = {
    pending: '待理解',
    running: '理解中',
    completed: '已理解',
    failed: '理解失败',
    not_applicable: '插图集',
}

function UploadVolume({ projectId, visible, onClose }: { projectId: string; visible: boolean; onClose: () => void }) {
    const queryClient = useQueryClient()
    const [title, setTitle] = useState('')
    const [number, setNumber] = useState<number>()
    const [text, setText] = useState('')
    const [file, setFile] = useState<File>()
    const [fileInputVersion, setFileInputVersion] = useState(0)
    const reset = () => {
        setTitle('')
        setNumber(undefined)
        setText('')
        setFile(undefined)
        setFileInputVersion((version) => version + 1)
    }
    const upload = useMutation({
        mutationFn: () => {
            const body = new FormData()
            if (title.trim()) body.set('title', title.trim())
            if (number !== undefined) body.set('number', String(number))
            if (file) body.set('file', file)
            else body.set('text', text)
            return novelService.upload(projectId, body)
        },
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
            queryClient.invalidateQueries({ queryKey: ['projects'] })
            queryClient.invalidateQueries({ queryKey: ['projects-nav'] })
            Toast.success('已导入小说卷')
            reset()
            onClose()
        },
    })

    return (
        <Modal
            title="导入小说卷"
            visible={visible}
            onCancel={() => {
                if (!upload.isPending) onClose()
            }}
            onOk={() => upload.mutate()}
            confirmLoading={upload.isPending}
            okButtonProps={{ disabled: !file && !text.trim(), 'aria-label': '导入并识别章节' }}
            cancelText="取消"
            okText="导入并识别章节"
            width={620}
        >
            <div className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                    <Field label="卷名（可选）"><Input value={title} maxLength={255} onChange={setTitle} /></Field>
                    <Field label="卷号（可选）">
                        <InputNumber min={1} precision={0} value={number ?? ''} onChange={(value) => setNumber(value ? Number(value) : undefined)} style={{ width: '100%' }} />
                    </Field>
                </div>
                <Field label="上传 TXT、Markdown 或 EPUB">
                    <input
                        key={fileInputVersion}
                        type="file"
                        accept=".txt,.md,.epub,text/plain,text/markdown,application/epub+zip"
                        className="block w-full text-sm"
                        onChange={(event) => setFile(event.target.files?.[0])}
                    />
                </Field>
                <Field label="或粘贴小说原文">
                    <TextArea
                        value={text}
                        onChange={setText}
                        disabled={Boolean(file)}
                        rows={9}
                        placeholder={'第一章 雨夜\n\n把每个章节标题放在单独一行。'}
                    />
                </Field>
            </div>
        </Modal>
    )
}

function isBulkActive(status?: NovelBulkRun['status']) {
    return status === 'queued' || status === 'running' || status === 'retrying'
}

function UnderstandSource({ projectId, series, bulkRun }: { projectId: string; series: NovelSeries; bulkRun?: NovelBulkRun }) {
    const [params, setParams] = useSearchParams()
    const [scope, setScope] = useState(() => params.get('source-volume') || 'all')
    const queryClient = useQueryClient()
    const activeScope = params.get('source-volume')
    const activeVolumes = activeScope ? series.volumes.filter((volume) => volume.id === activeScope) : series.volumes
    const activeVolume = activeVolumes.find((volume) => volume.id === bulkRun?.volume_id)
        || activeVolumes.find((volume) => volume.chapters.some((chapter) => chapter.analysis_status === 'running'))
    const activeChapter = activeVolume?.chapters.find((chapter) => chapter.id === bulkRun?.chapter_id)
        || activeVolume?.chapters.find((chapter) => chapter.analysis_status === 'running')
    const incompleteVolumes = series.volumes.filter((volume) => volume.chapters.some(
        (chapter) => chapter.analysis_status !== 'completed' && chapter.analysis_status !== 'not_applicable',
    ))
    const bulkActive = isBulkActive(bulkRun?.status)
    const scopeValue = incompleteVolumes.some((volume) => volume.id === scope) ? scope : 'all'
    const bulk = useMutation({
        mutationFn: () => novelService.understandSeries(projectId, scopeValue === 'all' ? undefined : scopeValue),
        onSuccess: ({ task_id, chapter_count }) => {
            if (!task_id || !chapter_count) {
                Toast.info('所选范围的章节均已理解')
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
    const progress = `${bulkRun?.completed_count ?? 0} / ${total} 章`

    return (
        <div className="mb-4 space-y-2">
            {incompleteVolumes.length > 0 && (
                <>
                    <Field label="批量理解范围" labelId="novel-understand-scope">
                        <Select
                            aria-labelledby="novel-understand-scope"
                            value={scopeValue}
                            disabled={bulkActive || bulk.isPending}
                            style={{ width: '100%' }}
                            onChange={(value) => setScope(String(value))}
                            optionList={[
                                { value: 'all', label: '所有待处理章节' },
                                ...incompleteVolumes.map((volume) => ({ value: volume.id, label: `卷 ${volume.number} · ${volume.title}` })),
                            ]}
                        />
                    </Field>
                    <Button size="small" loading={bulk.isPending} disabled={bulkActive} onClick={() => bulk.mutate()}>
                        {scopeValue === 'all' ? '理解全部待处理章节' : '理解本卷'}
                    </Button>
                </>
            )}
            {bulkRun && (
                <div role="status" className="rounded border border-[var(--border)] px-2.5 py-2 space-y-1 text-xs">
                    <div className="font-medium">
                        {bulkRun.status === 'completed' && `理解完成 · ${progress}`}
                        {bulkRun.status === 'failed' && `理解任务结束 · 已完成 ${progress}`}
                        {bulkRun.status === 'queued' && `已排队 · ${progress}`}
                        {bulkRun.status === 'retrying' && `重试中 · ${progress}`}
                        {bulkRun.status === 'running' && `理解中 · ${progress}`}
                    </div>
                    {bulkActive && activeChapter && (
                        <div className="text-[var(--text-secondary)]">卷 {activeVolume?.number} · {activeChapter.title}</div>
                    )}
                    {bulkRun.error && <div className="text-[var(--text-secondary)]">{bulkRun.error}</div>}
                </div>
            )}
        </div>
    )
}

function SourceView({ projectId, series, bulkRun }: { projectId: string; series: NovelSeries; bulkRun?: NovelBulkRun }) {
    const [params, setParams] = useSearchParams()
    const [showUpload, setShowUpload] = useState(false)
    const queryClient = useQueryClient()
    const chapters = series.volumes.flatMap((volume) => volume.chapters)
    const requestedChapter = params.get('chapter')
    const chapterId = chapters.find((item) => item.id === requestedChapter)?.id || chapters[0]?.id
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
        onSuccess: () => Toast.success('章节理解完成'),
        onSettled: (_, __, id) => {
            queryClient.invalidateQueries({ queryKey: ['novel-chapter', id] })
            queryClient.invalidateQueries({ queryKey: ['novel-asset-readiness', projectId, id] })
            queryClient.invalidateQueries({ queryKey: ['novel-character-assets', projectId] })
            queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
        },
    })
    const jump = (id: string, paragraph?: number) => {
        const next = new URLSearchParams(params)
        next.set('chapter', id)
        next.delete('end')
        if (paragraph) next.set('paragraph', String(paragraph))
        else next.delete('paragraph')
        setParams(next, { replace: true })
    }

    useEffect(() => {
        if (chapter.data?.id === chapterId && selectedParagraph) {
            document.getElementById(`novel-paragraph-${selectedParagraph}`)?.scrollIntoView({ block: 'nearest' })
        }
    }, [chapter.data?.id, chapterId, selectedParagraph])

    return (
        <div className="space-y-4">
            <div className="grid gap-4 xl:grid-cols-[minmax(220px,1fr)_minmax(0,3fr)]">
                <section className={panelClass}>
                    <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                        <h2 className="m-0 text-base">原文目录</h2>
                        <div className="flex flex-wrap gap-2">
                            <Button size="small" onClick={() => setShowUpload(true)}>整卷导入</Button>
                            <ImportChapter projectId={projectId} volumes={series.volumes}
                                initialVolume={series.volumes.find((v) => v.chapters.some((c) => c.id === chapterId)) ?? series.volumes.at(-1)}
                                onSaved={async (id) => {
                                    await queryClient.invalidateQueries({ queryKey: ['novel', projectId] })
                                    queryClient.invalidateQueries({ queryKey: ['project', projectId] })
                                    queryClient.invalidateQueries({ queryKey: ['projects'] })
                                    queryClient.invalidateQueries({ queryKey: ['projects-nav'] })
                                    jump(id)
                                }} />
                        </div>
                    </div>
                    {series.volumes.length === 0 ? (
                        <Empty description="可从第一话开始逐章录入，也可一次导入整卷。" />
                    ) : (
                        <UnderstandSource projectId={projectId} series={series} bulkRun={bulkRun} />
                    )}
                    <div className="space-y-4 max-h-[60vh] overflow-auto">
                        {series.volumes.map((volume) => (
                            <div key={volume.id} className="space-y-1">
                                <h3 className="m-0 mb-2 text-sm">卷 {volume.number} · {volume.title}</h3>
                                {volume.chapters.map((item) => (
                                    <button
                                        key={item.id}
                                        type="button"
                                        aria-pressed={item.id === chapterId}
                                        className={`w-full text-left flex items-center justify-between gap-2 rounded px-2 py-1.5 text-xs cursor-pointer ${item.id === chapterId ? 'bg-[var(--bg-elevated)]' : 'hover:bg-[var(--bg-hover)]'}`}
                                        onClick={() => jump(item.id)}
                                    >
                                        <span>{item.title}</span>
                                        <Tag size="small" color={item.analysis_status === 'completed' ? 'green' : 'grey'}>{analysisLabels[item.analysis_status]}</Tag>
                                    </button>
                                ))}
                            </div>
                        ))}
                    </div>
                </section>
                <section className={panelClass}>
                    {!chapterId && <Empty description="导入后可在此查看原文并理解章节。" />}
                    {chapter.isLoading && <Spin />}
                    {chapter.isError && <Banner type="danger" description="无法加载章节原文。" closeIcon={null} />}
                    {chapter.data && (
                        <div className="space-y-4">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="m-0 text-base">{chapter.data.title}</h2>
                                {chapter.data.analysis_status !== 'completed' && chapter.data.analysis_status !== 'not_applicable' && (
                                    <Button
                                        theme="solid"
                                        loading={understand.isPending || chapter.data.analysis_status === 'running'}
                                        disabled={isBulkActive(bulkRun?.status)}
                                        onClick={() => understand.mutate(chapter.data.id)}
                                    >
                                        {chapter.data.analysis_status === 'failed' ? '重试理解' : '理解本章'}
                                    </Button>
                                )}
                            </div>
                            {chapter.data.analysis_error && <Banner type="danger" description={chapter.data.analysis_error} closeIcon={null} />}
                            {chapter.data.analysis && (
                                <div className="space-y-2 text-sm">
                                    <p className="m-0">{chapter.data.analysis.summary}</p>
                                    {chapter.data.analysis.scenes?.map((scene, index) => (
                                        <details key={index} className="rounded border border-[var(--border)] px-3 py-2">
                                            <summary className="cursor-pointer">{scene.title}</summary>
                                            <p className="my-2">{scene.summary}</p>
                                            {scene.paragraph_numbers?.map((number) => (
                                                <Button key={number} theme="borderless" size="small" onClick={() => jump(chapter.data.id, number)}>
                                                    第 {number} 段
                                                </Button>
                                            ))}
                                        </details>
                                    ))}
                                </div>
                            )}
                            {chapter.data.analysis_status === 'completed' && <AssetReadiness key={chapter.data.id} projectId={projectId}
                                scope={{ chapterId: chapter.data.id, title: chapter.data.title }} />}
                            <div className="max-h-[55vh] overflow-auto space-y-2 pr-2" aria-label="章节原文">
                                {chapter.data.paragraphs.map((paragraph) => (
                                    <div
                                        key={paragraph.id}
                                        id={`novel-paragraph-${paragraph.number}`}
                                        className={`grid grid-cols-[3rem_1fr] gap-2 px-2 py-1.5 rounded text-sm leading-relaxed ${paragraph.number >= selectedParagraph && paragraph.number <= endParagraph ? 'bg-[var(--bg-elevated)] ring-1 ring-inset ring-[var(--accent)]' : ''}`}
                                    >
                                        <span className="text-xs text-[var(--text-muted)]">第 {paragraph.number} 段</span>
                                        <p className="m-0 whitespace-pre-wrap">{paragraph.text}</p>
                                    </div>
                                ))}
                            </div>
                            <Illustrations
                                key={chapter.data.id}
                                projectId={projectId}
                                chapterId={chapter.data.id}
                                count={chapter.data.paragraphs.length}
                                items={chapter.data.illustrations || []}
                                onJump={(paragraph) => jump(chapter.data.id, paragraph)}
                            />
                        </div>
                    )}
                </section>
            </div>
            {chapterId && (
                <section className={`${panelClass} space-y-3`}>
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="m-0 text-base">本章原著证据</h2>
                        <div className="flex flex-wrap gap-3 text-sm text-[var(--accent)]">
                            <Link to={`/projects/${projectId}?view=pits&mode=source`} className="hover:underline">全书伏笔</Link>
                            <Link to={`/projects/${projectId}?view=story&mode=source`} className="hover:underline">全书事实与设定</Link>
                        </div>
                    </div>
                    {chapterFindings.length > 0 ? (
                        <details key={chapterId}>
                            <summary className="cursor-pointer text-sm text-[var(--text-secondary)]">查看本章 {chapterFindings.length} 条证据</summary>
                            <div className="mt-3"><SourceFindings projectId={projectId} series={series} findings={chapterFindings} onJump={jump} /></div>
                        </details>
                    ) : (
                        <p className="m-0 text-sm text-[var(--text-muted)]">本章暂无证据条目。</p>
                    )}
                </section>
            )}
            <UploadVolume projectId={projectId} visible={showUpload || params.get('import') === 'volume'} onClose={() => {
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

function VisualForm({ projectId, profile }: { projectId: string; profile: NovelVisualProfile }) {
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
            Toast.success('视觉设定已保存')
        },
    })

    return (
        <section className={`${panelClass} space-y-4 max-w-4xl`}>
            <h2 className="m-0 text-base">项目视觉设定</h2>
            <p className="m-0 text-sm text-[var(--text-secondary)]">创建分话方案时确定成稿语言。每话首次生成分镜时采用当时的作品画风，续跑时沿用。</p>
            <div className="grid gap-4 md:grid-cols-2">
                <Field label="世界观"><Input maxLength={500} value={draft.world} onChange={(world) => setDraft({ ...draft, world })} /></Field>
                <Field label="年代"><Input maxLength={500} value={draft.era} onChange={(era) => setDraft({ ...draft, era })} /></Field>
                <Field label="地域"><Input maxLength={500} value={draft.region} onChange={(region) => setDraft({ ...draft, region })} /></Field>
                <Field label="色彩方案" labelId="novel-color-mode">
                    <Select
                        aria-labelledby="novel-color-mode"
                        value={draft.color_mode}
                        style={{ width: '100%' }}
                        onChange={(color) => setDraft((current) => ({ ...current, color_mode: color as NovelVisualProfile['color_mode'] }))}
                        optionList={Object.entries(colorLabels).map(([value, label]) => ({ value, label }))}
                    />
                </Field>
                <NovelOutputLanguage value={draft.output_language} onChange={(output_language) => setDraft((current) => ({ ...current, output_language }))} />
                <Field label="项目生图后端" labelId="novel-image-backend">
                    <Select
                        aria-labelledby="novel-image-backend"
                        value={draft.image_backend || 'default'}
                        style={{ width: '100%' }}
                        onChange={(backend) => setDraft({ ...draft, image_backend: backend === 'codex_imagegen' || backend === 'antigravity' ? backend : '' })}
                        optionList={[
                            { value: 'default', label: '沿用模型中心的生图绑定' },
                            { value: 'codex_imagegen', label: '当前项目使用本地 Codex 生图' },
                            { value: 'antigravity', label: '当前项目使用 Agy 生图' },
                        ]}
                    />
                </Field>
            </div>
            <Field label="画风预设" labelId="novel-style-preset">
                <Select
                    aria-labelledby="novel-style-preset"
                    value={draft.style_preset}
                    style={{ width: '100%' }}
                    onChange={(preset) => setDraft((current) => ({ ...current, style_preset: preset as NovelVisualProfile['style_preset'] }))}
                    optionList={Object.entries(presetLabels).map(([value, label]) => ({ value, label }))}
                />
            </Field>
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
            <Field label="画风描述"><TextArea maxCount={2000} value={draft.style} rows={3} onChange={(style) => setDraft({ ...draft, style })} /></Field>
            <Field label="角色造型约束"><TextArea maxCount={2000} value={draft.cast_notes} rows={3} onChange={(cast_notes) => setDraft({ ...draft, cast_notes })} /></Field>
            <Field label="风格标签（以逗号分隔）"><Input value={tags} onChange={setTags} /></Field>
            <Button theme="solid" loading={save.isPending} disabled={!outputLanguage} onClick={() => save.mutate({
                ...draft,
                output_language: outputLanguage,
                tags: tags.split(/[,，\n]/).map((tag) => tag.trim()).filter(Boolean),
            })}>保存视觉设定</Button>
        </section>
    )
}

function VisualView({ projectId }: { projectId: string }) {
    const visual = useQuery({
        queryKey: ['novel-visual', projectId],
        queryFn: () => novelService.visual(projectId),
    })
    if (visual.isLoading) return <Spin />
    if (!visual.data) return <Banner type="danger" description="无法加载视觉设定。" closeIcon={null} />
    return <VisualForm projectId={projectId} profile={visual.data} />
}

function Workspace({ projectId }: { projectId: string }) {
    const [params, setParams] = useSearchParams()
    const client = useQueryClient()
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
    const tab = requestedTab === 'visual' || requestedTab === 'plan' ? requestedTab : 'source'

    return (
        <div className="space-y-5">
            <header className="flex flex-wrap gap-3 items-end justify-between border-b border-[var(--border)] pb-4">
                <div>
                    <h1 className="m-0 font-editorial text-2xl font-bold">小说改编</h1>
                    {project.data && <p className="m-0 mt-1 text-sm text-[var(--text-secondary)]">{project.data.title}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-3">
                    <Link to={`/projects/${projectId}?view=episodes&source=novel`} className="text-sm text-[var(--accent)]">查看改编漫画目录</Link>
                    {project.data && <DeleteProjectButton project={project.data} onDeleted={() => navigate('/projects', { replace: true })} />}
                </div>
            </header>
            {(project.isLoading || series.isLoading) && <Spin />}
            {(project.isError || series.isError) && <Banner type="danger" description="无法加载小说资料库。" closeIcon={null} />}
            {project.isSuccess && !exists && (
                <div className={panelClass}>
                    <Empty title="建立小说资料库" description="导入小说原文后，即可逐章理解并规划漫画分话。" />
                    <div className="mt-3 flex justify-center">
                        <Button theme="solid" loading={create.isPending} onClick={() => create.mutate()}>建立小说资料库</Button>
                    </div>
                </div>
            )}
            {series.data && (
                <Tabs
                    activeKey={tab}
                    onChange={(key) => {
                        const next = new URLSearchParams(params)
                        next.set('tab', key)
                        next.delete('import')
                        setParams(next, { replace: true })
                    }}
                    keepDOM={false}
                >
                    <TabPane tab="原著与证据" itemKey="source"><SourceView projectId={projectId} series={series.data} bulkRun={bulk.data} /></TabPane>
                    <TabPane tab="视觉设定" itemKey="visual"><VisualView projectId={projectId} /></TabPane>
                    <TabPane tab="分话与资产预设计" itemKey="plan">
                        <NovelPlanning projectId={projectId} series={series.data} openEditor={(episodeId) => navigate(`/projects/${projectId}/episodes/${episodeId}/generate`)} />
                    </TabPane>
                </Tabs>
            )}
        </div>
    )
}

export default function NovelStudio() {
    const { projectId } = useParams<{ projectId: string }>()
    return projectId ? <Workspace key={projectId} projectId={projectId} /> : null
}
