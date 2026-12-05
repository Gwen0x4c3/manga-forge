import { useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { IconArrowLeft, IconArrowRight, IconBook } from '@/components/StudioIcons'
import ProjectCover from '@/components/ProjectCover'
import { episodeService, generationService, storageFileUrl } from '@/services/project'
import type { ComposedPage, GeneratedImage, PanelBoxItem, Project } from '@/services/project'
import { formatEpisodeLabel } from '@/utils/episode'
import { projectWorkspace } from '@/utils/project'

async function findEdition(project: Project) {
    const pageSize = 100
    for (let batch = Math.max(1, Math.ceil((project.episode_count ?? 1) / pageSize)); batch > 0; batch--) {
        const { items } = await episodeService.list(project.id, undefined, { page: batch, page_size: pageSize })
        for (const episode of items.reverse()) {
            if (episode.status !== 'published') continue
            const { pages } = await generationService.getLayoutResult(episode.id)
            const printable = pages.filter(p => p.image_path).sort((a, b) => a.page_number - b.page_number)
            if (printable.length) return { episode, pages: printable }
        }
    }
    return null
}

function thumb(page: ComposedPage) {
    return page.image_path.startsWith('layout/') ? `/api/v1/storage/thumbnails/${page.image_path}` : storageFileUrl(page.image_path)
}

function Plate({ page, box, imagePath, main }: { page: ComposedPage; box?: PanelBoxItem; imagePath?: string; main: boolean }) {
    const [loaded, setLoaded] = useState(false)
    const [brokenProof, setBrokenProof] = useState(false)
    const inset = box && `inset(${100 * box.y_pct}% ${100 * (1 - box.x_pct - box.w_pct)}% ${100 * (1 - box.y_pct - box.h_pct)}% ${100 * box.x_pct}%)`
    return <div className={main ? 'plate major' : 'plate minor'}>
        <div className="plate-ink">
            {!brokenProof && <img className="proof-art" style={{ objectViewBox: inset }} src={thumb(page)} alt="" draggable={false}
                onError={() => setBrokenProof(true)} />}
            {imagePath && <img className={`detail-art${loaded ? ' ready' : ''}`} src={storageFileUrl(imagePath)} alt="" draggable={false}
                decoding="async" fetchPriority={main ? 'high' : 'auto'} onLoad={() => setLoaded(true)} onError={() => setLoaded(false)} />}
        </div>
    </div>
}

function Panels({ page, images }: { page: ComposedPage; images?: Map<string, string> }) {
    const boxes = (page.panel_boxes ?? []).filter(b => b.w_pct > 0 && b.h_pct > 0)
    const lead = boxes.reduce<PanelBoxItem | undefined>((largest, box) =>
        !largest || box.w_pct * box.h_pct > largest.w_pct * largest.h_pct ? box : largest, undefined)
    const second = boxes.find(b => b.panel_id !== lead?.panel_id)
    const path = (b?: PanelBoxItem) => b && (images?.get(`${page.page_number}/${b.panel_id}`) ?? images?.get(`*/${b.panel_id}`))
    return <>
        <Plate key={`main/${page.image_path}`} page={page} box={lead} imagePath={path(lead)} main />
        {second && <Plate key={`minor/${page.image_path}`} page={page} box={second} imagePath={path(second)} main={false} />}
    </>
}

function indexSelectedPanels({ items }: { items: GeneratedImage[] }) {
    const byPanel = new Map<string, string>()
    for (const image of items) {
        if (!image.panel_id || !image.image_path || image.meta?.selected === false) continue
        const key = `${image.meta?.page_number ?? '*'}/${image.panel_id}`
        if (!byPanel.has(key)) byPanel.set(key, image.image_path)
    }
    return byPanel
}

export function Folio({ project, children }: { project: Project; children: ReactNode }) {
    const { t } = useTranslation('home')
    const edition = useQuery({
        queryKey: ['workbench-edition', project.id, project.episode_count],
        staleTime: 60_000,
        queryFn: () => project.episode_count === 0 ? null : findEdition(project),
    })
    const pages = edition.data?.pages ?? []
    const episode = edition.data?.episode
    const panels = useQuery({
        queryKey: ['generated-images', episode?.id],
        enabled: !!episode && pages.some(p => p.panel_boxes?.length),
        staleTime: 60_000,
        queryFn: () => generationService.getGeneratedImages(episode!.id),
        select: indexSelectedPanels,
    })
    const [turn, setTurn] = useState({ index: 0, from: -1, direction: 1, sequence: 0 })
    const finger = useRef<{ x: number; y: number } | null>(null)
    const swiped = useRef(false)
    const proofs = useRef<HTMLDivElement>(null)
    const count = pages.length
    const index = count ? turn.index % count : 0
    const page = pages[index]
    function select(index: number, direction: number) {
        if (!count) return
        const target = (index + count) % count
        const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
        setTurn(t => t.index === target ? t : { index: target, from: reduced ? -1 : t.index % count, direction, sequence: t.sequence + 1 })
    }
    const chapter = episode ? formatEpisodeLabel(episode.label, episode.number) : ''
    const reader = episode ? `/projects/${project.id}/episodes/${episode.id}?view=layout&reader=thumbnails` : projectWorkspace(project)
    const filmStart = Math.max(0, Math.min(index - 2, count - 5))
    return <div className="edition" onKeyDown={e => {
        if (!count || !(e.target instanceof Element) || !e.target.closest('.gallery, .film')) return
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
            e.preventDefault()
            const dir = e.key === 'ArrowRight' ? 1 : -1
            select(index + dir, dir)
            if (e.target.closest('.proof')) {
                requestAnimationFrame(() => proofs.current?.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true }))
            }
        }
    }}>
        <div className="poster">
            <div className="sun" aria-hidden="true" />
            <Link className="gallery" to={reader} aria-label={episode ? t('folio.read', { title: [chapter, episode.title].filter(Boolean).join(' ') }) : t('folio.open', { title: project.title })}
                onPointerDown={e => { if (e.pointerType === 'mouse') swiped.current = false }}
                onTouchStart={e => { finger.current = { x: e.touches[0].clientX, y: e.touches[0].clientY }; swiped.current = false }}
                onTouchCancel={() => { finger.current = null }}
                onTouchEnd={e => {
                    if (!finger.current) return
                    const dx = e.changedTouches[0].clientX - finger.current.x
                    const dy = e.changedTouches[0].clientY - finger.current.y
                    finger.current = null
                    if (count > 1 && Math.abs(dx) > 44 && Math.abs(dx) > 1.5 * Math.abs(dy)) {
                        swiped.current = true
                        const dir = dx < 0 ? 1 : -1
                        select(index + dir, dir)
                    }
                }}
                onClick={e => { if (e.detail && swiped.current) { e.preventDefault(); swiped.current = false } }}>
                {page ? <>
                    <div className="exposure"><Panels page={page} images={panels.data} /></div>
                    {turn.from >= 0 && pages[turn.from] && <div key={turn.sequence} aria-hidden="true"
                        className={`exposure depart ${turn.direction > 0 ? 'forward' : 'backward'}`}
                        onAnimationEnd={e => {
                            if (e.target === e.currentTarget) setTurn(t => t.sequence === turn.sequence ? { ...t, from: -1 } : t)
                        }}>
                        <Panels page={pages[turn.from]} images={panels.data} />
                    </div>}
                    {turn.from >= 0 && <i key={`edge-${turn.sequence}`} aria-hidden="true" className={`ink-edge ${turn.direction > 0 ? 'forward' : 'backward'}`} />}
                </> : <div className="plate cover-plate"><ProjectCover key={project.id} project={project} /></div>}
            </Link>
            {children}
        </div>
        <div className="film" role="group" aria-label={t('folio.pages')}>
            <div className="film-caption"><IconBook size={19} /><div>
                <small>{episode ? t('folio.edition', { chapter }) : t('folio.art')}</small>
                {edition.isError ? <button onClick={() => void edition.refetch()}>{t('folio.retry')}</button>
                    : episode ? <Link to={reader}>{episode.title || chapter}</Link> : <strong>{t(edition.isPending ? 'desk.loading' : 'folio.none')}</strong>}
            </div></div>
            {page && <>
                <div className="proofs" ref={proofs}>{pages.slice(filmStart, filmStart + 5).map((p, j) => {
                    const at = filmStart + j
                    return <button key={p.image_path} className="proof" type="button" aria-label={t('folio.preview', { page: p.page_number })}
                        aria-pressed={at === index} onClick={() => select(at, Math.sign(at - index))}>
                        <img src={thumb(p)} alt="" draggable={false} /><span aria-hidden="true">{String(p.page_number).padStart(2, '0')}</span>
                    </button>
                })}</div>
                <div className="pager">
                    <span className="folio-number" aria-live="polite" aria-atomic="true" aria-label={t('folio.position', { page: page.page_number, total: count })}>
                        <strong>{String(page.page_number).padStart(2, '0')}</strong><i>/</i>{String(count).padStart(2, '0')}</span>
                    <button type="button" aria-label={t('folio.previous')} disabled={count < 2} onClick={() => select(index - 1, -1)}><IconArrowLeft size={18} /></button>
                    <button type="button" aria-label={t('folio.next')} disabled={count < 2} onClick={() => select(index + 1, 1)}><IconArrowRight size={18} /></button>
                </div>
            </>}
        </div>
    </div>
}
