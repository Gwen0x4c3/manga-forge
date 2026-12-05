import { useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link } from 'react-router-dom'
import { Button, Input, Toast } from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { useTranslation } from 'react-i18next'
import { assetService, storageFileUrl } from '@/services/project'
import type { StoryGraphCharacterNode, StoryGraphEdge } from '@/services/project'
import ResizableInspector from '@/components/ResizableInspector'
import { IconArrowRight, IconZoomIn, IconZoomOut, IconFit } from '@/components/StudioIcons'

interface Props {
    nodes: StoryGraphCharacterNode[]
    edges: StoryGraphEdge[]
    novelCharacters?: boolean
    sources?: Map<string, NovelCharacterSource[]>
    onStatusUpdated?: () => void
    /** The toolbar slot on the right of the view header; the filters are portalled into it. */
    toolbarSlot?: HTMLElement | null
}

export interface NovelCharacterSource {
    chapterId: string
    volumeTitle: string
    chapterTitle: string
    paragraphNumber: number
    href: string
}

type RoleLabelKey = 'role.protagonist' | 'role.main' | 'role.antagonist' | 'role.support'

const ROLE_LABEL_KEYS: Partial<Record<string, RoleLabelKey>> = {
    protagonist: 'role.protagonist',
    main: 'role.main',
    antagonist: 'role.antagonist',
    support: 'role.support',
}

type VitalLabelKey = 'vital.alive' | 'vital.injured' | 'vital.missing' | 'vital.sealed' | 'vital.deceased'

const VITAL_LABEL_KEYS: Partial<Record<string, VitalLabelKey>> = {
    alive: 'vital.alive',
    injured: 'vital.injured',
    missing: 'vital.missing',
    sealed: 'vital.sealed',
    deceased: 'vital.deceased',
}

const CANVAS_W = 1040
const CANVAS_H = 660
const CX = CANVAS_W / 2
const CY = CANVAS_H / 2

function SectionHead({ children }: { children: string }) {
    return (
        <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            {children}
        </div>
    )
}

/** A block of the inspector separated by hairlines. */
function Section({ children, last = false }: { children: React.ReactNode; last?: boolean }) {
    return (
        <div className={`space-y-2 py-3 ${last ? '' : 'border-b'}`} style={{ borderColor: 'var(--border-subtle)' }}>
            {children}
        </div>
    )
}

