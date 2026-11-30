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

const LANG_LABELS: Record<string, string> = {
    zh: '中文连载 (ZH)',
    ja: '日漫原版 (JA)',
    en: '英文连载 (EN)',
}

export default function ProjectList() {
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
            Toast.success('连载项目已创建')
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
            Toast.success('已从 MangaDex 创建项目并发现章节')
            navigate(`/projects/${res.project.id}/imports/mangadex`)
        },
        onError: () => {},
    })

    return (
        <div className="space-y-6">
            <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="flex items-baseline gap-3">
                    <h1 className="mf-title text-[24px] m-0">连载作品库</h1>
                    <span className="flex items-baseline gap-1 text-[var(--text-muted)]">
                        <span className="mf-num text-[14px] font-semibold text-[var(--text-primary)]">{data?.total ?? 0}</span>
                        <span className="text-[12px]">部作品</span>
                    </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    <Input
                        size="small"
                        prefix={<IconSearch />}
                        placeholder="检索作品名…"
                        value={keyword}
                        onChange={(v: string) => {
                            setKeyword(v)
                            setPage(1)
                        }}
                        style={{ width: 200 }}
                    />
                    <Button size="small" theme="light" icon={<IconLink />} onClick={() => setShowMangaDexCreate(true)}>
                        MangaDex 导入
                    </Button>
                    <Button size="small" theme="light" onClick={() => openCreate(true)}>
                        新建小说改编
                    </Button>
                    <Button size="small" icon={<IconPlus />} theme="solid" onClick={() => openCreate(false)}>
                        新建漫画作品
                    </Button>
                </div>
            </header>

            <RadioGroup
                aria-label="作品类型"
                type="button"
                value={kind}
                onChange={(e) => { setKind(e.target.value); setPage(1) }}
                options={[
                    { label: '全部作品', value: 'all' },
                    { label: '漫画创作', value: 'manga' },
                    { label: '小说改编', value: 'novel' },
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
                    <div className="mf-empty-title">没有符合条件的作品</div>
                    <div>这里列出全部连载作品，可以调整筛选条件，或新建一部。</div>
                    <div className="flex gap-2">
                        <Button size="small" icon={<IconPlus />} theme="light" onClick={() => openCreate(kind === 'novel')}>
                            {kind === 'novel' ? '新建小说改编' : '新建漫画作品'}
                        </Button>
                        <Button size="small" theme="light" icon={<IconLink />} onClick={() => setShowMangaDexCreate(true)}>
                            从 MangaDex 导入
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
                                ? `当前篇章：${mainPlot.current_arc}`
                                : project.description || '尚未导入或解析章节内容'

                            return (
                                <article
                                    key={project.id}
                                    className="group flex flex-wrap items-center gap-x-4 gap-y-2 py-3"
                                >
                                    <Link
                                        to={projectWorkspace(project)}
                                        aria-label={`打开《${project.title}》`}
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
                                                    {LANG_LABELS[project.language] || project.language}
                                                </span>
                                            )}
                                        </div>
                                        <p className="text-[13px] leading-relaxed m-0 mt-0.5 line-clamp-1 text-[var(--text-secondary)]" title={summary}>
                                            {summary}
                                        </p>
                                    </div>

                                    <div className="hidden w-28 shrink-0 sm:block">
                                        <div className="mf-num text-[13px] text-[var(--text-primary)]">{epTotal} 话</div>
                                        <div className="mt-1 h-[2px] w-full overflow-hidden rounded" style={{ backgroundColor: 'var(--border)' }}>
                                            <div className="h-full" style={{ width: `${pct}%`, backgroundColor: 'var(--accent)' }} />
                                        </div>
                                        <div className="mf-num mt-1 text-[12px] text-[var(--text-muted)]">已解析 {epDone} / {epTotal} 话</div>
                                    </div>

                                    <div className="hidden w-24 shrink-0 text-right md:block">
                                        <div className="mf-num text-[12px] text-[var(--text-muted)]">
                                            {new Date(project.updated_at).toLocaleDateString()}
                                        </div>
                                    </div>

                                    <div className="ml-auto flex basis-full shrink-0 items-center justify-end gap-1 sm:basis-auto">
                                        <Button
                                            size="small"
                                            theme="borderless"
                                            icon={<IconArrowRight size={14} />}
                                            onClick={() => navigate(projectWorkspace(project))}
                                        >
                                            打开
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
                title={createNovel ? '新建小说改编项目' : '新建连载漫画项目'}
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
                        aria-label="新作品类型"
                        type="button"
                        value={createNovel ? 'novel' : 'manga'}
                        options={[{ label: '漫画创作', value: 'manga' }, { label: '小说改编', value: 'novel' }]}
                        onChange={(e) => setCreateNovel(e.target.value === 'novel')}
                    />
                    <Form.Input
                        field="title"
                        label="作品标题"
                        placeholder="例如：星之匣物语 / 葬送的芙莉莲"
                        rules={[{ required: true, message: '请输入作品标题' }]}
                    />
                    <Form.Select field="language" label={createNovel ? '原著语言' : '对白与剧本语言'} initValue="zh" style={{ width: '100%' }}>
                        <Select.Option value="zh">{createNovel ? '简体中文' : '简体中文 (国漫 / 汉化连载)'}</Select.Option>
                        <Select.Option value="ja">{createNovel ? '日本語' : '日本語 (日漫原版连载)'}</Select.Option>
                        <Select.Option value="en">{createNovel ? 'English' : 'English (美漫 / 英文版)'}</Select.Option>
                    </Form.Select>
                    <Form.TextArea
                        field="description"
                        label="世界观或作品简介（可选）"
                        placeholder="简要描述故事背景或题材风格，后续系统也会从漫画页面中自动提炼主线与设定…"
                        maxLength={800}
                        rows={4}
                    />
                    <div className="flex justify-end gap-2 mt-5">
                        <Button onClick={() => setShowCreate(false)}>取消</Button>
                        <Button htmlType="submit" theme="solid" loading={createMutation.isPending}>
                            创建并进入工作台
                        </Button>
                    </div>
                </Form>
            </Modal>

            <Modal
                title="从 MangaDex 一键创建连载工程"
                visible={showMangaDexCreate}
                onCancel={() => setShowMangaDexCreate(false)}
                footer={null}
                width={560}
            >
                <div className="space-y-4">
                    <div>
                        <label className="mf-label block mb-1">MangaDex 作品主页链接</label>
                        <Input
                            value={mdUrl}
                            onChange={setMdUrl}
                            placeholder="https://mangadex.org/title/…"
                        />
                    </div>
                    <div>
                        <label className="mf-label block mb-1">浏览器请求 cURL（可选，遇到 401 时粘贴）</label>
                        <TextArea
                            value={mdCurl}
                            onChange={setMdCurl}
                            rows={4}
                            placeholder="可选：粘贴任意 MangaDex 请求的 curl 以自动携带鉴权请求头"
                        />
                    </div>
                    <div className="flex justify-end gap-2 pt-2">
                        <Button onClick={() => setShowMangaDexCreate(false)}>取消</Button>
                        <Button
                            theme="solid"
                            loading={mdCreateMutation.isPending}
                            disabled={!mdUrl.trim()}
                            onClick={() => mdCreateMutation.mutate()}
                        >
                            解析作品并发现章节
                        </Button>
                    </div>
                </div>
            </Modal>
        </div>
    )
}
