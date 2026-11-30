import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
    Button,
    Checkbox,
    Input,
    Select,
    Spin,
    Table,
    TextArea,
    Tag,
    Toast,
} from '@douyinfe/semi-ui'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { branchService, importService } from '@/services/project'
import type { Branch, ImportJob, ImportJobItem } from '@/services/project'
import { IconArrowLeft, IconImport, IconLink } from "@/components/StudioIcons"

const IMPORT_STATUS_COLOR: Record<string, 'blue' | 'green' | 'red' | 'orange' | 'grey'> = {
    pending: 'grey',
    running: 'blue',
    imported: 'green',
    failed: 'red',
    selected: 'blue',
}

export default function MangaDexImportPage() {
    const navigate = useNavigate()
    const queryClient = useQueryClient()
    const { projectId } = useParams<{ projectId: string }>()
    const [sourceUrl, setSourceUrl] = useState('')
    const [requestCurl, setRequestCurl] = useState('')
    const [branchId, setBranchId] = useState('')
    const [languages, setLanguages] = useState<string[]>(['zh', 'en', 'ja'])
    const [autoUnderstand, setAutoUnderstand] = useState(false)
    const [onlyMissing, setOnlyMissing] = useState(true)
    const [useDataSaver, setUseDataSaver] = useState(true)
    const [selectedJobId, setSelectedJobId] = useState<string | null>(null)
    const [selectedIdsOverride, setSelectedIdsOverride] = useState<string[] | null>(null)

    const { data: branches } = useQuery({
        queryKey: ['branches', projectId],
        queryFn: () => branchService.list(projectId!),
        enabled: !!projectId,
    })

    const { data: jobsData, isLoading: jobsLoading } = useQuery({
        queryKey: ['import-jobs', projectId],
        queryFn: () => importService.listJobs(projectId!),
        enabled: !!projectId,
        refetchInterval: (query) => {
            const list = query.state.data?.items || []
            return list.some((j) => j.status === 'running' || j.status === 'queued') ? 3000 : false
        },
    })

    const activeJob: ImportJob | null = useMemo(() => {
        const list = jobsData?.items || []
        if (list.length === 0) return null
        if (selectedJobId) {
            return list.find((j) => j.id === selectedJobId) || list[0]
        }
        return list[0]
    }, [jobsData, selectedJobId])
    const setActiveJob = (job: ImportJob | null) => {
        setSelectedJobId(job?.id || null)
        setSelectedIdsOverride(null)
    }

    const { data: itemsData, isLoading: itemsLoading } = useQuery({
        queryKey: ['import-items', projectId, activeJob?.id],
        queryFn: () => importService.listItems(projectId!, activeJob!.id),
        enabled: !!projectId && !!activeJob?.id,
        refetchInterval: activeJob?.status === 'running' || activeJob?.status === 'queued' ? 3000 : false,
    })

    const defaultSelectedIds = useMemo(
        () => (itemsData || []).filter((item) => item.selection_status === 'selected').map((item) => item.id),
        [itemsData],
    )
    const selectedIds = selectedIdsOverride ?? defaultSelectedIds
    const setSelectedIds = (updater: string[] | ((prev: string[]) => string[])) => {
        if (typeof updater === 'function') {
            setSelectedIdsOverride(updater(selectedIds))
        } else {
            setSelectedIdsOverride(updater)
        }
    }

    const defaultBranch = useMemo(
        () => branches?.find((branch: Branch) => branch.is_default) || branches?.[0],
        [branches],
    )

    const discoverMutation = useMutation({
        mutationFn: () =>
            importService.discoverForProject(projectId!, {
                source_url: sourceUrl,
                branch_id: branchId || defaultBranch?.id || '',
                request_curl: requestCurl.trim() || undefined,
                languages,
                fill_project_metadata: true,
                overwrite_project_metadata: false,
            }),
        onSuccess: (result) => {
            queryClient.invalidateQueries({ queryKey: ['project', projectId] })
            queryClient.invalidateQueries({ queryKey: ['episodes', projectId] })
            queryClient.invalidateQueries({ queryKey: ['import-jobs', projectId] })
            setActiveJob(result.job)
            setSelectedIds(result.items.filter((item) => item.selection_status === 'selected').map((item) => item.id))
            Toast.success('章节发现完成')
        },
    })

    const updateSelectionMutation = useMutation({
        mutationFn: (data: { item_ids: string[]; action: 'select' | 'unselect' }) =>
            importService.updateSelection(projectId!, activeJob!.id, data),
        onSuccess: (result) => {
            setActiveJob(result.job)
            setSelectedIds(result.items.filter((item) => item.selection_status === 'selected').map((item) => item.id))
            queryClient.invalidateQueries({ queryKey: ['import-items', projectId, activeJob?.id] })
        },
    })

    const startMutation = useMutation({
        mutationFn: () =>
            importService.startJob(projectId!, activeJob!.id, {
                auto_understand: autoUnderstand,
                only_missing: onlyMissing,
                use_data_saver: useDataSaver,
                request_curl: requestCurl.trim() || undefined,
            }),
        onSuccess: (result) => {
            setActiveJob(result.job)
            queryClient.invalidateQueries({ queryKey: ['import-jobs', projectId] })
            Toast.success('导入任务已启动')
        },
    })

    const resumeMutation = useMutation({
        mutationFn: () =>
            importService.resumeJob(projectId!, activeJob!.id, {
                request_curl: requestCurl.trim() || undefined,
            }),
        onSuccess: (result) => {
            setActiveJob(result.job)
            queryClient.invalidateQueries({ queryKey: ['import-jobs', projectId] })
            Toast.success('已继续导入任务')
        },
    })

    const pauseMutation = useMutation({
        mutationFn: () => importService.pauseJob(projectId!, activeJob!.id),
        onSuccess: (job) => {
            setActiveJob(job)
            queryClient.invalidateQueries({ queryKey: ['import-jobs', projectId] })
            Toast.success('已暂停导入任务')
        },
    })

    const rows = itemsData || []

    const progress = (activeJob?.progress || {}) as Record<string, number | undefined>
    const progressTotal = Number(progress.total || 0)
    const progressDone = Number(progress.imported || 0)
    const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0

    return (
        <div className="space-y-8">
            <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                    <Button icon={<IconArrowLeft size={14} />} theme="borderless" onClick={() => navigate(`/projects/${projectId}`)}>
                        返回项目
                    </Button>
                    <h1 className="mf-title text-[24px] m-0">MangaDex 导入</h1>
                    <p className="text-[14px] leading-relaxed m-0 max-w-[60ch] text-[var(--text-secondary)]">
                        支持整部导入、缺失检测、单话勾选导入，以及任务暂停后继续。
                    </p>
                </div>
                <Button theme="light" icon={<IconLink size={14} />} onClick={() => navigate('/projects')}>
                    项目列表
                </Button>
            </header>

            <div className="space-y-2 rounded-[var(--radius-md)] bg-[var(--bg-elevated)] px-4 py-3 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                <div>语言优先级固定为中文、英文、日文优先，同章节存在多版本时会自动挑选优先语言版本。</div>
                <div>若接口返回 401，请粘贴 MangaDex 网站任意网络请求的 curl，系统会自动提取 Authorization。恢复粒度为章节级。</div>
            </div>

            <section className="max-w-[640px] space-y-4">
                <div className="space-y-1.5">
                    <label className="mf-label block" htmlFor="mdx-source-url">作品首页链接</label>
                    <Input
                        id="mdx-source-url"
                        value={sourceUrl}
                        onChange={setSourceUrl}
                        placeholder="粘贴 MangaDex 作品首页链接"
                        prefix="URL"
                    />
                </div>
                <div className="space-y-1.5">
                    <label className="mf-label block" htmlFor="mdx-curl">请求 cURL（可选，遇到 401 时粘贴）</label>
                    <TextArea
                        id="mdx-curl"
                        value={requestCurl}
                        onChange={setRequestCurl}
                        rows={6}
                        placeholder={`如果 MangaDex 接口 401，请在浏览器开发者工具里复制 MangaDex 任意请求的 curl，粘贴到这里。\n系统会自动解析 Authorization、Referer、User-Agent。`}
                    />
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="space-y-1.5">
                        <label className="mf-label block">导入分支</label>
                        <Select
                            value={branchId || defaultBranch?.id}
                            onChange={(value) => setBranchId(String(value || ''))}
                            placeholder="选择导入分支"
                        >
                            {branches?.map((branch: Branch) => (
                                <Select.Option key={branch.id} value={branch.id}>
                                    {branch.name}
                                </Select.Option>
                            ))}
                        </Select>
                    </div>
                    <div className="space-y-1.5">
                        <label className="mf-label block">语言优先级</label>
                        <Select
                            multiple
                            value={languages}
                            onChange={(value) => setLanguages((value as string[]) || [])}
                            placeholder="语言优先级"
                        >
                            <Select.Option value="zh">中文</Select.Option>
                            <Select.Option value="en">英文</Select.Option>
                            <Select.Option value="ja">日文</Select.Option>
                        </Select>
                    </div>
                    <div className="flex items-end">
                        <Button
                            theme={activeJob ? 'light' : 'solid'}
                            icon={<IconLink size={14} />}
                            loading={discoverMutation.isPending}
                            disabled={!sourceUrl.trim() || !(branchId || defaultBranch?.id)}
                            onClick={() => discoverMutation.mutate()}
                        >
                            发现章节
                        </Button>
                    </div>
                </div>
            </section>

            <section className="space-y-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">导入任务</h2>
                    {jobsLoading && <Spin size="small" />}
                </div>

                {jobsLoading && (
                    <div className="space-y-2">
                        <div className="mf-skeleton h-8 w-48" />
                        <div className="mf-skeleton h-4 w-full" />
                        <div className="mf-skeleton h-4 w-2/3" />
                    </div>
                )}

                {!jobsLoading && (!jobsData?.items || jobsData.items.length === 0) && (
                    <div className="mf-empty">
                        <div className="mf-empty-title">还没有导入任务</div>
                        <div>这里会列出本作品的 MangaDex 导入任务，先输入作品链接并发现章节。</div>
                    </div>
                )}

                {!jobsLoading && jobsData?.items && jobsData.items.length > 0 && (
                    <div role="tablist" aria-label="导入任务" className="flex flex-wrap gap-1">
                        {jobsData.items.map((job) => (
                            <button
                                key={job.id}
                                type="button"
                                role="tab"
                                aria-selected={activeJob?.id === job.id}
                                onClick={() => {
                                    setActiveJob(job)
                                }}
                                className="flex h-8 cursor-pointer items-center gap-2 rounded-[var(--radius-md)] border px-3 text-[12px] transition-colors"
                                style={{
                                    backgroundColor: activeJob?.id === job.id ? 'var(--accent-soft)' : 'transparent',
                                    borderColor: activeJob?.id === job.id ? 'var(--accent)' : 'var(--border)',
                                    color: activeJob?.id === job.id ? 'var(--accent)' : 'var(--text-secondary)',
                                }}
                            >
                                <span>{job.job_type}</span>
                                <span className="mf-num">{job.status}</span>
                            </button>
                        ))}
                    </div>
                )}

                {activeJob && (
                    <div className="space-y-4">
                        <div className="flex flex-wrap items-center gap-2">
                            <Tag color={IMPORT_STATUS_COLOR[activeJob.status] || 'grey'}>{activeJob.status}</Tag>
                            <Tag>{activeJob.provider}</Tag>
                            {activeJob.external_series_id && <Tag className="mf-num">{activeJob.external_series_id}</Tag>}
                            <span className="text-[12px] text-[var(--text-secondary)] break-all">{activeJob.source_url}</span>
                        </div>

                        <div className="space-y-1.5">
                            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
                                <span>
                                    已导入 <span className="mf-num">{progressDone}</span> / <span className="mf-num">{progressTotal}</span>
                                </span>
                                <span className="mf-num">{progressPct}%</span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                                <div className="h-full" style={{ width: `${progressPct}%`, backgroundColor: 'var(--accent)' }} />
                            </div>
                        </div>

                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-[var(--text-secondary)]">
                            <span>总数 <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.total || 0)}</span></span>
                            <span>待选 <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.selected || 0)}</span></span>
                            <span>已导入 <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.imported || 0)}</span></span>
                            <span>缺失 <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.missing || 0)}</span></span>
                            <span className="text-[var(--status-danger)]">失败 <span className="mf-num">{Number(activeJob.progress?.failed || 0)}</span></span>
                        </div>

                        <div className="flex flex-wrap gap-4">
                            <Checkbox checked={autoUnderstand} onChange={(e) => setAutoUnderstand(Boolean(e.target.checked))}>
                                导入后自动理解
                            </Checkbox>
                            <Checkbox checked={onlyMissing} onChange={(e) => setOnlyMissing(Boolean(e.target.checked))}>
                                仅导入缺失章节
                            </Checkbox>
                            <Checkbox checked={useDataSaver} onChange={(e) => setUseDataSaver(Boolean(e.target.checked))}>
                                使用压缩图
                            </Checkbox>
                        </div>

                        <div className="flex flex-wrap items-center gap-2">
                            <Button
                                icon={<IconImport size={14} />}
                                theme="solid"
                                loading={startMutation.isPending}
                                disabled={!activeJob.id || activeJob.status === 'running'}
                                onClick={() => startMutation.mutate()}
                            >
                                开始导入
                            </Button>
                            <Button
                                theme="light"
                                loading={resumeMutation.isPending}
                                disabled={!['paused', 'failed', 'partial_succeeded'].includes(activeJob.status)}
                                onClick={() => resumeMutation.mutate()}
                            >
                                继续导入
                            </Button>
                            <Button
                                theme="light"
                                disabled={activeJob.status !== 'running'}
                                loading={pauseMutation.isPending}
                                onClick={() => pauseMutation.mutate()}
                            >
                                暂停
                            </Button>
                            <Button
                                theme="light"
                                disabled={selectedIds.length === 0 || updateSelectionMutation.isPending}
                                onClick={() => updateSelectionMutation.mutate({ item_ids: selectedIds, action: 'unselect' })}
                            >
                                取消选中
                            </Button>
                            <Button
                                theme="light"
                                disabled={selectedIds.length === 0 || updateSelectionMutation.isPending}
                                onClick={() => updateSelectionMutation.mutate({ item_ids: selectedIds, action: 'select' })}
                            >
                                设为导入
                            </Button>
                        </div>
                    </div>
                )}
            </section>

            <section className="space-y-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">章节列表</h2>
                    {itemsLoading && <Spin size="small" />}
                </div>

                {itemsLoading && (
                    <div className="space-y-2">
                        <div className="mf-skeleton h-6 w-full" />
                        {[0, 1, 2, 3].map((i) => <div key={i} className="mf-skeleton h-8 w-full" />)}
                    </div>
                )}

                {!itemsLoading && rows.length === 0 && (
                    <div className="mf-empty">
                        <div className="mf-empty-title">还没有章节</div>
                        <div>这里会列出发现到的章节并供勾选，先发现章节，或切换到一个已有任务。</div>
                    </div>
                )}

                {!itemsLoading && rows.length > 0 && (
                    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] overflow-hidden">
                    <Table
                        rowKey="id"
                        pagination={{ pageSize: 50, showTotal: true }}
                        dataSource={rows}
                        columns={[
                            {
                                title: '',
                                key: 'select',
                                width: 48,
                                render: (_: unknown, record: ImportJobItem) => (
                                    <Checkbox
                                        aria-label={`选择第 ${record.chapter_number} 章`}
                                        checked={selectedIds.includes(record.id)}
                                        onChange={(e) => {
                                            if (e.target.checked) {
                                                setSelectedIds((prev) => [...prev, record.id])
                                            } else {
                                                setSelectedIds((prev) => prev.filter((itemId) => itemId !== record.id))
                                            }
                                        }}
                                    />
                                ),
                            },
                            { title: '章节', dataIndex: 'chapter_number', key: 'chapter_number', width: 100, render: (t: string) => <span className="mf-num">{t}</span> },
                            { title: '标题', dataIndex: 'title', key: 'title', render: (text: string) => text || '-' },
                            { title: '卷', dataIndex: 'volume', key: 'volume', width: 80, render: (text: string) => <span className="mf-num">{text || '-'}</span> },
                            { title: '语言', dataIndex: 'translated_language', key: 'translated_language', width: 90 },
                            {
                                title: '汉化组',
                                dataIndex: 'group_names',
                                key: 'group_names',
                                render: (names: string[] | null) => names?.join('，') || '-',
                            },
                            { title: '页数', dataIndex: 'page_count', key: 'page_count', width: 80, render: (value: number | null) => <span className="mf-num">{value ?? '-'}</span> },
                            {
                                title: '选择',
                                dataIndex: 'selection_status',
                                key: 'selection_status',
                                width: 100,
                                render: (text: string) => <Tag color={text === 'selected' ? 'blue' : 'grey'}>{text}</Tag>,
                            },
                            {
                                title: '状态',
                                dataIndex: 'import_status',
                                key: 'import_status',
                                width: 110,
                                render: (text: string) => <Tag color={IMPORT_STATUS_COLOR[text] || 'grey'}>{text}</Tag>,
                            },
                            {
                                title: '操作',
                                key: 'actions',
                                width: 140,
                                render: (_: unknown, record: ImportJobItem) => (
                                    <div className="flex gap-2">
                                        {record.episode_id ? (
                                            <Button size="small" theme="light" onClick={() => navigate(`/projects/${projectId}/episodes/${record.episode_id}`)}>
                                                查看
                                            </Button>
                                        ) : (
                                            <Button
                                                size="small"
                                                theme="light"
                                                onClick={() =>
                                                    updateSelectionMutation.mutate({
                                                        item_ids: [record.id],
                                                        action: record.selection_status === 'selected' ? 'unselect' : 'select',
                                                    })
                                                }
                                            >
                                                {record.selection_status === 'selected' ? '跳过' : '选中'}
                                            </Button>
                                        )}
                                    </div>
                                ),
                            },
                        ]}
                    />
                    </div>
                )}
            </section>
        </div>
    )
}