export default function CharacterGraph({ nodes, edges, novelCharacters, sources, onStatusUpdated, toolbarSlot }: Props) {
    const { t } = useTranslation(['storyAtlas', 'common'])
    const [search, setSearch] = useState('')
    const [roleFilter, setRoleFilter] = useState<string>('all')
    const [vitalFilter, setVitalFilter] = useState<string>('all')
    const [focusMode, setFocusMode] = useState(false)

    const [hoveredId, setHoveredId] = useState<string | null>(null)
    const [selectedNodeId, setSelectedNodeId] = useState<string | null>(nodes[0]?.id ?? null)
    const [selectedEdgeKey, setSelectedEdgeKey] = useState<string | null>(null)
    const [savingStatus, setSavingStatus] = useState(false)
    const [aliasEditor, setAliasEditor] = useState<{ id: string; text: string } | null>(null)
    const [savingAliases, setSavingAliases] = useState(false)

    // Interactive pan / zoom / draggable node offsets
    const [zoom, setZoom] = useState(1)
    const [pan, setPan] = useState({ x: 0, y: 0 })
    const [nodeOffsets, setNodeOffsets] = useState<Record<string, { x: number; y: number }>>({})

    const svgRef = useRef<SVGSVGElement | null>(null)
    const panRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null)
    const dragNodeRef = useRef<{ id: string; startX: number; startY: number; origX: number; origY: number } | null>(null)

    const nodeById = useMemo(() => new Map(nodes.map((n) => [n.id, n])), [nodes])

    const filteredNodes = useMemo(() => {
        const q = search.trim().toLowerCase()
        return nodes.filter((n) => {
            if (roleFilter !== 'all' && n.role !== roleFilter) return false
            if (vitalFilter !== 'all' && (n.vital_status || 'alive') !== vitalFilter) return false
            if (q) {
                const hay = [n.name, ...n.aliases, n.description].join(' ').toLowerCase()
                if (!hay.includes(q)) return false
            }
            return true
        })
    }, [nodes, search, roleFilter, vitalFilter])

    const visibleIdSet = useMemo(() => new Set(filteredNodes.map((n) => n.id)), [filteredNodes])

    const visibleEdges = useMemo(
        () => edges.filter((e) => visibleIdSet.has(e.source) && visibleIdSet.has(e.target)),
        [edges, visibleIdSet],
    )

    // Base deterministic dual-ring layout
    const basePositions = useMemo(() => {
        const pos = new Map<string, { x: number; y: number; r: number }>()
        const n = filteredNodes.length
        if (n === 0) return pos
        const occurrenceCount = (node: StoryGraphCharacterNode) => novelCharacters
            ? sources?.get(node.id)?.length || 1
            : node.appearances || 1
        const maxApp = Math.max(...filteredNodes.map(occurrenceCount), 1)
        const innerCount = Math.min(n, Math.max(3, Math.min(6, Math.ceil(n * 0.38))))

        filteredNodes.forEach((node, idx) => {
            const ratio = occurrenceCount(node) / maxApp
            const r = Math.round(24 + ratio * 15)
            if (n === 1) {
                pos.set(node.id, { x: CX, y: CY, r: 38 })
                return
            }
            if (idx < innerCount) {
                const angle = (idx / innerCount) * Math.PI * 2 - Math.PI / 2
                const rad = innerCount <= 3 ? 130 : 155
                pos.set(node.id, {
                    x: CX + Math.cos(angle) * rad * 1.22,
                    y: CY + Math.sin(angle) * rad * 0.92,
                    r,
                })
            } else {
                const outerIdx = idx - innerCount
                const outerTotal = Math.max(1, n - innerCount)
                const angle = (outerIdx / outerTotal) * Math.PI * 2 - Math.PI / 2 + 0.3
                const rad = 255
                pos.set(node.id, {
                    x: CX + Math.cos(angle) * rad * 1.32,
                    y: CY + Math.sin(angle) * rad * 0.92,
                    r,
                })
            }
        })

        const ids = filteredNodes.map((v) => v.id)
        for (let iter = 0; iter < 24; iter++) {
            for (let i = 0; i < ids.length; i++) {
                for (let j = i + 1; j < ids.length; j++) {
                    const a = pos.get(ids[i])!
                    const b = pos.get(ids[j])!
                    const dx = b.x - a.x
                    const dy = b.y - a.y
                    const dist = Math.hypot(dx, dy) || 1
                    const minDist = a.r + b.r + 56
                    if (dist < minDist) {
                        const push = (minDist - dist) * 0.25
                        const ux = dx / dist
                        const uy = dy / dist
                        a.x -= ux * push
                        a.y -= uy * push
                        b.x += ux * push
                        b.y += uy * push
                    }
                }
            }
        }
        return pos
    }, [filteredNodes, novelCharacters, sources])

    // Fit the occupied rings and their labels, including on portrait canvases.
    const frame = useMemo(() => {
        const points = [...basePositions.values()]
        if (!points.length) return { x: 0, y: 0, w: CANVAS_W, h: CANVAS_H }
        const left = Math.min(...points.map(p => p.x - p.r)) - 50
        const right = Math.max(...points.map(p => p.x + p.r)) + 50
        const top = Math.min(...points.map(p => p.y - p.r)) - 42
        const bottom = Math.max(...points.map(p => p.y + p.r)) + 66
        const w = Math.max(360, right - left)
        const h = Math.max(320, bottom - top)
        return { x: (left + right - w) / 2, y: (top + bottom - h) / 2, w, h }
    }, [basePositions])

    const getPos = (id: string) => {
        const base = basePositions.get(id)
        if (!base) return null
        const off = nodeOffsets[id]
        return off ? { x: base.x + off.x, y: base.y + off.y, r: base.r } : base
    }

    const maxWeight = useMemo(() => Math.max(...visibleEdges.map((e) => e.weight), 1), [visibleEdges])

    const focusAnchorId = hoveredId || (focusMode ? selectedNodeId : null)
    const connectedSet = useMemo(() => {
        if (!focusAnchorId) return null
        const s = new Set<string>([focusAnchorId])
        visibleEdges.forEach((e) => {
            if (e.source === focusAnchorId) s.add(e.target)
            if (e.target === focusAnchorId) s.add(e.source)
        })
        return s
    }, [focusAnchorId, visibleEdges])

    const selectedNode = selectedNodeId ? nodeById.get(selectedNodeId) || null : null
    const selectedSources = selectedNode ? sources?.get(selectedNode.id) || [] : []
    const selectedEdge = useMemo(() => {
        if (!selectedEdgeKey) return null
        return visibleEdges.find((e) => `${e.source}__${e.target}` === selectedEdgeKey) || null
    }, [selectedEdgeKey, visibleEdges])

    const selectedNeighbors = useMemo(() => {
        if (!selectedNodeId || !nodeById.has(selectedNodeId)) return []
        return edges
            .filter((e) => e.source === selectedNodeId || e.target === selectedNodeId)
            .map((e) => {
                const otherId = e.source === selectedNodeId ? e.target : e.source
                return { edge: e, other: nodeById.get(otherId) }
            })
            .filter((x) => Boolean(x.other))
            .sort((a, b) => b.edge.weight - a.edge.weight)
    }, [selectedNodeId, edges, nodeById])

    const handleWheel = (e: React.WheelEvent) => {
        e.preventDefault()
        const delta = e.deltaY < 0 ? 0.1 : -0.1
        setZoom((z) => Math.max(0.45, Math.min(2.4, Number((z + delta).toFixed(2)))))
    }

    const handleBgPointerDown = (e: React.PointerEvent) => {
        panRef.current = { startX: e.clientX, startY: e.clientY, origX: pan.x, origY: pan.y }
        ;(e.currentTarget as Element).setPointerCapture(e.pointerId)
    }

    const handleBgPointerMove = (e: React.PointerEvent) => {
        const drag = dragNodeRef.current
        const moving = drag || panRef.current
        if (!moving) return
        const pxPerUnit = svgRef.current?.getScreenCTM()?.a || 1
        const dx = (e.clientX - moving.startX) / pxPerUnit
        const dy = (e.clientY - moving.startY) / pxPerUnit
        if (drag) {
            setNodeOffsets(prev => ({
                ...prev,
                [drag.id]: { x: drag.origX + dx / zoom, y: drag.origY + dy / zoom },
            }))
        } else {
            setPan({ x: moving.origX + dx, y: moving.origY + dy })
        }
    }

    const handleBgPointerUp = () => {
        panRef.current = null
        dragNodeRef.current = null
    }

    const handleNodePointerDown = (e: React.PointerEvent, nodeId: string) => {
        e.stopPropagation()
        setSelectedNodeId(nodeId)
        setSelectedEdgeKey(null)
        const off = nodeOffsets[nodeId] || { x: 0, y: 0 }
        dragNodeRef.current = { id: nodeId, startX: e.clientX, startY: e.clientY, origX: off.x, origY: off.y }
        svgRef.current?.setPointerCapture(e.pointerId)
    }

    const roleLabel = (role: string) => {
        const key = ROLE_LABEL_KEYS[role]
        return key ? t(key) : role
    }
    const vitalLabel = (status: string) => {
        const key = VITAL_LABEL_KEYS[status]
        return key ? t(key) : status
    }

    const handleOverrideStatus = async (node: StoryGraphCharacterNode, nextVal: string) => {
        setSavingStatus(true)
        try {
            const fullAsset = await assetService.get(node.id)
            const nextTags = { ...(fullAsset.tags || {}) }
            if (nextVal === 'auto') {
                delete nextTags.vital_status_override
            } else {
                nextTags.vital_status_override = nextVal
            }
            await assetService.update(node.id, { tags: nextTags })
            Toast.success(
                nextVal === 'auto'
                    ? t('toast.statusAuto', { name: node.name })
                    : t('toast.statusLocked', { name: node.name, status: vitalLabel(nextVal) }),
            )
            onStatusUpdated?.()
        } catch {
            Toast.error(t('toast.statusUpdateFailed'))
        } finally {
            setSavingStatus(false)
        }
    }

    const saveAliases = async () => {
        if (!aliasEditor) return
        setSavingAliases(true)
        try {
            const aliases = aliasEditor.text.split(/[,，、;；\n]/).map(alias => alias.trim()).filter(Boolean)
            await assetService.update(aliasEditor.id, { aliases })
            onStatusUpdated?.()
            setAliasEditor(null)
            Toast.success(t('toast.aliasesSaved'))
        } catch {
            // The API interceptor displays the error. Keep the draft for corrections.
        } finally {
            setSavingAliases(false)
        }
    }

    if (nodes.length === 0) {
        return (
            <div className="flex-1 min-h-[50vh] flex items-center justify-center p-6">
                <div className="mf-empty">
                    <div className="mf-empty-title text-[14px]">{t('graph.emptyTitle')}</div>
                    <div className="text-[13px]">
                        {novelCharacters ? t('graph.emptyNovelDescription') : t('graph.emptyDescription')}
                    </div>
                </div>
            </div>
        )
    }

    const controls = (
        <>
            <Input
                size="small"
                value={search}
                onChange={setSearch}
                placeholder={t('graph.searchPlaceholder')}
                style={{ width: 156, flexShrink: 0 }}
            />
            <Select
                aria-label={t('graph.roleFilterLabel')}
                size="small"
                value={roleFilter}
                onChange={(v) => setRoleFilter(String(v))}
                style={{ width: 118, flexShrink: 0 }}
            >
                <Select.Option value="all">{t('graph.roleFilterAll')}</Select.Option>
                <Select.Option value="protagonist">{t('graph.roleFilterProtagonist')}</Select.Option>
                <Select.Option value="main">{t('graph.roleFilterMain')}</Select.Option>
                <Select.Option value="support">{t('graph.roleFilterSupport')}</Select.Option>
                <Select.Option value="antagonist">{t('graph.roleFilterAntagonist')}</Select.Option>
            </Select>
            <Select
                aria-label={t('graph.vitalFilterLabel')}
                size="small"
                value={vitalFilter}
                onChange={(v) => setVitalFilter(String(v))}
                style={{ width: 114, flexShrink: 0 }}
            >
                <Select.Option value="all">{t('graph.vitalFilterAll')}</Select.Option>
                <Select.Option value="alive">{t('graph.vitalFilterAlive')}</Select.Option>
                <Select.Option value="deceased">{t('graph.vitalFilterDeceased')}</Select.Option>
                <Select.Option value="injured">{t('graph.vitalFilterInjured')}</Select.Option>
                <Select.Option value="missing">{t('graph.vitalFilterMissing')}</Select.Option>
                <Select.Option value="sealed">{t('graph.vitalFilterSealed')}</Select.Option>
            </Select>
            <button
                type="button"
                aria-pressed={focusMode}
                onClick={() => setFocusMode((v) => !v)}
                className="h-8 shrink-0 whitespace-nowrap px-2.5 rounded-md border text-[13px] cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                    backgroundColor: focusMode ? 'var(--accent-subtle)' : 'transparent',
                    borderColor: focusMode ? 'var(--accent)' : 'var(--border-field)',
                    color: focusMode ? 'var(--accent)' : 'var(--text-primary)',
                }}
            >
                {t('graph.focusToggle')}
            </button>
            <span className="flex shrink-0 items-center gap-2 whitespace-nowrap px-1.5 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                <span className="mf-num">{filteredNodes.length}</span><span>{t('graph.statCharacters')}</span>
                {novelCharacters && visibleEdges.length > 0 && (
                    <>
                        <span className="mf-num">{visibleEdges.length}</span><span>{t('graph.statNovelEdges')}</span>
                    </>
                )}
                {!novelCharacters && (
                    <>
                        <span className="mf-num">{visibleEdges.length}</span><span>{t('graph.statEdges')}</span>
                    </>
                )}
            </span>
        </>
    )

    return (
        <div className="mf-atlas-split">
            {/* GRAPH CANVAS */}
            {toolbarSlot && createPortal(controls, toolbarSlot)}
            <div className="flex-1 min-w-0 min-h-0 relative bg-[var(--bg-panel)] overflow-hidden">
                {!toolbarSlot && <div className="mf-toolbar overflow-x-auto">{controls}</div>}

                {/* Interactive Pan/Zoom/Drag SVG Canvas */}
                <svg
                    ref={svgRef}
                    role="img"
                    aria-label={t('graph.ariaLabel', { count: filteredNodes.length })}
                    onWheel={handleWheel}
                    onPointerDown={handleBgPointerDown}
                    onPointerMove={handleBgPointerMove}
                    onPointerUp={handleBgPointerUp}
                    viewBox={`${frame.x} ${frame.y} ${frame.w} ${frame.h}`}
                    className="w-full h-full block touch-none cursor-grab active:cursor-grabbing select-none"
                >
                    <defs>
                        {filteredNodes.map((node) => {
                            const p = getPos(node.id)
                            if (!p) return null
                            return (
                                <clipPath key={`clip-${node.id}`} id={`ink-clip-${node.id}`}>
                                    <circle cx={p.x} cy={p.y} r={p.r - 2.5} />
                                </clipPath>
                            )
                        })}
                    </defs>

                    <g transform={`translate(${pan.x + (1 - zoom) * (frame.x + frame.w / 2)}, ${pan.y + (1 - zoom) * (frame.y + frame.h / 2)}) scale(${zoom})`}>
                        {/* Co-occurrence Edges */}
                        {visibleEdges.map((edge) => {
                            const a = getPos(edge.source)
                            const b = getPos(edge.target)
                            if (!a || !b) return null
                            const edgeKey = `${edge.source}__${edge.target}`
                            const isSelected = selectedEdgeKey === edgeKey
                            const isLinked =
                                isSelected ||
                                (focusAnchorId !== null && (edge.source === focusAnchorId || edge.target === focusAnchorId))
                            const dimmed = connectedSet !== null && !isLinked
                            const strokeWidth = 1 + (edge.weight / maxWeight) * 2.8
                            const mx = (a.x + b.x) / 2
                            const my = (a.y + b.y) / 2

                            return (
                                <g
                                    key={edgeKey}
                                    className="cursor-pointer"
                                    onClick={(e) => {
                                        e.stopPropagation()
                                        setSelectedEdgeKey(edgeKey)
                                        setSelectedNodeId(null)
                                    }}
                                >
                                    <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="transparent" strokeWidth={14} />
                                    <line
                                        x1={a.x}
                                        y1={a.y}
                                        x2={b.x}
                                        y2={b.y}
                                        stroke={isSelected || isLinked ? 'var(--accent)' : 'var(--text-muted)'}
                                        strokeWidth={isSelected ? strokeWidth + 1 : strokeWidth}
                                        strokeOpacity={dimmed ? 0.08 : isSelected || isLinked ? 0.85 : 0.36}
                                    />
                                    {(isLinked || edge.weight >= Math.max(3, Math.ceil(maxWeight * 0.6))) && (
                                        <g opacity={dimmed ? 0.1 : 1}>
                                            <rect
                                                x={mx - 14}
                                                y={my - 9}
                                                width={28}
                                                height={18}
                                                rx={4}
                                                fill="var(--bg-panel)"
                                                stroke={isSelected || isLinked ? 'var(--accent)' : 'var(--border)'}
                                                strokeWidth={1}
                                            />
                                            <text
                                                x={mx}
                                                y={my + 4}
                                                textAnchor="middle"
                                                fontSize={12}
                                                fontFamily="var(--font-body)"
                                                fontWeight={500}
                                                fill={isSelected || isLinked ? 'var(--accent)' : 'var(--text-secondary)'}
                                            >
                                                {edge.weight}
                                            </text>
                                        </g>
                                    )}
                                </g>
                            )
                        })}

                        {/* Portrait Nodes */}
                        {filteredNodes.map((node) => {
                            const p = getPos(node.id)
                            if (!p) return null
                            const isSelected = selectedNodeId === node.id
                            const isDeceased = node.vital_status === 'deceased'
                            const dimmed = connectedSet !== null && !connectedSet.has(node.id)
                            const labelText = node.name.length > 7 ? `${node.name.slice(0, 6)}…` : node.name
                            const pillW = Math.min(140, Math.max(64, labelText.length * 13 + 22))
                            const badgeW = isDeceased ? 34 : 24
                            const badgeX = p.x + p.r * 0.45

                            return (
                                <g
                                    key={node.id}
                                    className="cursor-move"
                                    opacity={dimmed ? 0.18 : 1}
                                    onMouseEnter={() => setHoveredId(node.id)}
                                    onMouseLeave={() => setHoveredId(null)}
                                    onPointerDown={(e) => handleNodePointerDown(e, node.id)}
                                >
                                    {isSelected && (
                                        <circle
                                            cx={p.x}
                                            cy={p.y}
                                            r={p.r + 5}
                                            fill="none"
                                            stroke="var(--accent)"
                                            strokeWidth={2}
                                        />
                                    )}

                                    <circle
                                        cx={p.x}
                                        cy={p.y}
                                        r={p.r}
                                        fill="var(--bg-panel)"
                                        stroke={isSelected ? 'var(--accent)' : 'var(--border)'}
                                        strokeWidth={isSelected ? 2 : 1}
                                        strokeDasharray={isDeceased ? '3 3' : undefined}
                                    />

                                    {node.avatar_path ? (
                                        <image
                                            href={storageFileUrl(node.avatar_path)}
                                            x={p.x - (p.r - 2.5)}
                                            y={p.y - (p.r - 2.5)}
                                            width={(p.r - 2.5) * 2}
                                            height={(p.r - 2.5) * 2}
                                            preserveAspectRatio="xMidYMid slice"
                                            clipPath={`url(#ink-clip-${node.id})`}
                                        />
                                    ) : (
                                        <text
                                            x={p.x}
                                            y={p.y + 4.5}
                                            textAnchor="middle"
                                            fontSize={12}
                                            fontWeight={600}
                                            fill="var(--text-primary)"
                                        >
                                            {node.name.slice(0, 2)}
                                        </text>
                                    )}

                                    {/* Episode count, or the vital state when deceased */}
                                    <rect
                                        x={badgeX}
                                        y={p.y - p.r - 12}
                                        width={badgeW}
                                        height={16}
                                        rx={3}
                                        fill={isDeceased ? 'var(--status-danger-soft)' : 'var(--bg-panel)'}
                                        stroke={isDeceased ? 'var(--status-danger)' : 'var(--border)'}
                                        strokeWidth={1}
                                    />
                                    <text
                                        x={badgeX + badgeW / 2}
                                        y={p.y - p.r}
                                        textAnchor="middle"
                                        fontSize={12}
                                        fontFamily="var(--font-body)"
                                        fontWeight={500}
                                        fill={isDeceased ? 'var(--status-danger)' : 'var(--text-secondary)'}
                                    >
                                        {isDeceased ? t('badge.deceased') : novelCharacters ? (sources ? sources.get(node.id)?.length || 0 : '…') : node.appearances}
                                    </text>

                                    {/* Nameplate */}
                                    <rect
                                        x={p.x - pillW / 2}
                                        y={p.y + p.r + 6}
                                        width={pillW}
                                        height={22}
                                        rx={4}
                                        fill="var(--bg-panel)"
                                        stroke={isSelected ? 'var(--accent)' : 'var(--border)'}
                                        strokeWidth={1}
                                    />
                                    <text
                                        x={p.x}
                                        y={p.y + p.r + 21.5}
                                        textAnchor="middle"
                                        fontSize={12}
                                        fontFamily="var(--font-body)"
                                        fontWeight={600}
                                        fill={isDeceased ? 'var(--text-muted)' : 'var(--text-primary)'}
                                    >
                                        {labelText}
                                    </text>
                                </g>
                            )
                        })}
                    </g>
                </svg>

                {/* Zoom Controls */}
                <div className="absolute bottom-3.5 left-3.5 z-20 flex items-center gap-1 p-1 rounded-md border bg-[var(--bg-panel)] border-[var(--border)]">
                    <button
                        type="button"
                        title={t('graph.zoomOut')}
                        aria-label={t('graph.zoomOut')}
                        onClick={() => setZoom((z) => Math.max(0.45, Number((z - 0.15).toFixed(2))))}
                        className="w-8 h-8 rounded flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <IconZoomOut size={14} />
                    </button>
                    <span className="w-10 text-center text-[12px] mf-num" style={{ color: 'var(--text-primary)' }}>
                        {Math.round(zoom * 100)}%
                    </span>
                    <button
                        type="button"
                        title={t('graph.zoomIn')}
                        aria-label={t('graph.zoomIn')}
                        onClick={() => setZoom((z) => Math.min(2.4, Number((z + 0.15).toFixed(2))))}
                        className="w-8 h-8 rounded flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <IconZoomIn size={14} />
                    </button>
                    <button
                        type="button"
                        title={t('graph.zoomReset')}
                        aria-label={t('graph.zoomReset')}
                        onClick={() => {
                            setZoom(1)
                            setPan({ x: 0, y: 0 })
                            setNodeOffsets({})
                        }}
                        className="w-8 h-8 rounded flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                        style={{ color: 'var(--text-secondary)' }}
                    >
                        <IconFit size={14} />
                    </button>
                </div>
            </div>

            {/* INSPECTOR */}
            <div className="mf-atlas-inspector">
                <ResizableInspector
                    title={selectedNode ? t('character.inspectorTitle') : selectedEdge ? t('edge.inspectorTitle') : t('graph.inspectorTitle')}
                    subtitle={selectedNode ? roleLabel(selectedNode.role) : undefined}
                >
                    {selectedNode ? (
                        <div className="space-y-1">
                            {/* Head: portrait, name, state, aliases */}
                            <div className="flex items-start gap-4">
                                <div
                                    className="w-24 h-24 rounded-lg overflow-hidden shrink-0 border"
                                    style={{ backgroundColor: 'var(--bg-elevated)', borderColor: 'var(--border)' }}
                                >
                                    {selectedNode.avatar_path ? (
                                        <img
                                            src={storageFileUrl(selectedNode.avatar_path)}
                                            alt={selectedNode.name}
                                            className="w-full h-full object-cover"
                                        />
                                    ) : (
                                        <div
                                            className="w-full h-full flex items-center justify-center font-editorial text-[16px] font-semibold"
                                            style={{ color: 'var(--text-secondary)' }}
                                        >
                                            {selectedNode.name.slice(0, 2)}
                                        </div>
                                    )}
                                </div>
                                <div className="min-w-0 flex-1 space-y-1.5">
                                    <h3 className="mf-title text-[18px] m-0">{selectedNode.name}</h3>
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px]" style={{ color: 'var(--text-secondary)' }}>
                                        <span>{roleLabel(selectedNode.role)}</span>
                                        <span className="mf-num">
                                            {novelCharacters
                                                ? (sources ? t('character.sourceEvidence', { count: selectedSources.length }) : t('character.sourceEvidencePending'))
                                                : t('character.appearances', { count: selectedNode.appearances })}
                                        </span>
                                        {selectedNode.vital_status_episode && (
                                            <span className="mf-num">{t('common:episode.numbered', { number: selectedNode.vital_status_episode })}</span>
                                        )}
                                    </div>
                                    {selectedNode.aliases.length > 0 && (
                                        <p className="m-0 text-[13px] break-words" style={{ color: 'var(--text-secondary)' }}>
                                            {t('character.aliases', { aliases: selectedNode.aliases.join(' / ') })}
                                        </p>
                                    )}
                                </div>
                            </div>

                            <Select
                                size="small"
                                loading={savingStatus}
                                aria-label={t('vital.label')}
                                style={{ width: '100%' }}
                                value={selectedNode.vital_status_override || 'auto'}
                                onChange={(val) => handleOverrideStatus(selectedNode, String(val || 'auto'))}
                            >
                                <Select.Option value="auto">{t('vitalSource.auto')}</Select.Option>
                                <Select.Option value="alive">{t('vitalLock.alive')}</Select.Option>
                                <Select.Option value="injured">{t('vitalLock.injured')}</Select.Option>
                                <Select.Option value="missing">{t('vitalLock.missing')}</Select.Option>
                                <Select.Option value="sealed">{t('vitalLock.sealed')}</Select.Option>
                                <Select.Option value="deceased">{t('vitalLock.deceased')}</Select.Option>
                            </Select>

                            {/* Vital state and alias editing */}
                            <Section>
                                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                                    <span style={{ color: 'var(--text-muted)' }}>{t('vital.label')}</span>
                                    <span
                                        className="px-1.5 py-0.5 rounded-[4px] font-medium"
                                        style={{
                                            color: selectedNode.vital_status === 'deceased' ? 'var(--status-danger)' : 'var(--text-primary)',
                                            backgroundColor: selectedNode.vital_status === 'deceased' ? 'var(--status-danger-soft)' : 'var(--bg-elevated)',
                                        }}
                                    >
                                        {vitalLabel(selectedNode.vital_status || 'alive')}
                                    </span>
                                </div>
                                {selectedNode.vital_status_note && (
                                    <div className="text-[13px] leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                                        {selectedNode.vital_status_note}
                                    </div>
                                )}
                                {aliasEditor?.id === selectedNode.id ? (
                                    <div className="flex items-center gap-2">
                                        <Input aria-label={t('alias.inputAria')} placeholder={t('alias.placeholder')} value={aliasEditor.text}
                                            onChange={text => setAliasEditor({ id: selectedNode.id, text })} />
                                        <Button size="small" theme="light" loading={savingAliases} onClick={() => void saveAliases()}>{t('common:action.save')}</Button>
                                        <Button size="small" theme="borderless" disabled={savingAliases} onClick={() => setAliasEditor(null)}>{t('common:action.cancel')}</Button>
                                    </div>
                                ) : (
                                    <Button size="small" theme="borderless"
                                        onClick={() => setAliasEditor({ id: selectedNode.id, text: selectedNode.aliases.join(t('format.listSeparator')) })}>
                                        {t('alias.edit')}
                                    </Button>
                                )}
                            </Section>

                            {/* Bio & speech style */}
                            {selectedNode.description && (
                                <Section>
                                    <SectionHead>{t('character.bio')}</SectionHead>
                                    <p className="text-[14px] leading-[1.7] m-0" style={{ color: 'var(--text-secondary)' }}>
                                        {selectedNode.description}
                                    </p>
                                    {selectedNode.speech_style && (
                                        <div className="text-[13px] leading-relaxed" style={{ color: 'var(--text-primary)' }}>
                                            <span style={{ color: 'var(--text-muted)' }}>{t('character.speechStyle')}</span>
                                            {selectedNode.speech_style}
                                        </div>
                                    )}
                                </Section>
                            )}

                            {novelCharacters && selectedSources.length > 0 && (
                                <Section>
                                    <SectionHead>{t('character.sources')}</SectionHead>
                                    <ul className="m-0 p-0 list-none">
                                        {selectedSources.map((source) => (
                                            <li key={source.chapterId} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <Link to={source.href} className="mf-link flex flex-col gap-0.5 py-2 text-[13px]">
                                                    <span>{t('character.sourceChapter', { volume: source.volumeTitle, chapter: source.chapterTitle })}</span>
                                                    <span className="text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                                        {t('character.paragraph', { number: source.paragraphNumber })}
                                                    </span>
                                                </Link>
                                            </li>
                                        ))}
                                    </ul>
                                </Section>
                            )}

                            {/* Relations */}
                            {selectedNeighbors.length > 0 && (
                                <Section>
                                    <SectionHead>{t(novelCharacters ? 'character.coOccurrences' : 'character.related', { count: selectedNeighbors.length })}</SectionHead>
                                    <ul className="m-0 p-0 list-none">
                                        {selectedNeighbors.slice(0, 8).map(({ edge, other }) => (
                                            <li key={other!.id} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <button
                                                    type="button"
                                                    aria-label={t('character.viewRelationAria', { name: other!.name })}
                                                    onClick={() => {
                                                        setSelectedEdgeKey(`${edge.source}__${edge.target}`)
                                                        setSelectedNodeId(null)
                                                    }}
                                                    className="w-full px-2 py-2 -mx-2 rounded border-0 bg-transparent hover:bg-[var(--bg-hover)] flex items-center justify-between gap-2 text-[13px] cursor-pointer transition-colors"
                                                >
                                                    <span className="truncate" style={{ color: 'var(--text-primary)' }}>{other!.name}</span>
                                                    <span className="flex items-center gap-2 shrink-0 text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                                        <span>{t('character.coOccurrence', { count: edge.weight })}</span>
                                                        <span>{t('episode.count', { count: edge.shared_episodes.length })}</span>
                                                    </span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                </Section>
                            )}

                            {/* Outfits */}
                            {selectedNode.outfits.length > 0 && (
                                <Section>
                                    <SectionHead>{t('character.outfits', { count: selectedNode.outfits.length })}</SectionHead>
                                    <ul className="m-0 p-0 list-none">
                                        {selectedNode.outfits.map((of) => (
                                            <li
                                                key={of.id}
                                                className="flex items-center gap-3 py-1.5 border-b last:border-b-0"
                                                style={{ borderColor: 'var(--border-subtle)' }}
                                            >
                                                {of.image_path && (
                                                    <img
                                                        src={storageFileUrl(of.image_path)}
                                                        alt={of.name}
                                                        className="w-8 h-8 rounded object-cover shrink-0"
                                                    />
                                                )}
                                                <span className="text-[13px] leading-snug" style={{ color: 'var(--text-primary)' }}>
                                                    {of.name}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </Section>
                            )}

                            {/* State evolution */}
                            {(!novelCharacters || selectedNode.state_timeline.length > 0) && (
                                <Section last>
                                    <SectionHead>{t(novelCharacters ? 'character.stateTimelineNovel' : 'character.stateTimeline', { count: selectedNode.state_timeline.length })}</SectionHead>
                                    {selectedNode.state_timeline.length === 0 ? (
                                        <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                                            {t('character.noStateChanges')}
                                        </div>
                                    ) : (
                                        <ul className="m-0 p-0 list-none">
                                            {selectedNode.state_timeline.map((st, idx) => (
                                                <li key={idx} className="space-y-0.5 py-2 border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                                    <div className="flex items-baseline gap-2 text-[13px]">
                                                        <span className="font-semibold" style={{ color: 'var(--text-primary)' }}>{st.attribute}</span>
                                                        <span className="text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>{t('common:episode.numbered', { number: st.episode_label })}</span>
                                                    </div>
                                                    <div className="text-[13px] leading-relaxed flex flex-wrap items-center gap-1" style={{ color: 'var(--text-secondary)' }}>
                                                        {st.before && (
                                                            <>
                                                                <span>{st.before}</span>
                                                                <IconArrowRight size={12} aria-hidden="true" />
                                                            </>
                                                        )}
                                                        <span>{st.after}</span>
                                                    </div>
                                                </li>
                                            ))}
                                        </ul>
                                    )}
                                </Section>
                            )}
                        </div>
                    ) : selectedEdge ? (
                        <div className="space-y-1">
                            <Section>
                                <h3 className="mf-title text-[18px] m-0 leading-snug">
                                    {nodeById.get(selectedEdge.source)?.name}
                                    <span className="mx-1.5 text-[13px] font-normal" style={{ color: 'var(--text-muted)' }}>{t('edge.and')}</span>
                                    {nodeById.get(selectedEdge.target)?.name}
                                </h3>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                                    <span className="mf-num">{t('edge.weight', { count: selectedEdge.weight })}</span>
                                    <span className="mf-num">
                                        {novelCharacters ? t('edge.sharedEpisodesNovel') : t('edge.sharedEpisodes')}
                                        {selectedEdge.shared_episodes.map((n) => t('common:episode.numbered', { number: n })).join(t('format.listSeparator'))}
                                    </span>
                                </div>
                            </Section>

                            <Section last>
                                <SectionHead>{t('edge.moments', { count: selectedEdge.moments.length })}</SectionHead>
                                {selectedEdge.moments.length === 0 ? (
                                    <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                                        {t('edge.noMoments')}
                                    </div>
                                ) : (
                                    <ul className="m-0 p-0 list-none">
                                        {selectedEdge.moments.map((m, idx) => (
                                            <li key={idx} className="space-y-1 py-2 border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <div className="flex items-center justify-between gap-2 text-[12px]">
                                                    <span className="mf-num" style={{ color: 'var(--text-muted)' }}>{t('common:episode.numbered', { number: m.episode_label })}</span>
                                                    {m.location && <span style={{ color: 'var(--text-muted)' }}>{m.location}</span>}
                                                </div>
                                                <div className="text-[13px] leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>
                                                    {m.description}
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </Section>
                        </div>
                    ) : (
                        <div className="mf-empty">
                            <div className="mf-empty-title text-[14px]">{t('graph.emptySelectionTitle')}</div>
                            <div className="text-[13px]">{t('graph.emptySelectionDescription')}</div>
                        </div>
                    )}
                </ResizableInspector>
            </div>
        </div>
    )
}
