import { useState, useRef, useEffect, useCallback } from 'react'
import { Trans, useTranslation } from 'react-i18next'
import { Button, Input, TextArea, Slider, Toast } from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { storageFileUrl } from '@/services/project'
import type { BubbleCustomBox, BubbleLayoutItem, ComposedPage, GenerationRun, Storyboard } from '@/services/project'
import ResizableInspector from './ResizableInspector'
import {
    IconZoomIn,
    IconZoomOut,
    IconFit,
    IconSliders,
    IconLayers,
    IconHistory,
    IconDownload,
    IconSidebarToggle,
} from './StudioIcons'

interface Props {
    episodeId: string
    pages: ComposedPage[]
    storyboard: Storyboard | null
    runs?: GenerationRun[]
    writingMode: 'horizontal' | 'vertical'
    onWritingModeChange: (mode: 'horizontal' | 'vertical') => void
    onApplyAndRecompose: (nextStoryboard: Storyboard, mode: 'horizontal' | 'vertical') => Promise<void>
    recomposing: boolean
    onDirtyChange?: (dirty: boolean) => void
}

const BUBBLE_STYLES = [
    { value: 'speech', labelKey: 'bubbleStyle.speech' },
    { value: 'offscreen', labelKey: 'bubbleStyle.offscreen' },
    { value: 'shout', labelKey: 'bubbleStyle.shout' },
    { value: 'thought', labelKey: 'bubbleStyle.thought' },
    { value: 'whisper', labelKey: 'bubbleStyle.whisper' },
    { value: 'narration', labelKey: 'bubbleStyle.narration' },
    { value: 'sfx', labelKey: 'bubbleStyle.sfx' },
] as const

const TAIL_OPTIONS = [
    { value: 'center', labelKey: 'tail.center' },
    { value: 'top-left', labelKey: 'tail.topLeft' },
    { value: 'top-right', labelKey: 'tail.topRight' },
    { value: 'bottom-left', labelKey: 'tail.bottomLeft' },
    { value: 'bottom-right', labelKey: 'tail.bottomRight' },
    { value: 'left', labelKey: 'tail.left' },
    { value: 'right', labelKey: 'tail.right' },
] as const

type InspectorTab = 'props' | 'layers' | 'history'

