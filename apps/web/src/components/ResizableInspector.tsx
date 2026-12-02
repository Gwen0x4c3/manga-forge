import { useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useAppStore } from '@/stores/app'
import { IconInspectorToggle } from './StudioIcons'

interface Props {
    title: string
    subtitle?: string
    headerExtra?: ReactNode
    children: ReactNode
}

export default function ResizableInspector({ title, subtitle, headerExtra, children }: Props) {
    const { t } = useTranslation('episode')
    const { inspectorOpen, inspectorWidth, toggleInspector, setInspectorWidth } = useAppStore()
    // Below 60rem the canvas needs the full width: the pane starts closed until the user opens it.
    const [narrowClosed, setNarrowClosed] = useState(
        () => typeof window !== 'undefined' && window.matchMedia('(max-width: 60rem)').matches,
    )
    const isOpen = inspectorOpen && !narrowClosed
    const onToggle = () => {
        if (narrowClosed) setNarrowClosed(false)
        else toggleInspector()
    }
    const dragRef = useRef<{ startX: number; startW: number } | null>(null)

    const onResizeDown = (e: React.PointerEvent) => {
        e.preventDefault()
        dragRef.current = { startX: e.clientX, startW: inspectorWidth }
        ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
    }

    const onResizeMove = (e: React.PointerEvent) => {
        if (!dragRef.current) return
        const delta = dragRef.current.startX - e.clientX
        setInspectorWidth(dragRef.current.startW + delta)
    }

    const onResizeUp = () => {
        dragRef.current = null
    }

    if (!isOpen) {
        return (
            <>
            <div
                className="w-10 shrink-0 border-l flex flex-col items-center py-2.5 gap-2 bg-[var(--bg-panel)] border-[var(--border)] max-[60rem]:w-full max-[60rem]:flex-row max-[60rem]:justify-center max-[60rem]:border-l-0 max-[60rem]:border-t max-[60rem]:py-1.5"
            >
                <button
                    type="button"
                    title={t('inspectorPane.expand', { title })}
                    onClick={onToggle}
                    className="w-7 h-7 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors text-[var(--text-secondary)]"
                >
                    <IconInspectorToggle size={15} />
                </button>
                <span
                    className="text-[12px] font-medium select-none [writing-mode:vertical-rl] max-[60rem]:[writing-mode:horizontal-tb]"
                    style={{ color: 'var(--text-muted)' }}
                >
                    {title}
                </span>
            </div>
            {/* The pane stays mounted while closed, so nothing in it loses state */}
            <div hidden>{children}</div>
            </>
        )
    }

    return (
        <aside
            className="shrink-0 border-l flex flex-col relative h-full min-h-0 bg-[var(--bg-panel)] border-[var(--border)] max-[60rem]:w-full! max-[60rem]:shrink max-[60rem]:h-auto max-[60rem]:min-h-0 max-[60rem]:border-l-0 max-[60rem]:border-t max-[60rem]:max-h-[45%]"
            style={{
                width: inspectorWidth,
            }}
        >
            {/* Left Drag Resize Handle */}
            <div
                onPointerDown={onResizeDown}
                onPointerMove={onResizeMove}
                onPointerUp={onResizeUp}
                title={t('inspectorPane.resize')}
                className="absolute top-0 bottom-0 -left-1 w-2 cursor-col-resize z-20 group max-[60rem]:hidden"
            >
                <div className="w-[2px] h-full mx-auto bg-transparent group-hover:bg-[var(--accent)] transition-colors" />
            </div>

            {/* Inspector Header */}
            <div
                className="h-10 px-3.5 border-b flex items-center justify-between gap-2 shrink-0 border-[var(--border)]"
            >
                <div className="min-w-0 flex items-center gap-2">
                    <span className="text-[13px] font-semibold truncate text-[var(--text-primary)]">
                        {title}
                    </span>
                    {subtitle && (
                        <span className="text-[12px] truncate" style={{ color: 'var(--text-muted)' }}>
                            {subtitle}
                        </span>
                    )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    {headerExtra}
                    <button
                        type="button"
                        title={t('inspectorPane.collapse')}
                        onClick={onToggle}
                        className="w-7 h-7 rounded-md flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors text-[var(--text-secondary)]"
                    >
                        <IconInspectorToggle size={14} />
                    </button>
                </div>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 min-h-0 overflow-y-auto p-3.5">{children}</div>
        </aside>
    )
}
