import { useRef, useState } from 'react'
import { ImagePreview } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { storageFileUrl } from '@/services/project'
import type { ComposedPage } from '@/services/project'

export default function FinishedPageThumbnails({ pages }: { pages: ComposedPage[] }) {
    const { t } = useTranslation('episode')
    const [openIndex, setOpenIndex] = useState<number | null>(null)
    const grid = useRef<HTMLDivElement>(null)
    const selected = openIndex === null ? undefined : pages[openIndex]

    return (
        <>
            <div ref={grid} aria-label={t('page.thumbnails')} role="group"
                className="grid grid-cols-[repeat(auto-fill,minmax(105px,1fr))] gap-x-3 gap-y-4 sm:grid-cols-[repeat(auto-fill,minmax(138px,1fr))]">
                {pages.map((page, index) => (
                    <button key={page.image_path} type="button" aria-label={t('page.readAlt', { number: page.page_number })}
                        onClick={() => setOpenIndex(index)}
                        className="group cursor-pointer rounded-sm text-left focus-visible:outline-2 focus-visible:outline-[var(--accent)]">
                        <img src={page.image_path.startsWith('layout/') ? `/api/v1/storage/thumbnails/${page.image_path}` : storageFileUrl(page.image_path)}
                            alt="" loading={index === 0 ? 'eager' : 'lazy'} fetchPriority={index === 0 ? 'high' : undefined} decoding="async" width={320} height={452}
                            className="block aspect-[2480/3508] w-full rounded bg-[var(--paper)] object-contain transition-colors group-hover:shadow-[var(--shadow-control)]" />
                        <span className="mf-num mt-1 block text-center text-[var(--text-secondary)] group-hover:text-[var(--accent)]">
                            {t('page.alt', { number: page.page_number })}
                        </span>
                    </button>
                ))}
            </div>
            {selected && openIndex !== null && (
                <ImagePreview visible src={pages.map(page => storageFileUrl(page.image_path))}
                    previewTitle={t('page.alt', { number: selected.page_number })} currentIndex={openIndex} onChange={setOpenIndex}
                    preLoad={false} onVisibleChange={(visible) => {
                        if (visible) return
                        setOpenIndex(null)
                        requestAnimationFrame(() => grid.current?.querySelectorAll('button')[openIndex]?.focus())
                    }} />
            )}
        </>
    )
}