export default function BubbleCanvasEditor({
    episodeId,
    pages,
    storyboard,
    runs = [],
    writingMode,
    onWritingModeChange,
    onApplyAndRecompose,
    recomposing,
    onDirtyChange,
}: Props) {
    const { t } = useTranslation('generate')
    const [activePageNo, setActivePageNo] = useState<number>(pages[0]?.page_number || 1)
    const [thumbRailOpen, setThumbRailOpen] = useState(
        () => !(typeof window !== 'undefined' && window.matchMedia('(max-width: 60rem)').matches),
    )
    const [showOverlay, setShowOverlay] = useState(true)
    const [inspectorTab, setInspectorTab] = useState<InspectorTab>('props')
    const [selectedKey, setSelectedKey] = useState<string | null>(null)
    const [zoom, setZoom] = useState<number>(0.88)
    const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 })
    const [spaceDown, setSpaceDown] = useState(false)

    const [localStoryboard, setLocalStoryboard] = useState(storyboard)
    const [dragOverrides, setDragOverrides] = useState<Record<string, { pageX: number; pageY: number }>>({})

    const sheetRef = useRef<HTMLDivElement | null>(null)
    const canvasRef = useRef<HTMLDivElement | null>(null)
    // Fit: the sheet's width against the canvas, so the whole page is in view on any screen
    const manualZoomRef = useRef(false)
    const fitToCanvas = useCallback(() => {
        const c = canvasRef.current
        const s = sheetRef.current
        if (!c || !s) return
        const z = Math.max(0.4, Math.min(1, Number(((c.clientWidth - 64) / Math.max(1, s.offsetWidth)).toFixed(2))))
        manualZoomRef.current = false
        setZoom(z)
        setPan({ x: 0, y: 0 })
    }, [])
    const panDragRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
    const bubbleDragRef = useRef<{
        key: string
        bubble: BubbleLayoutItem
        startClientX: number
        startClientY: number
        origPageX: number
        origPageY: number
    } | null>(null)

    useEffect(() => {
        if (storyboard) {
            setLocalStoryboard(storyboard)
            setDragOverrides({})
        }
    }, [storyboard])

    const dirty = localStoryboard !== storyboard || Object.keys(dragOverrides).length > 0
    useEffect(() => {
        onDirtyChange?.(dirty)
    }, [dirty, onDirtyChange])

    useEffect(() => {
        fitToCanvas()
        const el = canvasRef.current
        if (!el || typeof ResizeObserver === 'undefined') return
        const ro = new ResizeObserver(() => { if (!manualZoomRef.current) fitToCanvas() })
        ro.observe(el)
        return () => ro.disconnect()
    }, [fitToCanvas, pages.length])

    useEffect(() => {
        if (pages.length > 0 && !pages.some((p) => p.page_number === activePageNo)) {
            setActivePageNo(pages[0].page_number)
        }
    }, [pages, activePageNo])

    const handleSyncRecompose = useCallback(async () => {
        if (recomposing) return
        if (!localStoryboard) {
            Toast.warning(t('toast.storyboardMissing'))
            return
        }
        await onApplyAndRecompose(localStoryboard, writingMode)
    }, [localStoryboard, onApplyAndRecompose, recomposing, writingMode, t])

    // Keyboard shortcuts: +/- zoom, 0 fit, H toggle overlay, Space pan, Cmd/Ctrl+Enter sync
    useEffect(() => {
        const isTypingTarget = (el: EventTarget | null) => {
            if (!(el instanceof HTMLElement)) return false
            const tag = el.tagName.toLowerCase()
            return tag === 'input' || tag === 'textarea' || el.isContentEditable
        }
        const onKeyDown = (e: KeyboardEvent) => {
            if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
                e.preventDefault()
                handleSyncRecompose()
                return
            }
            if (isTypingTarget(e.target)) return
            if (e.code === 'Space') {
                e.preventDefault()
                setSpaceDown(true)
            } else if (e.key === '=' || e.key === '+') {
                e.preventDefault()
                manualZoomRef.current = true
                setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2))))
            } else if (e.key === '-') {
                e.preventDefault()
                manualZoomRef.current = true
                setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2))))
            } else if (e.key === '0') {
                e.preventDefault()
                fitToCanvas()
            } else if (e.key.toLowerCase() === 'h') {
                setShowOverlay((v) => !v)
            }
        }
        const onKeyUp = (e: KeyboardEvent) => {
            if (e.code === 'Space') setSpaceDown(false)
        }
        window.addEventListener('keydown', onKeyDown)
        window.addEventListener('keyup', onKeyUp)
        return () => {
            window.removeEventListener('keydown', onKeyDown)
            window.removeEventListener('keyup', onKeyUp)
        }
    }, [handleSyncRecompose, fitToCanvas])

    const currentPage = pages.find((p) => p.page_number === activePageNo) || pages[0]
    if (!currentPage) return null

    const panelBoxes = currentPage.panel_boxes || []
    const bubbleLayouts = currentPage.bubble_layouts || []
    const panelBoxById = new Map(panelBoxes.map((pb) => [pb.panel_id, pb]))

    const bubbleKey = (b: BubbleLayoutItem) => `${b.panel_id}::${b.dialogue_index}`
    const selectedBubble = bubbleLayouts.find((b) => bubbleKey(b) === selectedKey) || bubbleLayouts[0] || null

    const locateDialogueInDraft = (sb: Storyboard | null, panelId: string, dialogueIndex: number) => {
        if (!sb) return null
        for (let pIdx = 0; pIdx < sb.pages.length; pIdx++) {
            const page = sb.pages[pIdx]
            for (let panIdx = 0; panIdx < page.panels.length; panIdx++) {
                const panel = page.panels[panIdx]
                if (panel.panel_id === panelId && panel.dialogue[dialogueIndex]) {
                    return { pIdx, panIdx, dIdx: dialogueIndex, dialogue: panel.dialogue[dialogueIndex] }
                }
            }
        }
        return null
    }

    const updateDialogueField = (
        panelId: string,
        dialogueIndex: number,
        updater: (dlg: Storyboard['pages'][number]['panels'][number]['dialogue'][number]) => void,
    ) => {
        if (!localStoryboard) return
        const next = structuredClone(localStoryboard)
        const loc = locateDialogueInDraft(next, panelId, dialogueIndex)
        if (!loc) return
        updater(loc.dialogue)
        setLocalStoryboard(next)
    }

    // Canvas pan & wheel zoom
    const onCanvasWheel = (e: React.WheelEvent) => {
        if (e.ctrlKey || e.metaKey) {
            e.preventDefault()
            const delta = e.deltaY < 0 ? 0.1 : -0.1
            setZoom((z) => Math.max(0.4, Math.min(2.2, Number((z + delta).toFixed(2)))))
        }
    }

    const onCanvasPointerDown = (e: React.PointerEvent) => {
        if (spaceDown || e.button === 1 || e.target === e.currentTarget) {
            panDragRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
            ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
        }
    }

    const onCanvasPointerMove = (e: React.PointerEvent) => {
        if (!panDragRef.current) return
        setPan({
            x: panDragRef.current.origX + (e.clientX - panDragRef.current.startX),
            y: panDragRef.current.origY + (e.clientY - panDragRef.current.startY),
        })
    }

    const onCanvasPointerUp = () => {
        panDragRef.current = null
    }

    // Bubble drag inside paper sheet
    const handleBubbleDown = (e: React.PointerEvent, bubble: BubbleLayoutItem) => {
        if (spaceDown) return
        e.stopPropagation()
        const key = bubbleKey(bubble)
        setSelectedKey(key)
        setInspectorTab('props')
        const currentPos = dragOverrides[key] || { pageX: bubble.page_x_pct, pageY: bubble.page_y_pct }
        bubbleDragRef.current = {
            key,
            bubble,
            startClientX: e.clientX,
            startClientY: e.clientY,
            origPageX: currentPos.pageX,
            origPageY: currentPos.pageY,
        }
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }

    const handleBubbleMove = (e: React.PointerEvent) => {
        const st = bubbleDragRef.current
        const rect = sheetRef.current?.getBoundingClientRect()
        if (!st || !rect || rect.width === 0 || rect.height === 0) return

        const dxPct = (e.clientX - st.startClientX) / rect.width
        const dyPct = (e.clientY - st.startClientY) / rect.height
        const pb = panelBoxById.get(st.bubble.panel_id)

        let nextPageX = st.origPageX + dxPct
        let nextPageY = st.origPageY + dyPct

        if (pb) {
            nextPageX = Math.max(pb.x_pct, Math.min(pb.x_pct + pb.w_pct - st.bubble.page_w_pct, nextPageX))
            nextPageY = Math.max(pb.y_pct, Math.min(pb.y_pct + pb.h_pct - st.bubble.page_h_pct, nextPageY))
        } else {
            nextPageX = Math.max(0.01, Math.min(0.95 - st.bubble.page_w_pct, nextPageX))
            nextPageY = Math.max(0.01, Math.min(0.95 - st.bubble.page_h_pct, nextPageY))
        }
        setDragOverrides((prev) => ({ ...prev, [st.key]: { pageX: nextPageX, pageY: nextPageY } }))
    }

    const handleBubbleUp = () => {
        const st = bubbleDragRef.current
        if (!st) return
        bubbleDragRef.current = null
        const pos = dragOverrides[st.key]
        const pb = panelBoxById.get(st.bubble.panel_id)
        if (!pos || !pb || pb.w_pct <= 0 || pb.h_pct <= 0) return

        const relX = Math.max(0, Math.min(0.95, (pos.pageX - pb.x_pct) / pb.w_pct))
        const relY = Math.max(0, Math.min(0.95, (pos.pageY - pb.y_pct) / pb.h_pct))

        updateDialogueField(st.bubble.panel_id, st.bubble.dialogue_index, (dlg) => {
            const prevBox: BubbleCustomBox = dlg.custom_box || {}
            dlg.custom_box = {
                ...prevBox,
                x_pct: Number(relX.toFixed(4)),
                y_pct: Number(relY.toFixed(4)),
            }
        })
    }

    const selectedDraftLoc = selectedBubble
        ? locateDialogueInDraft(localStoryboard, selectedBubble.panel_id, selectedBubble.dialogue_index)
        : null

    const stageLabels: Record<string, string> = {
        script: t('stage.script'),
        render: t('stage.render'),
        layout: t('stage.layout'),
        writeback: t('stage.writeback'),
        novel_adapt: t('stage.novelAdapt'),
    }
    const statusLabels: Record<string, string> = {
        queued: t('runStatus.queued'),
        running: t('runStatus.running'),
        succeeded: t('runStatus.succeeded'),
        failed: t('runStatus.failed'),
    }
    const toolBtn =
        'w-8 h-8 shrink-0 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
    const segBtn = (on: boolean) =>
        `h-8 px-2.5 rounded-[4px] border-0 cursor-pointer flex items-center gap-1.5 text-[13px] whitespace-nowrap shrink-0 transition-colors ${
            on ? 'bg-[var(--bg-panel)] text-[var(--text-primary)] font-semibold shadow-[var(--shadow-control)]' : 'bg-transparent text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
        }`
    const hairline = <span aria-hidden="true" className="h-4 w-px mx-1 shrink-0" style={{ backgroundColor: 'var(--border)' }} />
    const stamp = 'px-2 py-0.5 rounded-[3px] bg-[var(--paper)] text-[var(--paper-ink)] text-[12px] shadow-[var(--shadow-sheet)]'

    return (
        <div className="flex-1 min-h-0 flex max-[60rem]:flex-col overflow-hidden">
            {/* LEFT RAIL: Collapsible Page Thumbnails */}
            {thumbRailOpen ? (
                <aside
                    className="w-[184px] shrink-0 border-r flex flex-col min-h-0 select-none bg-[var(--bg-panel)] border-[var(--border)]"
                >
                    <div
                        className="h-10 px-3 border-b flex items-center justify-between gap-2 shrink-0 border-[var(--border)]"
                    >
                        <span className="text-[13px] font-semibold flex items-baseline gap-1.5 text-[var(--text-primary)]">
                            <Trans ns="generate" i18nKey="canvas.pages" count={pages.length} components={{ count: <span className="mf-num font-normal text-[var(--text-muted)]" /> }} />
                        </span>
                        <button
                            type="button"
                            title={t('canvas.collapsePageRail')}
                            aria-label={t('canvas.collapsePageRail')}
                            onClick={() => setThumbRailOpen(false)}
                            className="w-7 h-7 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors text-[var(--text-secondary)]"
                        >
                            <IconSidebarToggle size={13} />
                        </button>
                    </div>
                    <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
                        {pages.map((p) => {
                            const active = p.page_number === currentPage.page_number
                            const panelCount = p.panel_boxes?.length ?? 0
                            return (
                                <button
                                    key={p.page_number}
                                    type="button"
                                    aria-pressed={active}
                                    onClick={() => {
                                        setActivePageNo(p.page_number)
                                        setSelectedKey(null)
                                        setPan({ x: 0, y: 0 })
                                    }}
                                    className="block w-full text-left bg-transparent border-0 p-0 cursor-pointer group"
                                >
                                    <div
                                        className="mf-paper-sheet rounded-[4px] overflow-hidden"
                                        style={{ outline: active ? '2px solid var(--accent)' : '2px solid transparent', outlineOffset: 2 }}
                                    >
                                        <img
                                            src={storageFileUrl(p.image_path)}
                                            alt={t('page.number', { number: p.page_number })}
                                            className="w-full aspect-[210/297] object-cover block"
                                        />
                                    </div>
                                    <div className="mt-1.5 flex items-center justify-between gap-2 px-0.5 text-[12px]">
                                        <span
                                            className="mf-num"
                                            style={{ color: active ? 'var(--text-primary)' : 'var(--text-secondary)', fontWeight: active ? 600 : 400 }}
                                        >
                                            P{String(p.page_number).padStart(2, '0')}
                                        </span>
                                        <span className="mf-num truncate" style={{ color: 'var(--text-muted)' }}>
                                            {t('page.panelCount', { count: panelCount })}
                                        </span>
                                    </div>
                                </button>
                            )
                        })}
                    </div>
                </aside>
            ) : (
                <div
                    className="w-10 shrink-0 border-r flex flex-col items-center py-2.5 gap-2 bg-[var(--bg-panel)] border-[var(--border)]"
                >
                    <button
                        type="button"
                        title={t('canvas.expandPageRail')}
                        aria-label={t('canvas.expandPageRail')}
                        onClick={() => setThumbRailOpen(true)}
                        className="w-7 h-7 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors text-[var(--text-secondary)]"
                    >
                        <IconSidebarToggle size={14} />
                    </button>
                </div>
            )}

            {/* CENTER CANVAS (flat canvas colour, paper sheet on top) */}
            <div
                ref={canvasRef}
                onWheel={onCanvasWheel}
                onPointerDown={onCanvasPointerDown}
                onPointerMove={onCanvasPointerMove}
                onPointerUp={onCanvasPointerUp}
                className={`flex-1 min-w-0 min-h-0 relative overflow-hidden mf-canvas-grid flex items-center justify-center select-none ${
                    spaceDown ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                }`}
            >
                {/* Page facts, top left */}
                <div className="absolute top-3 left-3.5 z-10 flex items-center gap-2">
                    <span className={`${stamp} font-semibold mf-num`}>{t('page.number', { number: currentPage.page_number })}</span>
                    <span className={stamp}>{t(writingMode === 'vertical' ? 'writingMode.verticalManga' : 'writingMode.horizontal')}</span>
                    <span className={`${stamp} mf-num`}>2480 × 3508</span>
                </div>

                {/* Paper Manuscript Sheet */}
                <div
                    style={{
                        transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
                        transformOrigin: 'center center',
                        transition: panDragRef.current ? 'none' : 'transform 0.08s ease-out',
                    }}
                >
                    <div
                        ref={sheetRef}
                        className="relative mf-paper-sheet rounded-[4px] overflow-hidden"
                        style={{ width: 540 }}
                    >
                        <img
                            src={storageFileUrl(currentPage.image_path)}
                            alt={t('canvas.pageArtAlt', { number: currentPage.page_number })}
                            className="w-full block pointer-events-none"
                        />

                        {showOverlay && (
                            <div className="absolute inset-0">
                                {panelBoxes.map((pb) => (
                                    <div
                                        key={pb.panel_id}
                                        className="absolute border border-[var(--paper-ink)]/15 pointer-events-none"
                                        style={{
                                            left: `${pb.x_pct * 100}%`,
                                            top: `${pb.y_pct * 100}%`,
                                            width: `${pb.w_pct * 100}%`,
                                            height: `${pb.h_pct * 100}%`,
                                        }}
                                    >
                                        <span className="absolute bottom-1 right-1 rounded-[2px] px-1 py-0.5 text-[12px] bg-[var(--paper)] text-[var(--paper-ink)]">
                                            {pb.panel_id}
                                        </span>
                                    </div>
                                ))}

                                {bubbleLayouts.map((b) => {
                                    const key = bubbleKey(b)
                                    const isSel = selectedBubble ? bubbleKey(selectedBubble) === key : false
                                    const pos = dragOverrides[key] || { pageX: b.page_x_pct, pageY: b.page_y_pct }
                                    return (
                                        <div
                                            key={key}
                                            onPointerDown={(e) => handleBubbleDown(e, b)}
                                            onPointerMove={handleBubbleMove}
                                            onPointerUp={handleBubbleUp}
                                            title={t('canvas.dragBubble')}
                                            className={`absolute rounded-[3px] cursor-grab active:cursor-grabbing transition-colors ${
                                                isSel
                                                    ? 'border-[1.5px] border-[var(--accent)] bg-[var(--accent-subtle)]'
                                                    : 'border border-dashed border-[var(--paper-ink)]/45 hover:border-[var(--accent)] hover:bg-[var(--accent-subtle)]'
                                            }`}
                                            style={{
                                                left: `${pos.pageX * 100}%`,
                                                top: `${pos.pageY * 100}%`,
                                                width: `${Math.max(5, b.page_w_pct * 100)}%`,
                                                height: `${Math.max(4, b.page_h_pct * 100)}%`,
                                            }}
                                        >
                                            {isSel && (
                                                <span className="absolute -top-5 left-0 flex items-baseline gap-1.5 px-1.5 py-[2px] rounded-[2px] bg-[var(--accent)] text-[var(--accent-ink)] text-[12px] whitespace-nowrap pointer-events-none">
                                                    <span>{t('panel', { id: b.panel_id })}</span>
                                                    <span>{t('bubble', { index: b.dialogue_index + 1 })}</span>
                                                    {b.speaker && <span>{b.speaker}</span>}
                                                </span>
                                            )}
                                        </div>
                                    )
                                })}
                            </div>
                        )}
                    </div>
                </div>

                {/* FLOATING CANVAS TOOLBAR (Bottom Center) */}
                <div
                    role="toolbar"
                    aria-label={t('canvas.toolbarAria')}
                    className="absolute bottom-4 left-1/2 -translate-x-1/2 z-20 flex items-center gap-1 h-10 px-2 rounded-lg border whitespace-nowrap max-w-[calc(100%-24px)] overflow-x-auto bg-[var(--bg-panel)] border-[var(--border)] shadow-[var(--shadow-pop)] max-[60rem]:h-auto max-[60rem]:flex-wrap max-[60rem]:justify-center max-[60rem]:whitespace-normal max-[60rem]:py-1"
                >
                    <div className="flex items-center gap-0.5 shrink-0">
                        <button
                            type="button"
                            title={t('canvas.zoomOutTitle')}
                            aria-label={t('canvas.zoomOut')}
                            onClick={() => { manualZoomRef.current = true; setZoom((z) => Math.max(0.4, Number((z - 0.15).toFixed(2)))) }}
                            className={toolBtn}
                        >
                            <IconZoomOut size={14} />
                        </button>
                        <span className="w-11 shrink-0 text-center text-[13px] mf-num text-[var(--text-primary)]">
                            {Math.round(zoom * 100)}%
                        </span>
                        <button
                            type="button"
                            title={t('canvas.zoomInTitle')}
                            aria-label={t('canvas.zoomIn')}
                            onClick={() => { manualZoomRef.current = true; setZoom((z) => Math.min(2.2, Number((z + 0.15).toFixed(2)))) }}
                            className={toolBtn}
                        >
                            <IconZoomIn size={14} />
                        </button>
                        <button
                            type="button"
                            title={t('canvas.fitTitle')}
                            aria-label={t('canvas.fit')}
                            onClick={fitToCanvas}
                            className={toolBtn}
                        >
                            <IconFit size={14} />
                        </button>
                    </div>

                    {hairline}

                    {/* Writing mode + overlay, segmented */}
                    <div
                        role="group"
                        aria-label={t('canvas.writingModeGroupAria')}
                        className="flex shrink-0 rounded-md bg-[var(--bg-elevated)] p-0.5"
                    >
                        {(['vertical', 'horizontal'] as const).map((m) => (
                            <button
                                key={m}
                                type="button"
                                aria-pressed={writingMode === m}
                                onClick={() => onWritingModeChange(m)}
                                className={segBtn(writingMode === m)}
                            >
                                {t(m === 'vertical' ? 'writingMode.vertical' : 'writingMode.horizontal')}
                            </button>
                        ))}
                        <button
                            type="button"
                            title={t('canvas.overlayTitle')}
                            aria-pressed={showOverlay}
                            onClick={() => setShowOverlay((v) => !v)}
                            className={segBtn(showOverlay)}
                        >
                            {t('canvas.overlay')}
                        </button>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 max-[60rem]:basis-full max-[60rem]:justify-center">
                        {hairline}

                        <Button
                            size="small"
                            theme="solid"
                            className="shrink-0 whitespace-nowrap"
                            loading={recomposing}
                            onClick={handleSyncRecompose}
                        >
                            <span className="inline-flex items-center gap-1.5">
                                {t('canvas.applyRecompose')}
                                <span className="mf-num text-[12px] px-1 rounded-[3px] bg-[var(--scrim)]" style={{ color: 'var(--accent-ink)' }}>⌘↵</span>
                            </span>
                        </Button>

                        {hairline}

                        {([
                            { fmt: 'pdf', label: 'PDF' },
                            { fmt: 'cbz', label: 'CBZ' },
                            { fmt: 'webtoon', label: t('export.webtoon') },
                        ] as const).map(({ fmt, label }) => (
                            <button
                                key={fmt}
                                type="button"
                                onClick={() =>
                                    window.open(`/api/v1/generation/episodes/${episodeId}/export?format=${fmt}`, '_blank')
                                }
                                className="h-8 px-2 shrink-0 rounded-md border-0 bg-transparent hover:bg-[var(--bg-hover)] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer flex items-center gap-1 whitespace-nowrap transition-colors"
                            >
                                <IconDownload size={14} />
                                {label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>

            {/* RIGHT COLLAPSIBLE RESIZABLE INSPECTOR (Properties / Layers / History) */}
            <ResizableInspector
                title={t('inspector.title')}
                headerExtra={
                    <span role="status" className="mf-num text-[12px] text-[var(--text-muted)]">
                        {t('inspector.bubbleCount', { count: bubbleLayouts.length })}
                    </span>
                }
            >
                <div className="space-y-4">
                    {/* 3-tab switch */}
                    <div
                        role="tablist"
                        aria-label={t('inspector.tabsAria')}
                        className="grid grid-cols-3 rounded-md bg-[var(--bg-elevated)] p-0.5"
                    >
                        {[
                            { key: 'props' as const, label: t('inspector.tab.props'), icon: IconSliders },
                            { key: 'layers' as const, label: t('inspector.tab.layers'), icon: IconLayers },
                            { key: 'history' as const, label: t('inspector.tab.history'), icon: IconHistory },
                        ].map((tab) => {
                            const Icon = tab.icon
                            const active = inspectorTab === tab.key
                            return (
                                <button
                                    key={tab.key}
                                    type="button"
                                    role="tab"
                                    aria-selected={active}
                                    onClick={() => setInspectorTab(tab.key)}
                                    className={segBtn(active)}
                                >
                                    <Icon size={13} />
                                    {tab.label}
                                </button>
                            )
                        })}
                    </div>

                    {inspectorTab === 'props' && (
                        <>
                            {bubbleLayouts.length === 0 ? (
                                <div className="text-[13px] py-6 text-center text-[var(--text-muted)]">
                                    {t('inspector.noBubbles')}
                                </div>
                            ) : selectedBubble && selectedDraftLoc ? (
                                <div className="space-y-3.5 text-[13px]">
                                    <div className="flex items-center justify-between gap-2 pb-2 border-b border-[var(--border-subtle)]">
                                        <span className="flex items-baseline gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                                            <span>{t('panel', { id: selectedBubble.panel_id })}</span>
                                            <span className="text-[var(--text-secondary)] font-normal">{t('bubble', { index: selectedBubble.dialogue_index + 1 })}</span>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const k = bubbleKey(selectedBubble)
                                                setDragOverrides((prev) => {
                                                    const copy = { ...prev }
                                                    delete copy[k]
                                                    return copy
                                                })
                                                updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                    if (dlg.custom_box) {
                                                        delete dlg.custom_box.x_pct
                                                        delete dlg.custom_box.y_pct
                                                    }
                                                })
                                            }}
                                            className="text-[13px] h-7 px-1.5 rounded-md bg-transparent border-0 cursor-pointer hover:bg-[var(--bg-hover)] text-[var(--text-secondary)] transition-colors"
                                        >
                                            {t('inspector.resetPosition')}
                                        </button>
                                    </div>

                                    <div className="space-y-1">
                                        <label className="block mf-label">
                                            {t('inspector.speaker')}
                                        </label>
                                        <Input
                                            size="small"
                                            value={selectedDraftLoc.dialogue.speaker}
                                            onChange={(val) =>
                                                updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                    dlg.speaker = val
                                                })
                                            }
                                        />
                                    </div>

                                    <div className="space-y-1">
                                        <label className="block mf-label">
                                            {t('inspector.dialogueText')}
                                        </label>
                                        <TextArea
                                            rows={3}
                                            value={selectedDraftLoc.dialogue.text}
                                            onChange={(val) =>
                                                updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                    dlg.text = val
                                                })
                                            }
                                        />
                                    </div>

                                    <div className="grid grid-cols-2 gap-2.5">
                                        <div className="space-y-1">
                                            <label className="block mf-label">
                                                {t('inspector.bubbleStyle')}
                                            </label>
                                            <Select
                                                size="small"
                                                style={{ width: '100%' }}
                                                value={selectedDraftLoc.dialogue.custom_box?.style || selectedDraftLoc.dialogue.type || 'speech'}
                                                onChange={(v) =>
                                                    updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                        const st = String(v || 'speech')
                                                        dlg.type = st
                                                        dlg.custom_box = { ...(dlg.custom_box || {}), style: st }
                                                    })
                                                }
                                            >
                                                {BUBBLE_STYLES.map((opt) => (
                                                    <Select.Option key={opt.value} value={opt.value}>
                                                        {t(opt.labelKey)}
                                                    </Select.Option>
                                                ))}
                                            </Select>
                                        </div>
                                        <div className="space-y-1">
                                            <label className="block mf-label">
                                                {t((selectedDraftLoc.dialogue.custom_box?.style || selectedDraftLoc.dialogue.type) === 'offscreen' ? 'inspector.bubblePosition' : 'inspector.tailDirection')}
                                            </label>
                                            <Select
                                                size="small"
                                                style={{ width: '100%' }}
                                                value={
                                                    selectedDraftLoc.dialogue.custom_box?.tail_dir ||
                                                    selectedDraftLoc.dialogue.speaker_position ||
                                                    'center'
                                                }
                                                onChange={(v) =>
                                                    updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                        const dir = String(v || 'center')
                                                        dlg.speaker_position = dir
                                                        dlg.custom_box = { ...(dlg.custom_box || {}), tail_dir: dir }
                                                    })
                                                }
                                            >
                                                {TAIL_OPTIONS.map((opt) => (
                                                    <Select.Option key={opt.value} value={opt.value}>
                                                        {t(opt.labelKey)}
                                                    </Select.Option>
                                                ))}
                                            </Select>
                                        </div>
                                    </div>

                                    <div className="space-y-1 pt-1">
                                        <div className="flex items-center justify-between mf-label">
                                            <span>{t('inspector.fontScale')}</span>
                                            <span className="mf-num text-[var(--text-primary)]">
                                                {((selectedDraftLoc.dialogue.custom_box?.font_scale ?? 1) * 100).toFixed(0)}%
                                            </span>
                                        </div>
                                        <Slider
                                            min={0.7}
                                            max={1.55}
                                            step={0.05}
                                            value={selectedDraftLoc.dialogue.custom_box?.font_scale ?? 1}
                                            onChange={(v) =>
                                                updateDialogueField(selectedBubble.panel_id, selectedBubble.dialogue_index, (dlg) => {
                                                    dlg.custom_box = { ...(dlg.custom_box || {}), font_scale: Number(v) }
                                                })
                                            }
                                        />
                                    </div>

                                    <div className="pt-2.5 border-t grid grid-cols-2 gap-2 text-[12px] border-[var(--border-subtle)] text-[var(--text-secondary)]">
                                        <div className="mf-num">
                                            X: {((selectedDraftLoc.dialogue.custom_box?.x_pct ?? selectedBubble.x_pct) * 100).toFixed(1)}%
                                        </div>
                                        <div className="mf-num">
                                            Y: {((selectedDraftLoc.dialogue.custom_box?.y_pct ?? selectedBubble.y_pct) * 100).toFixed(1)}%
                                        </div>
                                    </div>
                                </div>
                            ) : null}
                        </>
                    )}

                    {inspectorTab === 'layers' && (
                        <div className="space-y-2">
                            {panelBoxes.map((pb) => {
                                const pbBubbles = bubbleLayouts.filter((b) => b.panel_id === pb.panel_id)
                                return (
                                    <div key={pb.panel_id} className="space-y-0.5">
                                        <div className="px-2 py-1 text-[12px] flex items-center justify-between text-[var(--text-secondary)]">
                                            <span className="font-semibold">{t('panel', { id: pb.panel_id })}</span>
                                            <span className="mf-num text-[var(--text-muted)]">{pbBubbles.length}</span>
                                        </div>
                                        {pbBubbles.map((b) => {
                                            const k = bubbleKey(b)
                                            const active = selectedBubble ? bubbleKey(selectedBubble) === k : false
                                            return (
                                                <button
                                                    key={k}
                                                    type="button"
                                                    aria-pressed={active}
                                                    onClick={() => {
                                                        setSelectedKey(k)
                                                        setInspectorTab('props')
                                                    }}
                                                    className="w-full text-left px-2.5 h-8 rounded-md border-0 cursor-pointer transition-colors flex items-center justify-between gap-2 hover:bg-[var(--bg-hover)]"
                                                    style={{
                                                        backgroundColor: active ? 'var(--accent-subtle)' : undefined,
                                                        color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                                                    }}
                                                >
                                                    <span className="truncate text-[13px]">
                                                        {b.speaker ? `${b.speaker}: ` : ''}
                                                        {b.text}
                                                    </span>
                                                    <span className="text-[12px] shrink-0 text-[var(--text-muted)]">
                                                        {b.style}
                                                    </span>
                                                </button>
                                            )
                                        })}
                                    </div>
                                )
                            })}
                        </div>
                    )}

                    {inspectorTab === 'history' && (
                        <div className="space-y-1.5">
                            {runs.length === 0 ? (
                                <div className="text-[13px] py-6 text-center text-[var(--text-muted)]">
                                    {t('inspector.noRuns')}
                                </div>
                            ) : (
                                runs.slice(0, 14).map((r) => (
                                    <div
                                        key={r.id}
                                        className="px-2.5 py-2 mf-well text-[13px] space-y-0.5"
                                    >
                                        <div className="flex items-center justify-between gap-2">
                                            <span className="font-semibold text-[var(--text-primary)]">
                                                {stageLabels[r.stage] || r.stage}
                                            </span>
                                            <span
                                                className="text-[12px]"
                                                style={{
                                                    color:
                                                        r.status === 'succeeded'
                                                            ? 'var(--status-ok)'
                                                            : r.status === 'failed'
                                                              ? 'var(--status-danger)'
                                                              : 'var(--status-warn)',
                                                }}
                                            >
                                                {statusLabels[r.status] || r.status}
                                            </span>
                                        </div>
                                        {r.commit_message && (
                                            <div className="text-[12px] truncate text-[var(--text-secondary)]">
                                                {r.commit_message}
                                            </div>
                                        )}
                                        {r.created_at && (
                                            <div className="mf-num text-[12px] text-[var(--text-muted)]">
                                                {r.created_at.slice(0, 19).replace('T', ' ')}
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    )}
                </div>
            </ResizableInspector>
        </div>
    )
}
