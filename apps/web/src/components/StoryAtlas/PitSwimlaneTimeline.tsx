import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { useNavigate } from 'react-router-dom'
import { Select, Tooltip } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import type { StoryArcSummary, StoryBible, StoryPitSwimlane, StoryTimelineEpisode } from '@/services/project'
import ResizableInspector from '@/components/ResizableInspector'
import { IconExternal, IconZoomIn, IconZoomOut } from '@/components/StudioIcons'

interface Props {
    projectId: string
    episodes: StoryTimelineEpisode[]
    arcs: StoryArcSummary[]
    pits: StoryPitSwimlane[]
    storyBible: StoryBible
    toolbarSlot?: HTMLElement | null
}

function SectionHead({ children }: { children: string }) {
    return (
        <div className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
            {children}
        </div>
    )
}

export default function PitSwimlaneTimeline({ projectId, episodes, arcs, pits, toolbarSlot }: Props) {
    const { t } = useTranslation(['storyAtlas', 'common'])
    const navigate = useNavigate()
    const [statusFilter, setStatusFilter] = useState<'all' | 'open' | 'resolved'>('all')
    const [priorityFilter, setPriorityFilter] = useState<'all' | 'high'>('all')
    const [groupByStatus, setGroupByStatus] = useState(true)
    const [collapsedGroups, setCollapsedGroups] = useState<Record<string, boolean>>({})
    const [zoom, setZoom] = useState<number>(1)
    const [selectedPitId, setSelectedPitId] = useState<string | null>(pits[0]?.id ?? null)

    const epByNum = useMemo(() => {
        const m = new Map<number, StoryTimelineEpisode>()
        episodes.forEach((e) => m.set(e.number, e))
        return m
    }, [episodes])

    const epIndexByNum = useMemo(() => {
        const m = new Map<number, number>()
        episodes.forEach((e, idx) => m.set(e.number, idx))
        return m
    }, [episodes])

    const filteredPits = useMemo(() => {
        return pits.filter((p) => {
            if (statusFilter !== 'all' && p.status !== statusFilter) return false
            if (priorityFilter === 'high' && p.priority < 8) return false
            return true
        })
    }, [pits, statusFilter, priorityFilter])

    const groups = useMemo(() => {
        if (!groupByStatus) {
            return [{ key: 'all', label: t('pit.groupAll', { count: filteredPits.length }), items: filteredPits }]
        }
        const open = filteredPits.filter((p) => p.status !== 'resolved')
        const resolved = filteredPits.filter((p) => p.status === 'resolved')
        const list = []
        if (open.length > 0) list.push({ key: 'open', label: t('pit.groupOpen', { count: open.length }), items: open })
        if (resolved.length > 0) list.push({ key: 'resolved', label: t('pit.groupResolved', { count: resolved.length }), items: resolved })
        return list
    }, [filteredPits, groupByStatus, t])

    const selectedPit = pits.find((p) => p.id === selectedPitId) || filteredPits[0] || null

    const colWidth = Math.round(92 * zoom)
    const trackWidth = Math.max(episodes.length * colWidth, 420)
    const xForEpisodeNum = (epNo: number | null | undefined, fallbackIdx: number) => {
        if (episodes.length === 0) return colWidth / 2
        if (epNo !== null && epNo !== undefined) {
            const exact = epIndexByNum.get(epNo)
            if (exact !== undefined) return exact * colWidth + colWidth / 2
            // Interpolate nearest
            let bestIdx = fallbackIdx
            let bestDiff = Infinity
            episodes.forEach((e, i) => {
                const d = Math.abs(e.number - epNo)
                if (d < bestDiff) {
                    bestDiff = d
                    bestIdx = i
                }
            })
            return bestIdx * colWidth + colWidth / 2
        }
        return fallbackIdx * colWidth + colWidth / 2
    }

    const openCount = pits.filter((p) => p.status !== 'resolved').length
    const resolvedCount = pits.filter((p) => p.status === 'resolved').length

    // Marker colour by state: resolved, open with high priority, open.
    const strokeFor = (pit: StoryPitSwimlane) =>
        pit.status === 'resolved'
            ? 'var(--status-ok)'
            : pit.priority >= 8
              ? 'var(--status-warn)'
              : 'var(--text-muted)'

    const controls = (
        <>
            <Select
                size="small"
                value={statusFilter}
                onChange={(v) => setStatusFilter(v as 'all' | 'open' | 'resolved')}
                style={{ width: 118 }}
            >
                <Select.Option value="all">{t('pit.filterStatusAll')}</Select.Option>
                <Select.Option value="open">{t('pit.filterStatusOpen', { count: openCount })}</Select.Option>
                <Select.Option value="resolved">{t('pit.filterStatusResolved', { count: resolvedCount })}</Select.Option>
            </Select>
            <Select
                size="small"
                value={priorityFilter}
                onChange={(v) => setPriorityFilter(v as 'all' | 'high')}
                style={{ width: 126 }}
            >
                <Select.Option value="all">{t('pit.filterPriorityAll')}</Select.Option>
                <Select.Option value="high">{t('pit.filterPriorityHigh')}</Select.Option>
            </Select>
            <button
                type="button"
                aria-pressed={groupByStatus}
                onClick={() => setGroupByStatus((v) => !v)}
                className="h-8 shrink-0 whitespace-nowrap px-2.5 rounded-md border text-[13px] cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                style={{
                    backgroundColor: groupByStatus ? 'var(--accent-subtle)' : 'transparent',
                    borderColor: groupByStatus ? 'var(--accent)' : 'var(--border-field)',
                    color: groupByStatus ? 'var(--accent)' : 'var(--text-primary)',
                }}
            >
                {t('pit.groupByStatus')}
            </button>

            {/* Legend + Zoom */}
            <div className="hidden xl:flex items-center gap-4 pl-3 border-l text-[12px]" style={{ color: 'var(--text-secondary)', borderColor: 'var(--border)' }}>
                <span className="inline-flex items-center gap-1.5">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <circle cx="5" cy="5" r="3.5" fill="var(--text-muted)" />
                    </svg>
                    {t('pit.legendPlanted')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <polygon points="5,1 9,5 5,9 1,5" fill="var(--bg-panel)" stroke="var(--text-primary)" strokeWidth="1.4" />
                    </svg>
                    {t('pit.legendClue')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <circle cx="5" cy="5" r="3.5" fill="none" stroke="var(--status-ok)" strokeWidth="1.5" />
                        <circle cx="5" cy="5" r="1.4" fill="var(--status-ok)" />
                    </svg>
                    {t('pit.legendResolved')}
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                        <circle cx="5" cy="5" r="3.5" fill="var(--status-warn)" />
                    </svg>
                    {t('pit.legendHighPriority')}
                </span>
            </div>

            <div className="hidden xl:flex items-center gap-1 pl-3 border-l" style={{ borderColor: 'var(--border)' }}>
                <button
                    type="button"
                    aria-label={t('pit.zoomOutAria')}
                    onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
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
                    aria-label={t('pit.zoomInAria')}
                    onClick={() => setZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
                    className="w-8 h-8 rounded flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                    style={{ color: 'var(--text-secondary)' }}
                >
                    <IconZoomIn size={14} />
                </button>
            </div>
        </>
    )

    // Zoom always reachable, including when the toolbar slot is narrower than xl.
    const zoomFallback = (
        <div className="absolute bottom-3.5 right-3.5 z-20 xl:hidden flex items-center gap-1 p-1 rounded-md border bg-[var(--bg-panel)] border-[var(--border)]">
            <button
                type="button"
                aria-label={t('pit.zoomOutAria')}
                onClick={() => setZoom((z) => Math.max(0.75, Number((z - 0.25).toFixed(2))))}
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
                aria-label={t('pit.zoomInAria')}
                onClick={() => setZoom((z) => Math.min(2, Number((z + 0.25).toFixed(2))))}
                className="w-8 h-8 rounded flex items-center justify-center border-0 bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                style={{ color: 'var(--text-secondary)' }}
            >
                <IconZoomIn size={14} />
            </button>
        </div>
    )

    return (
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
            {/* TIMELINE WORKSPACE */}
            {toolbarSlot && createPortal(controls, toolbarSlot)}
            <div className="relative flex-1 min-w-0 min-h-[50vh] lg:min-h-0 flex flex-col overflow-hidden bg-[var(--bg-panel)]">
                {!toolbarSlot && <div className="mf-toolbar overflow-x-auto">{controls}</div>}

                {/* Arc digest */}
                {arcs.length > 0 && (
                    <div
                        className="px-4 py-2 border-b flex items-center gap-4 overflow-x-auto shrink-0"
                        style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border)' }}
                    >
                        {arcs.map((arc, i) => (
                            <div key={arc.key || i} className="flex items-center gap-2 shrink-0 max-w-xl text-[12px]">
                                <span className="mf-num shrink-0" style={{ color: 'var(--text-muted)' }}>
                                    {t('pit.arcRange', { from: arc.start_episode, to: arc.end_episode })}
                                </span>
                                <span className="truncate" style={{ color: 'var(--text-secondary)' }}>
                                    {arc.summary}
                                </span>
                            </div>
                        ))}
                    </div>
                )}

                {/* Aligned matrix: frozen pit column + episode columns */}
                {filteredPits.length === 0 ? (
                    <div className="flex-1 flex items-center justify-center p-6">
                        <div className="mf-empty">
                            <div className="mf-empty-title text-[14px]">{t('pit.emptyTitle')}</div>
                            <div className="text-[13px]">{t('pit.emptyDescription')}</div>
                        </div>
                    </div>
                ) : (
                    <div className="flex-1 min-h-0 overflow-auto">
                        <div style={{ minWidth: 272 + trackWidth }}>
                            {/* Sticky Header Row */}
                            <div
                                className="sticky top-0 z-20 flex border-b"
                                style={{ backgroundColor: 'var(--bg-panel)', borderColor: 'var(--border)' }}
                            >
                                <div
                                    className="w-[272px] shrink-0 sticky left-0 z-30 px-4 py-2 border-r text-[12px] flex items-center justify-between gap-2"
                                    style={{
                                        backgroundColor: 'var(--bg-panel)',
                                        borderColor: 'var(--border)',
                                        color: 'var(--text-muted)',
                                    }}
                                >
                                    <span className="mf-num">{t('pit.trackTitle', { count: filteredPits.length })}</span>
                                    <span>{t('pit.priority')}</span>
                                </div>
                                <div className="flex" style={{ width: trackWidth }}>
                                    {episodes.map((ep) => (
                                        <button
                                            key={ep.id}
                                            type="button"
                                            onClick={() => navigate(`/projects/${projectId}/episodes/${ep.id}`)}
                                            style={{ width: colWidth, borderColor: 'var(--border-subtle)' }}
                                            className="shrink-0 px-2.5 py-2 border-0 border-r text-left bg-transparent hover:bg-[var(--bg-hover)] cursor-pointer transition-colors"
                                        >
                                            <div className="flex items-center justify-between gap-1">
                                                <span className="text-[12px] font-semibold whitespace-nowrap" style={{ color: 'var(--text-primary)' }}>
                                                    {t('common:episode.numbered', { number: ep.label })}
                                                </span>
                                                {ep.source === 'generated' && (
                                                    <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                                                        {t('episode.generated')}
                                                    </span>
                                                )}
                                            </div>
                                            <div className="text-[12px] truncate mt-0.5" style={{ color: 'var(--text-muted)' }}>
                                                {ep.title}
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            </div>

                            {/* Grouped rows */}
                            {groups.map((grp) => {
                                const collapsed = Boolean(collapsedGroups[grp.key])
                                return (
                                    <div key={grp.key}>
                                        {groupByStatus && (
                                            <button
                                                type="button"
                                                aria-expanded={!collapsed}
                                                onClick={() =>
                                                    setCollapsedGroups((prev) => ({ ...prev, [grp.key]: !prev[grp.key] }))
                                                }
                                                className="w-full flex items-center gap-2 px-4 py-1.5 border-0 border-b text-left cursor-pointer hover:bg-[var(--bg-hover)] transition-colors"
                                                style={{
                                                    backgroundColor: 'var(--bg-elevated)',
                                                    borderColor: 'var(--border-subtle)',
                                                    color: 'var(--text-secondary)',
                                                }}
                                            >
                                                <span aria-hidden="true" className="w-3 text-center text-[12px]">{collapsed ? '+' : '−'}</span>
                                                <span className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>{grp.label}</span>
                                            </button>
                                        )}

                                        {!collapsed &&
                                            grp.items.map((pit) => {
                                                const isResolved = pit.status === 'resolved'
                                                const isSelected = selectedPit?.id === pit.id
                                                const startX = xForEpisodeNum(pit.introduced_episode_number, 0)
                                                const endX = xForEpisodeNum(
                                                    isResolved ? pit.resolved_episode_number : episodes[episodes.length - 1]?.number,
                                                    Math.max(0, episodes.length - 1),
                                                )
                                                const lineStroke = strokeFor(pit)

                                                return (
                                                    <div
                                                        key={pit.id}
                                                        onClick={() => setSelectedPitId(pit.id)}
                                                        className="flex border-b cursor-pointer transition-colors"
                                                        style={{
                                                            borderColor: 'var(--border-subtle)',
                                                            backgroundColor: isSelected ? 'var(--accent-subtle)' : 'transparent',
                                                        }}
                                                    >
                                                        {/* Frozen Left Label Cell */}
                                                        <div
                                                            className="w-[272px] shrink-0 sticky left-0 z-10 px-4 py-2.5 border-r flex items-center justify-between gap-2"
                                                            style={{
                                                                backgroundColor: isSelected ? 'var(--accent-subtle)' : 'var(--bg-panel)',
                                                                borderColor: 'var(--border)',
                                                            }}
                                                        >
                                                            <div className="min-w-0 flex-1">
                                                                <div
                                                                    className="text-[13px] font-medium truncate"
                                                                    style={{ color: isSelected ? 'var(--accent)' : 'var(--text-primary)' }}
                                                                >
                                                                    {pit.title}
                                                                </div>
                                                                <div className="text-[12px] mt-0.5 flex flex-wrap gap-x-2" style={{ color: 'var(--text-muted)' }}>
                                                                    <span className="mf-num">{t('pit.plantedAt', { number: pit.introduced_episode_label || '?' })}</span>
                                                                    <span className="mf-num">
                                                                        {isResolved ? t('pit.resolvedAt', { number: pit.resolved_episode_label || '?' }) : t('pit.inProgress')}
                                                                    </span>
                                                                </div>
                                                            </div>
                                                            <span
                                                                className="text-[12px] px-1.5 py-0.5 rounded-[4px] shrink-0 border"
                                                                style={{
                                                                    borderColor: !isResolved && pit.priority >= 8 ? 'var(--status-warn)' : 'var(--border)',
                                                                    color: !isResolved && pit.priority >= 8 ? 'var(--status-warn)' : 'var(--text-muted)',
                                                                }}
                                                            >
                                                                {`P${pit.priority}`}
                                                            </span>
                                                        </div>

                                                        {/* Aligned SVG Track */}
                                                        <div className="relative h-12 shrink-0" style={{ width: trackWidth }}>
                                                            {/* Vertical chapter gridlines */}
                                                            {episodes.map((ep, i) => (
                                                                <div
                                                                    key={ep.id}
                                                                    className="absolute top-0 bottom-0 border-r pointer-events-none"
                                                                    style={{
                                                                        left: i * colWidth,
                                                                        width: colWidth,
                                                                        borderColor: 'var(--border-subtle)',
                                                                    }}
                                                                />
                                                            ))}

                                                            <svg
                                                                width={trackWidth}
                                                                height={48}
                                                                role="img"
                                                                aria-label={t('pit.trackAria', { title: pit.title })}
                                                                className="block relative z-10"
                                                            >
                                                                {/* Horizontal lifecycle track */}
                                                                {endX > startX && (
                                                                    <line
                                                                        x1={startX}
                                                                        y1={24}
                                                                        x2={endX}
                                                                        y2={24}
                                                                        stroke={lineStroke}
                                                                        strokeWidth={isSelected ? 2.4 : 1.8}
                                                                        strokeDasharray={isResolved ? undefined : '4 3'}
                                                                    />
                                                                )}

                                                                {/* Planted marker */}
                                                                <circle
                                                                    cx={startX}
                                                                    cy={24}
                                                                    r={4.5}
                                                                    fill={lineStroke}
                                                                    stroke={isSelected ? 'var(--accent)' : 'var(--bg-panel)'}
                                                                    strokeWidth={isSelected ? 2 : 1.5}
                                                                />

                                                                {/* Clue progression markers */}
                                                                {pit.clues.map((cl, ci) => {
                                                                    const cx = xForEpisodeNum(cl.episode_number, 0)
                                                                    return (
                                                                        <Tooltip
                                                                            key={ci}
                                                                            content={cl.episode_number
                                                                                ? t('clue.tooltipWithEpisode', { number: cl.episode_number, text: cl.text })
                                                                                : t('clue.tooltip', { text: cl.text })}
                                                                        >
                                                                            <polygon
                                                                                points={`${cx},18 ${cx + 5},24 ${cx},30 ${cx - 5},24`}
                                                                                fill="var(--bg-panel)"
                                                                                stroke="var(--text-primary)"
                                                                                strokeWidth={1.5}
                                                                            />
                                                                        </Tooltip>
                                                                    )
                                                                })}

                                                                {/* Resolved stop marker */}
                                                                {isResolved && endX >= startX && (
                                                                    <g>
                                                                        <circle
                                                                            cx={endX}
                                                                            cy={24}
                                                                            r={6}
                                                                            fill="var(--bg-panel)"
                                                                            stroke="var(--status-ok)"
                                                                            strokeWidth={1.6}
                                                                        />
                                                                        <circle cx={endX} cy={24} r={2.4} fill="var(--status-ok)" />
                                                                    </g>
                                                                )}
                                                            </svg>
                                                        </div>
                                                    </div>
                                                )
                                            })}
                                    </div>
                                )
                            })}
                        </div>
                    </div>
                )}
                {zoomFallback}
            </div>

            {/* INSPECTOR */}
            <div className="flex-1 lg:contents min-h-0 flex flex-col max-lg:[&>aside]:w-full!">
                <ResizableInspector
                    title={t('pit.inspectorTitle')}
                    subtitle={selectedPit ? `P${selectedPit.priority}` : undefined}
                >
                    {selectedPit ? (
                        <div className="space-y-1">
                            <div className="space-y-2">
                                <div className="flex items-center gap-2 text-[12px]">
                                    <span
                                        className="px-1.5 py-0.5 rounded-[4px] border font-medium"
                                        style={{
                                            borderColor: selectedPit.status === 'resolved' ? 'var(--status-ok)' : 'var(--border)',
                                            color: selectedPit.status === 'resolved' ? 'var(--status-ok)' : 'var(--text-secondary)',
                                        }}
                                    >
                                        {selectedPit.status === 'resolved' ? t('pit.statusResolved') : t('pit.statusOpen')}
                                    </span>
                                    <span className="mf-num" style={{ color: 'var(--text-muted)' }}>{t('pit.inspectorPriority', { priority: selectedPit.priority })}</span>
                                </div>
                                <h3 className="mf-title text-[18px] m-0 leading-snug">
                                    {selectedPit.title}
                                </h3>
                            </div>

                            <div className="space-y-2 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                                <SectionHead>{t('pit.details')}</SectionHead>
                                <p className="text-[14px] leading-[1.7] m-0" style={{ color: 'var(--text-secondary)' }}>
                                    {selectedPit.description}
                                </p>
                            </div>

                            {selectedPit.trigger_hint && (
                                <div className="space-y-2 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                                    <SectionHead>{t('pit.trigger')}</SectionHead>
                                    <div className="text-[14px] leading-[1.7]" style={{ color: 'var(--text-primary)' }}>
                                        {selectedPit.trigger_hint}
                                    </div>
                                </div>
                            )}

                            {/* Manuscript Source Links */}
                            <div className="space-y-2 py-3 border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                                <SectionHead>{t('pit.sources')}</SectionHead>
                                <ul className="m-0 p-0 list-none">
                                    {selectedPit.introduced_episode_number !== null &&
                                        epByNum.get(selectedPit.introduced_episode_number) && (
                                            <li className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        navigate(
                                                            `/projects/${projectId}/episodes/${
                                                                epByNum.get(selectedPit.introduced_episode_number!)!.id
                                                            }`,
                                                        )
                                                    }
                                                    className="w-full -mx-2 px-2 py-2 rounded border-0 bg-transparent text-left flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--bg-hover)] text-[13px]"
                                                    style={{ color: 'var(--accent)' }}
                                                >
                                                    <span className="truncate">{t('pit.plantedIn', { number: selectedPit.introduced_episode_label })}</span>
                                                    <IconExternal size={12} />
                                                </button>
                                            </li>
                                        )}
                                    {selectedPit.resolved_episode_number !== null &&
                                        epByNum.get(selectedPit.resolved_episode_number) && (
                                            <li className="border-b" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <button
                                                    type="button"
                                                    onClick={() =>
                                                        navigate(
                                                            `/projects/${projectId}/episodes/${
                                                                epByNum.get(selectedPit.resolved_episode_number!)!.id
                                                            }`,
                                                        )
                                                    }
                                                    className="w-full -mx-2 px-2 py-2 rounded border-0 bg-transparent text-left flex items-center justify-between gap-2 cursor-pointer transition-colors hover:bg-[var(--bg-hover)] text-[13px]"
                                                    style={{ color: 'var(--accent)' }}
                                                >
                                                    <span className="truncate mf-num">{t('pit.resolvedIn', { number: selectedPit.resolved_episode_label })}</span>
                                                    <IconExternal size={12} />
                                                </button>
                                            </li>
                                        )}
                                </ul>
                            </div>

                            {/* Clue Progression List */}
                            <div className="space-y-2 py-3">
                                <SectionHead>{t('pit.clueNodes', { count: selectedPit.clues.length })}</SectionHead>
                                {selectedPit.clues.length === 0 ? (
                                    <div className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                                        {t('pit.noClues')}
                                    </div>
                                ) : (
                                    <ul className="m-0 p-0 list-none">
                                        {selectedPit.clues.map((c, idx) => (
                                            <li key={idx} className="space-y-0.5 py-2 border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                                <div className="text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                                    {c.episode_number ? t('common:episode.numbered', { number: c.episode_number }) : t('clue.fallbackLabel')}
                                                </div>
                                                <div className="text-[13px] leading-[1.6]" style={{ color: 'var(--text-secondary)' }}>
                                                    {c.text}
                                                </div>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                        </div>
                    ) : (
                        <div className="mf-empty">
                            <div className="mf-empty-title text-[14px]">{t('pit.emptySelectionTitle')}</div>
                            <div className="text-[13px]">{t('pit.emptySelectionDescription')}</div>
                        </div>
                    )}
                </ResizableInspector>
            </div>
        </div>
    )
}
