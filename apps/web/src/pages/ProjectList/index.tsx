import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import {
    Button,
    Modal,
    Form,
    Input,
    Toast,
    RadioGroup,
    Pagination,
    TextArea,
} from '@douyinfe/semi-ui'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { projectService, importService, type CreateProjectRequest, type Project } from '@/services/project'
import DeleteProjectButton from '@/components/DeleteProjectButton'
import ProjectCover from '@/components/ProjectCover'
import ProjectTypeFilter, { type ProjectFilter } from '@/components/ProjectTypeFilter'
import { projectTypeLabel, projectWorkspace, splitProjectTitle } from '@/utils/project'
import { IconPlus, IconLink, IconSearch, IconArrowRight } from '@/components/StudioIcons'
import './library.css'
import PageHeader from '@/layouts/PageHeader'

/** Label key per known project language; other codes are shown as is. */
type LangLabelKey = 'language.zh' | 'language.ja' | 'language.en'

const LANG_LABEL_KEYS: Record<string, LangLabelKey> = {
    zh: 'language.zh',
    ja: 'language.ja',
    en: 'language.en',
}

function LibraryBook({ project, onDeleted }: { project: Project; onDeleted: () => void }) {
    const { t, i18n } = useTranslation('projects')
    const { name, edition } = splitProjectTitle(project.title)
    const total = project.episode_count ?? 0
    const done = project.understood_count ?? 0
    const arc = project.canon_rules?.story_bible?.main_plot?.current_arc
    const summary = arc ? t('item.currentArc', { arc }) : project.description
    const language = LANG_LABEL_KEYS[project.language]
    const date = new Date(project.updated_at)
    return (
        <article className="mf-library-record">
            <Link className="mf-library-book" to={projectWorkspace(project)}
                aria-label={t('item.openAria', { title: project.title })} title={project.title}>
                <div className="mf-library-cover" data-stock={edition ? 'edition' : project.workspace_kind}>
                    <ProjectCover project={project} fallback={<>
                        <span className="mf-cover-title">{name}</span>
                        {edition && <small>{edition}</small>}
                    </>} />
                </div>
                <div className="mf-library-meta">
                    <span>{projectTypeLabel(project)}</span>
                    {project.language && <abbr title={language ? t(language) : project.language}>{project.language.toUpperCase()}</abbr>}
                </div>
                <h2><span>{name}</span><IconArrowRight size={16} /></h2>
                {edition && <p className="mf-library-edition">{edition}</p>}
            </Link>
            {summary && <p className="mf-library-summary" title={summary}>{summary}</p>}
            <footer className="mf-library-foot">
                <span>{t('item.episodeParsed', { done, count: total })}</span>
                <time dateTime={project.updated_at}>{date.toLocaleDateString(i18n.language)}</time>
                <DeleteProjectButton project={project} onDeleted={onDeleted} />
            </footer>
            <progress className="mf-library-progress" aria-hidden="true" value={done} max={total || 1} />
        </article>
    )
}

export default function ProjectList() {
    const { t } = useTranslation(['projects', 'common'])
    const navigate = useNavigate()
    const [searchParams, setSearchParams] = useSearchParams()
    const queryClient = useQueryClient()
    const showCreate = searchParams.get('create') === '1'
    const [createNovel, setCreateNovel] = useState(false)
    const [showMangaDexCreate, setShowMangaDexCreate] = useState(false)
    function setShowCreate(open: boolean) {
        const next = new URLSearchParams(searchParams)
        if (open) next.set('create', '1')
        else {
            next.delete('create')
            setCreateNovel(false)
        }
        setSearchParams(next, { replace: true })
    }
    const openCreate = (novel: boolean) => {
        setCreateNovel(novel)
        setShowCreate(true)
    }
    const [mdUrl, setMdUrl] = useState('')
    const [mdCurl, setMdCurl] = useState('')
    const [kind, setKind] = useState<ProjectFilter>('all')
    const [keyword, setKeyword] = useState('')
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(18)

    const { data, isLoading, isError, refetch } = useQuery({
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
        <>
            <PageHeader title={t('title')}
                meta={data && <span className="mf-library-count">{data.total} <small>{t('countLabel', { count: data.total })}</small></span>}
                actions={<>
                    <button type="button" onClick={() => setShowMangaDexCreate(true)}><IconLink size={16} />{t('mangadex.importButton')}</button>
                    <button type="button" onClick={() => openCreate(true)}>{t('create.novel')}</button>
                    <button className="mf-action-main" type="button" onClick={() => openCreate(false)}><IconPlus size={16} />{t('create.manga')}</button>
                </>} />
            <div className="mf-library-bar">
                <ProjectTypeFilter value={kind} label={t('filter.ariaLabel')} onChange={value => { setKind(value); setPage(1) }} />
                <label className="mf-library-search">
                    <IconSearch size={16} />
                    <input type="search" aria-label={t('search.placeholder')} placeholder={t('search.placeholder')} value={keyword}
                        onChange={event => { setKeyword(event.target.value); setPage(1) }} />
                </label>
            </div>

            {isLoading && <div className="mf-library-shelf" aria-busy="true">
                {[0, 1, 2, 3, 4].map(i => <div key={i} aria-hidden="true">
                    <div className="mf-library-cover mf-skeleton" />
                    <div className="mf-skeleton mt-3 h-4 w-2/3" />
                </div>)}
            </div>}
            {isError && <div className="mf-empty" role="alert">
                <div className="mf-empty-title">{t('loadError')}</div>
                <Button onClick={() => void refetch()}>{t('common:action.retry')}</Button>
            </div>}
            {data && data.items.length === 0 && <div className="mf-empty">
                <div className="mf-empty-title">{t('empty.title')}</div>
                <p>{t('empty.description')}</p>
                <div className="mf-edition-actions">
                    <button type="button" className="mf-action-main" onClick={() => openCreate(kind === 'novel')}>
                        <IconPlus size={16} />{t(kind === 'novel' ? 'create.novel' : 'create.manga')}
                    </button>
                    <button type="button" onClick={() => setShowMangaDexCreate(true)}><IconLink size={16} />{t('empty.mangadexImport')}</button>
                </div>
            </div>}
            {data && data.items.length > 0 && <div className="mf-library-shelf">
                {data.items.map(project => <LibraryBook key={project.id} project={project}
                    onDeleted={() => { if (data.items.length === 1 && page > 1) setPage(page - 1) }} />)}
            </div>}
            {data && data.total > pageSize && <div className="mf-library-pagination">
                <Pagination currentPage={page} pageSize={pageSize} total={data.total} showTotal
                    onChange={(currentPage, nextSize) => { setPage(currentPage); setPageSize(nextSize) }} />
            </div>}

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
                    <Form.Select field="language" label={t(createNovel ? 'create.sourceLanguageLabel' : 'create.scriptLanguageLabel')}
                        initValue="zh" style={{ width: '100%' }} optionList={[
                            { value: 'zh', label: t(createNovel ? 'create.sourceZh' : 'create.scriptZh') },
                            { value: 'ja', label: t(createNovel ? 'create.sourceJa' : 'create.scriptJa') },
                            { value: 'en', label: t(createNovel ? 'create.sourceEn' : 'create.scriptEn') },
                        ]} />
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
        </>
    )
}
