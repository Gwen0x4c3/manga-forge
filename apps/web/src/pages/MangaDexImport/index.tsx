import { useMemo, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
    Button,
    Checkbox,
    Input,
    Spin,
    Table,
    TextArea,
    Tag,
    Toast,
} from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { useTranslation } from 'react-i18next'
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
    const { t } = useTranslation('mangadex')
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
            Toast.success(t('toast.discovered'))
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
            Toast.success(t('toast.started'))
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
            Toast.success(t('toast.resumed'))
        },
    })

    const pauseMutation = useMutation({
        mutationFn: () => importService.pauseJob(projectId!, activeJob!.id),
        onSuccess: (job) => {
            setActiveJob(job)
            queryClient.invalidateQueries({ queryKey: ['import-jobs', projectId] })
            Toast.success(t('toast.paused'))
        },
    })

    const rows = itemsData || []

    const progress = (activeJob?.progress || {}) as Record<string, number | undefined>
    const progressTotal = Number(progress.total || 0)
    const progressDone = Number(progress.imported || 0)
    const progressPct = progressTotal > 0 ? Math.min(100, Math.round((progressDone / progressTotal) * 100)) : 0

    return (
        <div className="mf-import-page space-y-8">
            <header className="mf-page-heading flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
                <div className="space-y-1">
                    <Button icon={<IconArrowLeft size={14} />} theme="borderless" onClick={() => navigate(`/projects/${projectId}`)}>
                        {t('backToProject')}
                    </Button>
                    <h1 className="mf-title text-[24px] m-0">{t('title')}</h1>
                    <p className="text-[14px] leading-relaxed m-0 max-w-[60ch] text-[var(--text-secondary)]">
                        {t('description')}
                    </p>
                </div>
                <Button theme="light" icon={<IconLink size={14} />} onClick={() => navigate('/projects')}>
                    {t('projectList')}
                </Button>
            </header>

            <div className="mf-import-entry">
            <aside className="mf-import-notes">
                <div>{t('notice.language')}</div>
                <div>{t('notice.auth')}</div>
            </aside>

            <section className="max-w-[640px] space-y-4">
                <div className="space-y-1.5">
                    <label className="mf-label block" htmlFor="mdx-source-url">{t('form.sourceUrlLabel')}</label>
                    <Input
                        id="mdx-source-url"
                        value={sourceUrl}
                        onChange={setSourceUrl}
                        placeholder={t('form.sourceUrlPlaceholder')}
                        prefix="URL"
                    />
                </div>
                <div className="space-y-1.5">
                    <label className="mf-label block" htmlFor="mdx-curl">{t('form.curlLabel')}</label>
                    <TextArea
                        id="mdx-curl"
                        value={requestCurl}
                        onChange={setRequestCurl}
                        rows={6}
                        placeholder={t('form.curlPlaceholder')}
                    />
                </div>
                <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                    <div className="space-y-1.5">
                        <label className="mf-label block">{t('form.branchLabel')}</label>
                        <Select
                            value={branchId || defaultBranch?.id}
                            onChange={(value) => setBranchId(String(value || ''))}
                            placeholder={t('form.branchPlaceholder')}
                        >
                            {branches?.map((branch: Branch) => (
                                <Select.Option key={branch.id} value={branch.id}>
                                    {branch.name}
                                </Select.Option>
                            ))}
                        </Select>
                    </div>
                    <div className="space-y-1.5">
                        <label className="mf-label block">{t('form.languageLabel')}</label>
                        <Select
                            multiple
                            value={languages}
                            onChange={(value) => setLanguages((value as string[]) || [])}
                            placeholder={t('form.languagePlaceholder')}
                        >
                            <Select.Option value="zh">{t('form.langZh')}</Select.Option>
                            <Select.Option value="en">{t('form.langEn')}</Select.Option>
                            <Select.Option value="ja">{t('form.langJa')}</Select.Option>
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
                            {t('form.discover')}
                        </Button>
                    </div>
                </div>
            </section>
            </div>

            <section className="space-y-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">{t('jobs.title')}</h2>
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
                        <div className="mf-empty-title">{t('jobs.emptyTitle')}</div>
                        <div>{t('jobs.emptyDescription')}</div>
                    </div>
                )}

                {!jobsLoading && jobsData?.items && jobsData.items.length > 0 && (
                    <div role="tablist" aria-label={t('jobs.title')} className="flex flex-wrap gap-1">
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
                                    {t('progress.imported')} <span className="mf-num">{progressDone}</span> / <span className="mf-num">{progressTotal}</span>
                                </span>
                                <span className="mf-num">{progressPct}%</span>
                            </div>
                            <div className="h-1 w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
                                <div className="h-full" style={{ width: `${progressPct}%`, backgroundColor: 'var(--accent)' }} />
                            </div>
                        </div>

                        <div className="flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-[var(--text-secondary)]">
                            <span>{t('progress.total')} <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.total || 0)}</span></span>
                            <span>{t('progress.selected')} <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.selected || 0)}</span></span>
                            <span>{t('progress.imported')} <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.imported || 0)}</span></span>
                            <span>{t('progress.missing')} <span className="mf-num text-[var(--text-primary)]">{Number(activeJob.progress?.missing || 0)}</span></span>
                            <span className="text-[var(--status-danger)]">{t('progress.failed')} <span className="mf-num">{Number(activeJob.progress?.failed || 0)}</span></span>
                        </div>

                        <div className="flex flex-wrap gap-4">
                            <Checkbox checked={autoUnderstand} onChange={(e) => setAutoUnderstand(Boolean(e.target.checked))}>
                                {t('options.autoUnderstand')}
                            </Checkbox>
                            <Checkbox checked={onlyMissing} onChange={(e) => setOnlyMissing(Boolean(e.target.checked))}>
                                {t('options.onlyMissing')}
                            </Checkbox>
                            <Checkbox checked={useDataSaver} onChange={(e) => setUseDataSaver(Boolean(e.target.checked))}>
                                {t('options.dataSaver')}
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
                                {t('action.start')}
                            </Button>
                            <Button
                                theme="light"
                                loading={resumeMutation.isPending}
                                disabled={!['paused', 'failed', 'partial_succeeded'].includes(activeJob.status)}
                                onClick={() => resumeMutation.mutate()}
                            >
                                {t('action.resume')}
                            </Button>
                            <Button
                                theme="light"
                                disabled={activeJob.status !== 'running'}
                                loading={pauseMutation.isPending}
                                onClick={() => pauseMutation.mutate()}
                            >
                                {t('action.pause')}
                            </Button>
                            <Button
                                theme="light"
                                disabled={selectedIds.length === 0 || updateSelectionMutation.isPending}
                                onClick={() => updateSelectionMutation.mutate({ item_ids: selectedIds, action: 'unselect' })}
                            >
                                {t('action.unselect')}
                            </Button>
                            <Button
                                theme="light"
                                disabled={selectedIds.length === 0 || updateSelectionMutation.isPending}
                                onClick={() => updateSelectionMutation.mutate({ item_ids: selectedIds, action: 'select' })}
                            >
                                {t('action.select')}
                            </Button>
                        </div>
                    </div>
                )}
            </section>

            <section className="space-y-4">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">{t('chapters.title')}</h2>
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
                        <div className="mf-empty-title">{t('chapters.emptyTitle')}</div>
                        <div>{t('chapters.emptyDescription')}</div>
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
                                        aria-label={t('chapters.selectAria', { number: record.chapter_number })}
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
                            { title: t('columns.chapter'), dataIndex: 'chapter_number', key: 'chapter_number', width: 100, render: (text: string) => <span className="mf-num">{text}</span> },
                            { title: t('columns.title'), dataIndex: 'title', key: 'title', render: (text: string) => text || '-' },
                            { title: t('columns.volume'), dataIndex: 'volume', key: 'volume', width: 80, render: (text: string) => <span className="mf-num">{text || '-'}</span> },
                            { title: t('columns.language'), dataIndex: 'translated_language', key: 'translated_language', width: 90 },
                            {
                                title: t('columns.group'),
                                dataIndex: 'group_names',
                                key: 'group_names',
                                render: (names: string[] | null) => names?.join(t('chapters.groupSeparator')) || '-',
                            },
                            { title: t('columns.pages'), dataIndex: 'page_count', key: 'page_count', width: 80, render: (value: number | null) => <span className="mf-num">{value ?? '-'}</span> },
                            {
                                title: t('columns.selection'),
                                dataIndex: 'selection_status',
                                key: 'selection_status',
                                width: 100,
                                render: (text: string) => <Tag color={text === 'selected' ? 'blue' : 'grey'}>{text}</Tag>,
                            },
                            {
                                title: t('columns.status'),
                                dataIndex: 'import_status',
                                key: 'import_status',
                                width: 110,
                                render: (text: string) => <Tag color={IMPORT_STATUS_COLOR[text] || 'grey'}>{text}</Tag>,
                            },
                            {
                                title: t('columns.actions'),
                                key: 'actions',
                                width: 140,
                                render: (_: unknown, record: ImportJobItem) => (
                                    <div className="flex gap-2">
                                        {record.episode_id ? (
                                            <Button size="small" theme="light" onClick={() => navigate(`/projects/${projectId}/episodes/${record.episode_id}`)}>
                                                {t('chapters.actionView')}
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
                                                {t(record.selection_status === 'selected' ? 'chapters.actionSkip' : 'chapters.actionSelect')}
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
