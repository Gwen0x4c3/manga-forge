import { useState, useEffect } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Button,
    Modal,
    Form,
    Input,
    Select,
    Toast,
    RadioGroup,
    Pagination,
    TextArea,
    Tag,
} from '@douyinfe/semi-ui'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { projectService, importService, storageFileUrl } from '@/services/project'
import DeleteProjectButton from '@/components/DeleteProjectButton'
import { projectTypeLabel, projectWorkspace } from '@/utils/project'
import type { CreateProjectRequest } from '@/services/project'
import { IconPlus, IconLink, IconSearch, IconArrowRight } from "@/components/StudioIcons"
import { useTranslation } from 'react-i18next'

/** Label key per known project language; other codes are shown as is. */
type LangLabelKey = 'language.zh' | 'language.ja' | 'language.en'

const LANG_LABEL_KEYS: Record<string, LangLabelKey> = {
    zh: 'language.zh',
    ja: 'language.ja',
    en: 'language.en',
}

export default function ProjectList() {
    const { t, i18n } = useTranslation(['projects', 'common'])
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const queryClient = useQueryClient()
    const [showCreate, setShowCreate] = useState(() => searchParams.get('create') === '1')
    const [createNovel, setCreateNovel] = useState(false)
    const [showMangaDexCreate, setShowMangaDexCreate] = useState(false)
    const openCreate = (novel: boolean) => {
        setCreateNovel(novel)
        setShowCreate(true)
    }
    const [mdUrl, setMdUrl] = useState('')
    const [mdCurl, setMdCurl] = useState('')
    const [kind, setKind] = useState('all')
    const [keyword, setKeyword] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(18)
    const [brokenCovers, setBrokenCovers] = useState<Record<string, boolean>>({})

    useEffect(() => {
        if (searchParams.get('create') === '1') {
            const next = new URLSearchParams(searchParams)
            next.delete('create')
            setSearchParams(next, { replace: true })
        }
    }, [searchParams, setSearchParams])

    const { data, isLoading } = useQuery({
        queryKey: ['projects', keyword, page, pageSize, kind],
        queryFn: () => projectService.list(keyword || undefined, {
            page, page_size: pageSize, workspace: kind === 'all' ? undefined : kind,
        }),
    })

    const createMutation = useMutation({
        mutationFn: (payload: CreateProjectRequest) => projectService.create(payload),
        onSuccess: (created) => {
            queryClient.invalidateQueries({ queryKey: ['projects'] })
            setShowCreate(false)
            Toast.success(t('toast.created'))
            queryClient.invalidateQueries({ queryKey: ['projects-nav'] })
            navigate(projectWorkspace(created))
        },
        onError: () => {},
    })

    const mdCreateMutation = useMutation({
        mutationFn: () =>
            importService.createProjectFromMangaDex({
                source_url: mdUrl.trim(),
                request_curl: mdCurl.trim() || undefined,
                languages: ['zh', 'en', 'ja'],
                fill_project_metadata: true,
            }),
        onSuccess: (res) => {
            queryClient.invalidateQueries({ queryKey: ['projects'] })
            setShowMangaDexCreate(false)
            setMdUrl('')
            setMdCurl('')
            Toast.success(t('toast.mangadexCreated'))
            navigate(`/projects/${res.project.id}/imports/mangadex`)
        },
        onError: () => {},
    })

    return (
        <div className="space-y-6">
            <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-baseline gap-3">
                    <h1 className="mf-title text-[24px] m-0">{t('title')}</h1>
                    <span className="flex items-baseline gap-1 text-[var(--text-muted)]">
                        <span className="mf-num text-[14px] font-semibold text-[var(--text-primary)]">{data?.total ?? 0}</span>
                        <span className="text-[12px]">{t('countLabel', { count: data?.total ?? 0 })}</span>
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        size="small"
                        prefix={<IconSearch />}
                        placeholder={t('search.placeholder')}
                        value={keyword}
                        onChange={(v: string) => {
                            setKeyword(v)
                            setPage(1)
                        }}
                        style={{ width: 200 }}
                    />
                    <Button size="small" theme="light" icon={<IconLink />} onClick={() => setShowMangaDexCreate(true)}>
                        {t('mangadex.importButton')}
                    </Button>
                    <Button size="small" theme="light" onClick={() => openCreate(true)}>
                        {t('create.novel')}
                    </Button>
                    <Button size="small" icon={<IconPlus />} theme="solid" onClick={() => openCreate(false)}>
                        {t('create.manga')}
                    </Button>
                </div>
            </header>

            <RadioGroup
                aria-label={t('filter.ariaLabel')}
                type="button"
                value={kind}
                onChange={(e) => { setKind(e.target.value); setPage(1) }}
                options={[
                    { label: t('filter.all'), value: 'all' },
                    { label: t('common:project.type.manga'), value: 'manga' },
                    { label: t('common:project.type.novel'), value: 'novel' },
                ]}
            />

            {isLoading && (
                <div className="divide-y divide-[var(--border)]">
                    {[0, 1, 2, 3, 4].map((i) => (
                        <div key={i} className="flex items-center gap-4 py-3">
                            <div className="mf-skeleton h-[76px] w-14 shrink-0" />
                            <div className="flex-1 space-y-2">
                                <div className="mf-skeleton h-4 w-1/3" />
                                <div className="mf-skeleton h-3 w-1/2" />
                            </div>
                            <div className="mf-skeleton h-3 w-24" />
                        </div>
                    ))}
                </div>
            )}

            {!isLoading && (!data?.items || data.items.length === 0) && (
                <div className="mf-empty">
                    <div className="mf-empty-title">{t('empty.title')}</div>
                    <div>{t('empty.description')}</div>
                    <div className="flex gap-2">
                        <Button size="small" icon={<IconPlus />} theme="light" onClick={() => openCreate(kind === 'novel')}>
                            {t(kind === 'novel' ? 'create.novel' : 'create.manga')}
                        </Button>
                        <Button size="small" theme="light" icon={<IconLink />} onClick={() => setShowMangaDexCreate(true)}>
                            {t('empty.mangadexImport')}
                        </Button>
                    </div>
                </div>
            )}

            {!isLoading && data?.items && data.items.length > 0 && (
                <>
                    <div className="divide-y divide-[var(--border)]">
                        {data.items.map((project) => {
                            const bible = project.canon_rules?.story_bible
                            const mainPlot = bible?.main_plot
                            const epTotal = project.episode_count ?? 0
                            const epDone = project.understood_count ?? 0
                            const pct = epTotal > 0 ? Math.round((epDone / epTotal) * 100) : 0
                            const summary = mainPlot?.current_arc
                                ? t('item.currentArc', { arc: mainPlot.current_arc })
                                : project.description || t('item.noSummary')

                            return (
                                <article
                                    key={project.id}
                                    className="group flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
                                >
                                    <Link
                                        to={projectWorkspace(project)}
                                        aria-label={t('item.openAria', { title: project.title })}
                                        className="block h-[76px] w-14 shrink-0 overflow-hidden rounded-[var(--radius-md)]"
                                        style={{ backgroundColor: 'var(--bg-elevated)' }}
                                    >
                                        {project.cover_image_path && !brokenCovers[project.id] ? (
                                            <img
                                                src={storageFileUrl(project.cover_image_path)}
                                                alt={project.title}
                                                onError={() =>
                                                    setBrokenCovers((prev) => ({ ...prev, [project.id]: true }))
                                                }
                                                className="h-full w-full object-cover object-top"
                                            />
                                        ) : (
                                            <div className="mf-title line-clamp-3 flex h-full w-full items-center justify-center p-1.5 text-center text-[12px]">
                                                {project.title}
                                            </div>
                                        )}
                                    </Link>

                                    <div className="min-w-0 flex-1">
                                        <div className="flex flex-col gap-1 sm:flex-row sm:flex-wrap sm:items-center sm:gap-2">
                                            <h3 className="text-[14px] font-semibold m-0">
                                                <Link className="text-[var(--text-primary)] no-underline transition-colors hover:text-[var(--accent)]" to={projectWorkspace(project)}>{project.title}</Link>
                                            </h3>
                                            <Tag size="small" className="self-start">{projectTypeLabel(project)}</Tag>
                                            {project.language && (
                                                <span className="text-[12px] text-[var(--text-muted)]">
                                                    {LANG_LABEL_KEYS[project.language] ? t(LANG_LABEL_KEYS[project.language]) : project.language}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[13px] leading-relaxed m-0 mt-0.5 line-clamp-1 text-[var(--text-secondary)]" title={summary}>
                                            {summary}
                                        </p>
                                    </div>

                                    <div className="hidden w-28 shrink-0 sm:block">
                                        <div className="mf-num text-[13px] text-[var(--text-primary)]">{t('item.episodeTotal', { count: epTotal })}</div>
                                        <div className="mt-1 h-[2px] w-full overflow-hidden rounded" style={{ backgroundColor: 'var(--border)' }}>
                                            <div className="h-full" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                                        </div>
                                        <div className="mf-num mt-1 text-[12px] text-[var(--text-muted)]">{t('item.episodeParsed', { done: epDone, count: epTotal })}</div>
                                    </div>

                                    <div className="hidden w-24 shrink-0 text-right md:block">
                                        <div className="mf-num text-[12px] text-[var(--text-muted)]">
                                            {new Date(project.updated_at).toLocaleDateString(i18n.language)}
                                        </div>
                                    </div>

                                    <div className="ml-auto flex basis-full shrink-0 items-center justify-end gap-1 sm:basis-auto">
                                        <Button
                                            size="small"
                                            theme="borderless"
                                            icon={<IconArrowRight size={14} />}
                                            onClick={() => navigate(projectWorkspace(project))}
                                        >
                                            {t('common:action.open')}
                                        </Button>
                                        <DeleteProjectButton project={project} onDeleted={() => {
                                            if (data.items.length === 1 && page > 1) setPage(page - 1)
                                        }} />
                                    </div>
                                </article>
                            )
                        })}
                    </div>

                    {(data.total || 0) > pageSize && (
                        <div className="flex justify-center pt-4">
                            <Pagination
                                currentPage={page}
                                pageSize={pageSize}
                                total={data.total || 0}
                                showTotal
                                onChange={(currentPage: number, nextSize: number) => {
                                    setPage(currentPage)
                                    setPageSize(nextSize)
                                }}
                            />
                        </div>
                    )}
                </>
            )}

            <Modal
                title={t(createNovel ? 'create.modalTitleNovel' : 'create.modalTitleManga')}
                visible={showCreate}
                onCancel={() => setShowCreate(false)}
                footer={null}
            >
                <Form
                    onSubmit={(values) => {
                        createMutation.mutate({ ...(values as CreateProjectRequest), has_novel: createNovel })
                    }}
                >
                    <RadioGroup
                        aria-label={t('create.typeAriaLabel')}
                        type="button"
                        value={createNovel ? 'novel' : 'manga'}
                        options={[{ label: t('common:project.type.manga'), value: 'manga' }, { label: t('common:project.type.novel'), value: 'novel' }]}
                        onChange={(e) => setCreateNovel(e.target.value === 'novel')}
                    />
                    <Form.Input
                        field="title"
                        label={t('create.titleLabel')}
                        placeholder={t('create.titlePlaceholder')}
                        rules={[{ required: true, message: t('create.titleRequired') }]}
                    />
                    <Form.Select field="language" label={t(createNovel ? 'create.sourceLanguageLabel' : 'create.scriptLanguageLabel')} initValue="zh" style={{ width: '100%' }}>
                        <Select.Option value="zh">{t(createNovel ? 'create.sourceZh' : 'create.scriptZh')}</Select.Option>
                        <Select.Option value="ja">{t(createNovel ? 'create.sourceJa' : 'create.scriptJa')}</Select.Option>
                        <Select.Option value="en">{t(createNovel ? 'create.sourceEn' : 'create.scriptEn')}</Select.Option>
                    </Form.Select>
                    <Form.TextArea
                        field="description"
                        label={t('create.descriptionLabel')}
                        placeholder={t('create.descriptionPlaceholder')}
                        maxLength={800}
                        rows={4}
                    />
                    <div className="flex justify-end gap-2 mt-5">
                        <Button onClick={() => setShowCreate(false)}>{t('common:action.cancel')}</Button>
                        <Button htmlType="submit" theme="solid" loading={createMutation.isPending}>
                            {t('create.submit')}
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal
                title={t('mangadex.title')}
                visible={showMangaDexCreate}
                onCancel={() => setShowMangaDexCreate(false)}
                footer={null}
                width={560}
            >
                <div className="space-y-4">
                    <div>
                        <label className="mf-label block mb-1">{t('mangadex.urlLabel')}</label>
                        <Input
                            value={mdUrl}
                            onChange={setMdUrl}
                            placeholder="https://mangadex.org/title/…"
                        />
                    </div>
                    <div>
                        <label className="mf-label block mb-1">{t('mangadex.curlLabel')}</label>
                        <TextArea
                            value={mdCurl}
                            onChange={setMdCurl}
                            rows={4}
                            placeholder={t('mangadex.curlPlaceholder')}
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button onClick={() => setShowMangaDexCreate(false)}>{t('common:action.cancel')}</Button>
                        <Button
                            theme="solid"
                            loading={mdCreateMutation.isPending}
                            disabled={!mdUrl.trim()}
                            onClick={() => mdCreateMutation.mutate()}
                        >
                            {t('mangadex.submit')}
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    )
}
