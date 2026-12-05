import { useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { IconArrowRight, IconChapters, IconGraph, IconPlus, IconResearch, IconTimeline } from '@/components/StudioIcons'
import ProjectCover from '@/components/ProjectCover'
import ProjectTypeFilter, { type ProjectFilter } from '@/components/ProjectTypeFilter'
import { projectService, type Project } from '@/services/project'
import { projectTypeLabel, projectWorkspace, splitProjectTitle } from '@/utils/project'
import { Folio } from './Folio'
import './workbench.css'

const stages = ['import', 'parse', 'knowledge', 'storyboard', 'lettering'] as const
const atlas = [
    { view: 'characters', label: 'recent.characters', Icon: IconGraph },
    { view: 'pits', label: 'recent.pits', Icon: IconTimeline },
    { view: 'qa', label: 'recent.qa', Icon: IconResearch },
] as const

function ProjectIntro({ project }: { project: Project }) {
    const { t } = useTranslation('home')
    const { name, edition } = splitProjectTitle(project.title)
    const phrases = name.match(/^(\p{Script=Han}{1,3}的)(\p{Script=Han}{2,3})$/u)
    const description = project.canon_rules?.story_bible?.main_plot?.current_arc || project.description
    return <div className="intro">
        <div className="project-meta"><span className="ink-rule" aria-hidden="true" />{projectTypeLabel(project)}
            {edition && <><i aria-hidden="true">/</i><span>{edition}</span></>}
        </div>
        <h1 className={name.length > 12 ? 'long-title' : name.length > 7 ? 'medium-title' : ''}>{phrases
            ? <><span className="title-phrase">{phrases[1]}</span><span className="title-phrase">{phrases[2]}</span></>
            : name}</h1>
        {description && <p className="arc">{description}</p>}
        <div className="entry-row">
            <Link to={projectWorkspace(project)} className="enter">{t('desk.enter')}<IconArrowRight size={19} /></Link>
            <span className="understanding">{t('desk.progress', { done: project.understood_count ?? 0, total: project.episode_count ?? 0 })}</span>
        </div>
        <nav className="atlas" aria-label={t('desk.shortcuts')}>{atlas.map(({ view, label, Icon }) =>
            <Link key={view} to={`/projects/${project.id}?view=${view}`}><Icon size={16} />{t(label)}</Link>)}</nav>
    </div>
}

export default function HomePage() {
    const { t } = useTranslation(['home', 'common'])
    const projects = useQuery({ queryKey: ['projects', '', 1, 8], queryFn: () => projectService.list(undefined, { page: 1, page_size: 8 }) })
    const [selectedId, setSelectedId] = useState('')
    const [filter, setFilter] = useState<ProjectFilter>('all')
    const stage = useRef<HTMLElement>(null)
    const recent = projects.data?.items ?? []
    const selected = recent.find(p => p.id === selectedId) ?? recent[0]
    const visible = recent.filter(p => filter === 'all' || p.workspace_kind === 'mixed' || p.workspace_kind === filter)
    function choose(project: Project) {
        setSelectedId(project.id)
        const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches
        stage.current?.scrollIntoView({ behavior: smooth ? 'smooth' : 'instant', block: 'start' })
        stage.current?.focus({ preventScroll: true })
    }
    return <div className="mf-desk">
        <a className="skip-link" href="#recent">{t('desk.skip')}</a>
        <section className="stage" ref={stage} tabIndex={-1} aria-label={t('desk.featured')}>
            {selected ? <Folio key={selected.id} project={selected}><ProjectIntro project={selected} /></Folio>
                : <div className="empty-stage" aria-live="polite"><h1>{t(projects.isError ? 'desk.error' : projects.isPending ? 'desk.loading' : 'recent.emptyTitle')}</h1>
                    {projects.isError ? <button className="enter" onClick={() => void projects.refetch()}>{t('common:action.retry')}</button>
                        : !projects.isPending && <Link className="enter" to="/projects?create=1">{t('recent.createFirst')}<IconPlus /></Link>}
                </div>}
        </section>
        <section className="library" id="recent" aria-labelledby="recent-title">
            <div className="library-head">
                <h2 id="recent-title">{t('recent.title')}</h2>
                <ProjectTypeFilter value={filter} label={t('desk.filter')} onChange={setFilter} />
                <Link className="library-link" to="/projects">{t('desk.library')}{projects.data && <span>{projects.data.total}</span>}<IconArrowRight size={15} /></Link>
            </div>
            <ul className="shelf">{visible.map(p => {
                const { name, edition } = splitProjectTitle(p.title)
                return <li key={p.id}><button className="work-row" onClick={() => choose(p)}
                    aria-label={t('desk.preview', { title: p.title })} aria-pressed={selected?.id === p.id}>
                    <span className="spine"><ProjectCover project={p} /></span>
                    <span className="identity"><strong>{name}</strong><span>{edition || projectTypeLabel(p)}</span>
                        <small>{t('desk.progress', { done: p.understood_count ?? 0, total: p.episode_count ?? 0 })}</small></span>
                    <IconArrowRight className="row-arrow" size={16} />
                </button></li>
            })}</ul>
            {!visible.length && !projects.isPending && !projects.isError && <p>{t('desk.emptyFilter')}</p>}
        </section>
        <footer className="desk-footer">
            <details className="workflow"><summary><IconChapters size={17} />{t('workflow.title')}<span aria-hidden="true">＋</span></summary>
                <ol>{stages.map(key => <li key={key}><strong>{t(`workflow.${key}Title`)}</strong><p>{t(`workflow.${key}Desc`)}</p></li>)}</ol>
            </details>
        </footer>
    </div>
}
