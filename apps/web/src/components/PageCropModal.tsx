import { useState, useRef } from 'react'
import { Modal, Button, Toast } from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { useTranslation } from 'react-i18next'
import { assetImageService, storageFileUrl } from '@/services/project'
import type { Asset, EpisodePage } from '@/services/project'

interface Props {
    visible: boolean
    episodeId: string
    page: EpisodePage | null
    assets: Asset[]
    onClose: () => void
    onCropped: () => void
}

export default function PageCropModal({ visible, episodeId, page, assets, onClose, onCropped }: Props) {
    const { t } = useTranslation(['episode', 'common'])
    const [targetAssetId, setTargetAssetId] = useState<string | undefined>(assets[0]?.id)
    const [kind, setKind] = useState<string>('reference')
    const [bbox, setBbox] = useState<[number, number, number, number] | null>(null)
    const [saving, setSaving] = useState(false)

    const containerRef = useRef<HTMLDivElement | null>(null)
    const dragStartRef = useRef<{ x: number; y: number } | null>(null)

    const getNormPoint = (e: React.PointerEvent): { x: number; y: number } | null => {
        const rect = containerRef.current?.getBoundingClientRect()
        if (!rect || rect.width === 0 || rect.height === 0) return null
        return {
            x: Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)),
            y: Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height)),
        }
    }

    const handlePointerDown = (e: React.PointerEvent) => {
        const pt = getNormPoint(e)
        if (!pt) return
        dragStartRef.current = pt
        setBbox([pt.x, pt.y, pt.x, pt.y])
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }

    const handlePointerMove = (e: React.PointerEvent) => {
        const start = dragStartRef.current
        if (!start) return
        const pt = getNormPoint(e)
        if (!pt) return
        setBbox([
            Math.min(start.x, pt.x),
            Math.min(start.y, pt.y),
            Math.max(start.x, pt.x),
            Math.max(start.y, pt.y),
        ])
    }

    const handlePointerUp = () => {
        dragStartRef.current = null
    }

    const handleSubmit = async () => {
        if (!page) return
        const assetId = targetAssetId || assets[0]?.id
        if (!assetId) {
            Toast.warning(t('episode:crop.toastNoAsset'))
            return
        }
        if (!bbox || bbox[2] - bbox[0] < 0.02 || bbox[3] - bbox[1] < 0.02) {
            Toast.warning(t('episode:crop.toastNoBox'))
            return
        }
        setSaving(true)
        try {
            await assetImageService.cropFromPage(assetId, {
                episode_id: episodeId,
                page_index: page.page_index,
                bbox,
                kind,
            })
            Toast.success(t('episode:crop.toastSuccess'))
            setBbox(null)
            onCropped()
            onClose()
        } catch {
            Toast.error(t('episode:crop.toastError'))
        } finally {
            setSaving(false)
        }
    }

    return (
        <Modal
            title={page ? t('episode:crop.titlePage', { number: page.page_index + 1 }) : t('episode:crop.title')}
            visible={visible}
            onCancel={onClose}
            width={820}
            footer={
                <div className="flex items-center justify-between">
                    <div className="text-[12px] text-[var(--text-muted)]">
                        {bbox
                            ? t('episode:crop.selected', { x1: (bbox[0] * 100).toFixed(0), x2: (bbox[2] * 100).toFixed(0), y1: (bbox[1] * 100).toFixed(0), y2: (bbox[3] * 100).toFixed(0) })
                            : t('episode:crop.hint')}
                    </div>
                    <div className="flex gap-2">
                        <Button theme="light" onClick={onClose}>{t('common:action.cancel')}</Button>
                        <Button theme="solid" loading={saving} onClick={handleSubmit}>
                            {t('episode:crop.submit')}
                        </Button>
                    </div>
                </div>
            }
        >
            {page && (
                <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mf-well p-3">
                        <div className="md:col-span-2">
                            <label className="mf-label mb-1">{t('episode:crop.target')}</label>
                            <Select
                                filter
                                style={{ width: '100%' }}
                                value={targetAssetId || assets[0]?.id}
                                onChange={(v) => setTargetAssetId(String(v))}
                                placeholder={t('episode:crop.targetPlaceholder')}
                            >
                                {assets.map((a) => (
                                    <Select.Option key={a.id} value={a.id}>
                                        [{a.type}] {a.name}
                                    </Select.Option>
                                ))}
                            </Select>
                        </div>
                        <div>
                            <label className="mf-label mb-1">{t('episode:crop.kind')}</label>
                            <Select style={{ width: '100%' }} value={kind} onChange={(v) => setKind(String(v))}>
                                <Select.Option value="reference">{t('episode:crop.kindReference')}</Select.Option>
                                <Select.Option value="turnaround">{t('episode:crop.kindTurnaround')}</Select.Option>
                                <Select.Option value="thumbnail">{t('episode:crop.kindThumbnail')}</Select.Option>
                            </Select>
                        </div>
                    </div>

                    <div className="flex justify-center mf-canvas-grid rounded-lg p-3 max-h-[60vh] overflow-y-auto">
                        <div
                            ref={containerRef}
                            onPointerDown={handlePointerDown}
                            onPointerMove={handlePointerMove}
                            onPointerUp={handlePointerUp}
                            className="relative inline-block cursor-crosshair select-none max-w-full"
                        >
                            <img
                                src={storageFileUrl(page.image_path)}
                                alt={t('episode:crop.pageAlt', { number: page.page_index + 1 })}
                                className="max-h-[54vh] w-auto block rounded-[4px] pointer-events-none"
                            />
                            {bbox && (
                                <div
                                    className="absolute border-2 border-[var(--accent)] bg-[var(--accent-soft)] pointer-events-none"
                                    style={{
                                        left: `${bbox[0] * 100}%`,
                                        top: `${bbox[1] * 100}%`,
                                        width: `${(bbox[2] - bbox[0]) * 100}%`,
                                        height: `${(bbox[3] - bbox[1]) * 100}%`,
                                    }}
                                >
                                    <span className="absolute -top-5 left-0 px-1.5 py-0.5 rounded bg-[var(--accent)] text-[var(--accent-ink)] text-[12px] font-medium">
                                        {t('episode:crop.boxLabel')}
                                    </span>
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}
        </Modal>
    )
}
