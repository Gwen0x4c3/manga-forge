import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useQuery } from '@tanstack/react-query'
import { Button, Select, Table, Tag, Tooltip } from '@douyinfe/semi-ui'
import { usageService } from '@/services/project'
import type { UsageByModelItem, UsageRecordItem } from '@/services/project'
import { IconRefresh } from "@/components/StudioIcons"

const NA = () => <span className="text-[var(--text-muted)]">-</span>
const DASH = <span className="text-[var(--text-muted)]">-</span>

interface Props {
    projectId?: string
    episodeId?: string
}

const OP_LABELS = {
    understand: 'op.understand',
    understand_novel_chapter: 'op.understand_novel_chapter',
    novel_storyboard: 'op.novel_storyboard',
    novel_design: 'op.novel_design',
    recognize_novel_illustration: 'op.recognize_novel_illustration',
    analyze_novel_style: 'op.analyze_novel_style',
    novel_lettering: 'op.novel_lettering',
    script: 'op.script',
    script_retry: 'op.script_retry',
    consistency_check: 'op.consistency_check',
    story_qa: 'op.story_qa',
    render_plan: 'op.render_plan',
    summarize_compress: 'op.summarize_compress',
    embedding: 'op.embedding',
    image_generate: 'op.image_generate',
    image_inpaint: 'op.image_inpaint',
    llm_chat: 'op.llm_chat',
} as const

const KIND_LABELS = {
    llm: 'kind.llm',
    image: 'kind.image',
    embedding: 'kind.embedding',
} as const
const KIND_COLORS: Record<string, 'blue' | 'orange' | 'grey'> = {
    llm: 'blue',
    image: 'grey',
    embedding: 'grey',
}

export function formatTokens(n: number): string {
    if (!n) return '0'
    if (n >= 1_000_000_000) return `${(n / 1_000_000_000).toFixed(2)} B`
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)} M`
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)} K`
    return String(n)
}

export function formatDuration(ms: number): string {
    if (!ms) return '0 ms'
    if (ms < 1000) return `${ms} ms`
    if (ms < 60_000) return `${(ms / 1000).toFixed(2)} s`
    const mins = Math.floor(ms / 60_000)
    const secs = ((ms % 60_000) / 1000).toFixed(1)
    return `${mins}m ${secs}s`
}

export default function UsagePanel({ projectId, episodeId }: Props) {
    const { t, i18n } = useTranslation('usage')
    const kindLabel = (k: string) => (k in KIND_LABELS ? t(KIND_LABELS[k as keyof typeof KIND_LABELS]) : k)
    const opLabel = (op: string) => (op in OP_LABELS ? t(OP_LABELS[op as keyof typeof OP_LABELS]) : op)
    const navigate = useNavigate()
    const [days, setDays] = useState<number | undefined>(undefined)
    const [kindFilter, setKindFilter] = useState<string | undefined>(undefined)
    const [modelFilter, setModelFilter] = useState<string | undefined>(undefined)
    const [page, setPage] = useState(1)
    const [pageSize, setPageSize] = useState(30)

    const {
        data: summary,
        isLoading: summaryLoading,
        isError: summaryError,
        refetch: refetchSummary,
        isFetching: summaryFetching,
    } = useQuery({
        queryKey: ['usage-summary', projectId, episodeId, days],
        queryFn: () => usageService.summary({ project_id: projectId, episode_id: episodeId, days }),
    })

    const {
        data: recordsData,
        isLoading: recordsLoading,
        isError: recordsError,
        refetch: refetchRecords,
        isFetching: recordsFetching,
    } = useQuery({
        queryKey: ['usage-records', projectId, episodeId, kindFilter, modelFilter, page, pageSize],
        queryFn: () =>
            usageService.records({
                project_id: projectId,
                episode_id: episodeId,
                kind: kindFilter,
                model: modelFilter,
                page,
                page_size: pageSize,
            }),
    })

    const totals = summary?.totals
    const byModel = summary?.by_model || []
    const daily = summary?.daily || []
    const records = recordsData?.items || []
    const maxDailyTokens = Math.max(1, ...daily.map((d) => d.total_tokens))

    const modelOptions = Array.from(new Set(byModel.map((m) => m.model)))

    const modelColumns = [
        {
            title: t('col.model'),
            dataIndex: 'model',
            key: 'model',
            render: (m: string, r: UsageByModelItem) => (
                <div className="space-y-0.5">
                    <div className="text-[13px] font-semibold text-[var(--text-primary)]">{m}</div>
                    <div className="text-[12px] text-[var(--text-muted)]">{r.provider}</div>
                </div>
            ),
        },
        {
            title: t('col.kind'),
            dataIndex: 'kind',
            key: 'kind',
            width: 96,
            render: (k: string) => {
                const meta = { label: kindLabel(k), color: KIND_COLORS[k] || 'grey' as const }
                return (
                    <Tag size="small" color={meta.color}>
                        {meta.label}
                    </Tag>
                )
            },
        },
        {
            title: t('col.calls'),
            dataIndex: 'calls',
            key: 'calls',
            width: 90,
            render: (c: number, r: UsageByModelItem) => (
                <span className="mf-num whitespace-nowrap text-[13px] text-[var(--text-primary)]">
                    {c}
                    {r.failed_calls > 0 && (
                        <span className="text-[var(--status-danger)] ml-1">{t('col.callsFailed', { count: r.failed_calls })}</span>
                    )}
                </span>
            ),
        },
        {
            title: t('col.inputTokens'),
            dataIndex: 'input_tokens',
            key: 'input_tokens',
            width: 115,
            render: (v: number) => (
                <Tooltip content={v.toLocaleString(i18n.language)}>
                    <span className="mf-num text-[13px] text-[var(--text-primary)]">{formatTokens(v)}</span>
                </Tooltip>
            ),
        },
        {
            title: t('col.outputTokens'),
            dataIndex: 'output_tokens',
            key: 'output_tokens',
            width: 115,
            render: (v: number) => (
                <Tooltip content={v.toLocaleString(i18n.language)}>
                    <span className="mf-num text-[13px] text-[var(--text-primary)]">{formatTokens(v)}</span>
                </Tooltip>
            ),
        },
        {
            title: t('col.cacheReadWrite'),
            key: 'cache',
            width: 155,
            render: (_: unknown, r: UsageByModelItem) =>
                r.kind === 'image' ? (
                    <NA />
                ) : (
                    <Tooltip
                        content={t('tooltip.cacheReadWrite', { read: r.cache_read_tokens.toLocaleString(i18n.language), write: r.cache_write_tokens.toLocaleString(i18n.language) })}
                    >
                        <span className="mf-num text-[13px] text-[var(--text-secondary)]">
                            {formatTokens(r.cache_read_tokens)} / {formatTokens(r.cache_write_tokens)}
                        </span>
                    </Tooltip>
                ),
        },
        {
            title: t('col.cacheRate'),
            dataIndex: 'cache_hit_rate',
            key: 'cache_hit_rate',
            width: 92,
            render: (rate: number, r: UsageByModelItem) =>
                r.kind === 'image' ? (
                    <NA />
                ) : (
                    <span
                        className="mf-num text-[13px] font-semibold"
                        style={{ color: rate >= 40 ? 'var(--status-ok)' : 'var(--text-secondary)' }}
                    >
                        {rate.toFixed(1)}%
                    </span>
                ),
        },
        {
            title: t('col.images'),
            dataIndex: 'image_count',
            key: 'image_count',
            width: 84,
            render: (n: number) => (
                <span className="mf-num text-[13px] text-[var(--text-primary)]">{n > 0 ? t('imagesCount', { count: n }) : '-'}</span>
            ),
        },
        {
            title: t('col.avgDuration'),
            dataIndex: 'avg_duration_ms',
            key: 'avg_duration_ms',
            width: 100,
            render: (ms: number) => (
                <span className="mf-num text-[13px] text-[var(--text-secondary)]">{formatDuration(ms)}</span>
            ),
        },
    ]

    const recordColumns = [
        {
            title: t('col.time'),
            dataIndex: 'created_at',
            key: 'created_at',
            width: 148,
            render: (ts: string) => (
                <span className="mf-num text-[12px] text-[var(--text-muted)]">
                    {new Date(ts).toLocaleString(i18n.language)}
                </span>
            ),
        },
        {
            title: t('col.kindOp'),
            key: 'op',
            width: 170,
            render: (_: unknown, r: UsageRecordItem) => {
                const meta = { label: kindLabel(r.kind), color: KIND_COLORS[r.kind] || 'grey' as const }
                return (
                    <div className="flex items-center gap-1.5 flex-wrap">
                        <Tag size="small" color={meta.color}>
                            {meta.label}
                        </Tag>
                        <span className="text-xs text-[var(--text-primary)]">
                            {opLabel(r.operation)}
                        </span>
                    </div>
                )
            },
        },
        {
            title: t('col.model'),
            dataIndex: 'model',
            key: 'model',
            width: 180,
            render: (m: string, r: UsageRecordItem) => (
                <div className="min-w-0">
                    <div className="text-[13px] text-[var(--text-primary)] truncate" title={m}>
                        {m}
                    </div>
                    <div className="text-[12px] text-[var(--text-muted)]">{r.provider}</div>
                </div>
            ),
        },
        ...(!projectId
            ? [
                  {
                      title: t('col.scope'),
                      key: 'scope',
                      width: 180,
                      render: (_: unknown, r: UsageRecordItem) =>
                          r.project_id ? (
                              <button
                                  type="button"
                                  onClick={() =>
                                      navigate(
                                          r.episode_id
                                              ? `/projects/${r.project_id}/episodes/${r.episode_id}`
                                              : `/projects/${r.project_id}?view=episodes`,
                                      )
                                  }
                                  className="min-h-8 text-left cursor-pointer truncate max-w-[170px] text-[12px] text-[var(--text-secondary)] hover:text-[var(--accent)]"
                              >
                                  {r.project_title || r.project_id.slice(0, 8)}
                                  <span>{r.episode_label ? t('episodeLabel', { label: r.episode_label }) : '-'}</span>
                              </button>
                          ) : (
                              <span className="text-xs text-[var(--text-muted)]">-</span>
                          ),
                  },
              ]
            : [
                  {
                      title: t('col.episode'),
                      key: 'ep',
                      width: 120,
                      render: (_: unknown, r: UsageRecordItem) => {
                          const pid = r.meta?.panel_id ? String(r.meta.panel_id) : ''
                          return (
                              <span className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
                                  <span>{r.episode_label ? t('episodeLabel', { label: r.episode_label }) : '-'}</span>
                                  {pid && <span className="mf-num">{pid}</span>}
                              </span>
                          )
                      },
                  },
              ]),
        {
            title: t('col.input'),
            key: 'input',
            width: 90,
            render: (_: unknown, r: UsageRecordItem) =>
                r.kind === 'image' ? <NA /> : (
                    <Tooltip content={r.input_tokens.toLocaleString(i18n.language)}>
                        <span className="mf-num text-[13px] text-[var(--text-primary)]">{formatTokens(r.input_tokens)}</span>
                    </Tooltip>
                ),
        },
        {
            title: t('col.output'),
            key: 'output',
            width: 90,
            render: (_: unknown, r: UsageRecordItem) =>
                r.kind === 'image' ? <NA /> : (
                    <Tooltip content={r.output_tokens.toLocaleString(i18n.language)}>
                        <span className="mf-num text-[13px] text-[var(--text-primary)]">{formatTokens(r.output_tokens)}</span>
                    </Tooltip>
                ),
        },
        {
            title: t('col.cacheRead'),
            key: 'cache_read',
            width: 92,
            render: (_: unknown, r: UsageRecordItem) =>
                r.kind === 'image' ? <NA /> : (
                    <Tooltip content={r.cache_read_tokens.toLocaleString(i18n.language)}>
                        <span className="mf-num text-[13px] text-[var(--text-secondary)]">{formatTokens(r.cache_read_tokens)}</span>
                    </Tooltip>
                ),
        },
        {
            title: t('col.cacheWrite'),
            key: 'cache_write',
            width: 92,
            render: (_: unknown, r: UsageRecordItem) =>
                r.kind === 'image' ? <NA /> : (
                    <Tooltip content={r.cache_write_tokens.toLocaleString(i18n.language)}>
                        <span className="mf-num text-[13px] text-[var(--text-secondary)]">{formatTokens(r.cache_write_tokens)}</span>
                    </Tooltip>
                ),
        },
        {
            title: t('col.cacheRate'),
            key: 'hit_rate',
            width: 84,
            render: (_: unknown, r: UsageRecordItem) => {
                if (r.kind === 'image') return <NA />
                const rate = r.cache_hit_rate || 0
                return (
                    <span className="mf-num text-[13px]" style={{ color: rate > 0 ? 'var(--status-ok)' : 'var(--text-secondary)' }}>
                        {rate.toFixed(1)}%
                    </span>
                )
            },
        },
        {
            title: t('col.reasoning'),
            key: 'reasoning',
            width: 84,
            render: (_: unknown, r: UsageRecordItem) => {
                if (r.kind === 'image') return <NA />
                const reasoning = Number(r.meta?.reasoning_tokens || 0)
                return reasoning > 0 ? (
                    <span className="mf-num text-[13px] text-[var(--text-muted)]">{formatTokens(reasoning)}</span>
                ) : DASH
            },
        },
        {
            title: t('col.detail'),
            key: 'detail',
            render: (_: unknown, r: UsageRecordItem) => {
                if (r.kind !== 'image') return <NA />
                const refs = Number(r.meta?.references || 0)
                const preview = r.meta?.prompt_preview ? String(r.meta.prompt_preview) : ''
                return (
                    <div className="space-y-0.5 text-[12px]">
                        <div className="flex flex-wrap items-center gap-x-3 text-[var(--text-primary)]">
                            <span className="mf-num">{t('imagesCount', { count: r.image_count })}</span>
                            <span className="mf-num">{r.image_size || '1024x1024'}</span>
                            {refs > 0 && <span className="mf-num">{t('refImages', { count: refs })}</span>}
                        </div>
                        {preview && (
                            <div className="truncate max-w-md text-[var(--text-muted)]" title={preview}>
                                {preview}
                            </div>
                        )}
                    </div>
                )
            },
        },
        {
            title: t('col.duration'),
            dataIndex: 'duration_ms',
            key: 'duration_ms',
            width: 90,
            render: (ms: number) => (
                <span className="mf-num text-[13px] text-[var(--text-primary)]">{formatDuration(ms)}</span>
            ),
        },
        {
            title: t('col.status'),
            dataIndex: 'status',
            key: 'status',
            width: 82,
            render: (st: string, r: UsageRecordItem) =>
                st === 'succeeded' ? (
                    <span className="mf-num text-[12px]" style={{ color: 'var(--status-ok)' }}>
                        OK
                    </span>
                ) : (
                    <Tooltip content={r.error || t('tooltip.fail')}>
                        <span className="mf-num text-[12px] text-[var(--status-danger)] cursor-help">FAIL</span>
                    </Tooltip>
                ),
        },
    ]

    return (
        <div className="space-y-6">
            {/* Top Controls Strip */}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Select
                        size="small"
                        value={days ?? 0}
                        onChange={(v) => {
                            const n = Number(v)
                            setDays(n > 0 ? n : undefined)
                        }}
                        style={{ width: 120 }}
                    >
                        <Select.Option value={0}>{t('range.all')}</Select.Option>
                        <Select.Option value={7}>{t('range.last7')}</Select.Option>
                        <Select.Option value={30}>{t('range.last30')}</Select.Option>
                    </Select>
                    <span className="text-[12px] text-[var(--text-muted)]">
                        {t('totalDuration')} <span className="mf-num">{formatDuration(totals?.total_duration_ms || 0)}</span>
                    </span>
                </div>
                <Button
                    size="small"
                    icon={<IconRefresh />}
                    loading={summaryFetching || recordsFetching}
                    onClick={() => {
                        refetchSummary()
                        refetchRecords()
                    }}
                >
                    {t('refresh')}
                </Button>
            </div>

            {summaryError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--status-danger-soft)] px-3 py-2 text-[13px] text-[var(--status-danger)]">
                    <span>{t('loadFailedSummary')}</span>
                    <Button size="small" theme="light" onClick={() => refetchSummary()}>{t('retry')}</Button>
                </div>
            )}

            {/* Stat row: figure + label pairs separated by vertical hairlines */}
            {summaryLoading ? (
                <div className="grid grid-cols-2 gap-6 xl:grid-cols-4">
                    {[0, 1, 2, 3].map((i) => (
                        <div key={i} className="space-y-2">
                            <div className="mf-skeleton h-3 w-20" />
                            <div className="mf-skeleton h-6 w-28" />
                            <div className="mf-skeleton h-3 w-24" />
                        </div>
                    ))}
                </div>
            ) : totals ? (
                <div className="grid grid-cols-2 gap-y-6 xl:grid-cols-4 xl:divide-x xl:divide-[var(--border)]">
                    <div className="space-y-1 pr-6">
                        <div className="mf-label">{t('stats.totalTokens')}</div>
                        <Tooltip content={t('stats.exactTotal', { count: (totals?.total_tokens || 0).toLocaleString(i18n.language) })}>
                            <div className="mf-num text-[20px] font-semibold text-[var(--text-primary)]">
                                {formatTokens(totals?.total_tokens || 0)}
                            </div>
                        </Tooltip>
                        <div className="flex flex-wrap gap-x-3 text-[12px] text-[var(--text-secondary)]">
                            <span>{t('stats.input')} <span className="mf-num">{formatTokens(totals?.input_tokens || 0)}</span></span>
                            <span>{t('stats.output')} <span className="mf-num">{formatTokens(totals?.output_tokens || 0)}</span></span>
                        </div>
                    </div>

                    <div className="space-y-1 xl:px-6">
                        <div className="mf-label">{t('stats.cacheHitRate')}</div>
                        <div className="flex items-baseline gap-2">
                            <span
                                className="mf-num text-[20px] font-semibold"
                                style={{
                                    color: (totals?.cache_hit_rate || 0) >= 30 ? 'var(--status-ok)' : 'var(--text-primary)',
                                }}
                            >
                                {(totals?.cache_hit_rate || 0).toFixed(1)}%
                            </span>
                            <span className="text-[12px] text-[var(--text-muted)]">{t('stats.cacheReadOverInput')}</span>
                        </div>
                        <div className="w-full h-1 rounded-full bg-[var(--bg-elevated)] overflow-hidden">
                            <div
                                className="h-full"
                                style={{
                                    width: `${Math.min(100, totals?.cache_hit_rate || 0)}%`,
                                    backgroundColor: 'var(--status-ok)',
                                }}
                            />
                        </div>
                        <div className="flex flex-wrap gap-x-3 text-[12px] text-[var(--text-secondary)]">
                            <span>{t('stats.cacheRead')} <span className="mf-num">{formatTokens(totals?.cache_read_tokens || 0)}</span></span>
                            <span>{t('stats.cacheWrite')} <span className="mf-num">{formatTokens(totals?.cache_write_tokens || 0)}</span></span>
                        </div>
                    </div>

                    <div className="space-y-1 xl:px-6">
                        <div className="mf-label">{t('stats.requests')}</div>
                        <div className="flex items-baseline gap-1.5">
                            <span className="mf-num text-[20px] font-semibold text-[var(--text-primary)]">
                                {totals?.llm_calls || 0}
                            </span>
                            <span className="text-[12px] text-[var(--text-muted)]">{t('stats.callsUnit')}</span>
                        </div>
                        <div className="flex flex-wrap gap-x-3 text-[12px] text-[var(--text-secondary)]">
                            <span>{t('stats.avgDuration')} <span className="mf-num">{formatDuration(totals?.avg_llm_duration_ms || 0)}</span></span>
                            {(totals?.embedding_calls || 0) > 0 && (
                                <span>{t('stats.embedCalls', { count: totals?.embedding_calls })}</span>
                            )}
                        </div>
                    </div>

                    <div className="space-y-1 xl:pl-6">
                        <div className="mf-label">{t('stats.imageRecords')}</div>
                        <div className="flex items-baseline gap-1.5">
                            <span className="mf-num text-[20px] font-semibold text-[var(--text-primary)]">
                                {totals?.total_images || 0}
                            </span>
                            <span className="text-[12px] text-[var(--text-muted)]">{t('stats.imagesUnit')}</span>
                        </div>
                        <div className="flex flex-wrap gap-x-3 text-[12px] text-[var(--text-secondary)]">
                            <span>{t('stats.imageCalls', { count: totals?.image_calls || 0 })}</span>
                            <span>{t('stats.avg')} <span className="mf-num">{formatDuration(totals?.avg_image_duration_ms || 0)}</span></span>
                            {(totals?.failed_calls || 0) > 0 && (
                                <span className="text-[var(--status-danger)]">{t('stats.failedCalls', { count: totals?.failed_calls })}</span>
                            )}
                        </div>
                    </div>
                </div>
            ) : null}

            {/* Daily Trend (when data exists) */}
            {daily.length > 0 && (
                <section className="space-y-2">
                    <h3 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        {t('trend.title')} <span className="mf-num text-[12px] font-normal text-[var(--text-muted)]">{t('trend.days', { count: daily.length })}</span>
                    </h3>
                    <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-panel)] p-4">
                        <div className="flex h-24 items-end gap-2 overflow-x-auto pb-1">
                            {daily.slice(-21).map((d) => {
                                const hPct = Math.max(6, Math.round((d.total_tokens / maxDailyTokens) * 100))
                                const cachePct =
                                    d.total_tokens > 0 ? Math.round((d.cache_read_tokens / d.total_tokens) * 100) : 0
                                return (
                                    <Tooltip
                                        key={d.date}
                                        content={t('trend.tooltip', { date: d.date, tokens: formatTokens(d.total_tokens), cacheRead: formatTokens(d.cache_read_tokens), count: d.llm_calls, images: d.image_count })}
                                    >
                                        <div className="flex flex-col items-center gap-1 min-w-[28px] flex-1 max-w-[48px] h-full justify-end">
                                            <div
                                                className="w-full rounded-[2px] relative overflow-hidden"
                                                style={{
                                                    height: `${hPct}%`,
                                                    backgroundColor: 'var(--accent)',
                                                }}
                                            >
                                                <div
                                                    className="absolute bottom-0 left-0 right-0"
                                                    style={{
                                                        height: `${Math.min(100, cachePct)}%`,
                                                        backgroundColor: 'var(--status-ok)',
                                                        opacity: 0.7,
                                                    }}
                                                />
                                            </div>
                                            <span className="mf-num text-[12px] text-[var(--text-muted)]">
                                                {d.date.slice(5)}
                                            </span>
                                        </div>
                                    </Tooltip>
                                )
                            })}
                        </div>
                        <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-[var(--text-secondary)]">
                            <span className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-[2px]" style={{ backgroundColor: 'var(--accent)' }} />{t('trend.legendTotal')}</span>
                            <span className="flex items-center gap-1.5"><span className="inline-block h-2 w-2 rounded-[2px]" style={{ backgroundColor: 'var(--status-ok)' }} />{t('trend.legendCache')}</span>
                        </div>
                    </div>
                </section>
            )}

            {/* Breakdown by Model */}
            <section className="space-y-2.5">
                <h3 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                    {t('byModel.title')} <span className="mf-num text-[12px] font-normal text-[var(--text-muted)]">{byModel.length}</span>
                </h3>
                <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-panel)] overflow-hidden">
                    {byModel.length === 0 ? (
                        <div className="mf-empty">
                            <div className="mf-empty-title">{t('byModel.emptyTitle')}</div>
                            <div>{t('byModel.emptyBody')}</div>
                        </div>
                    ) : (
                        <Table
                            size="small"
                            rowKey={(r?: UsageByModelItem) => `${r?.kind}-${r?.provider}-${r?.model}`}
                            columns={modelColumns}
                            dataSource={byModel}
                            pagination={false}
                        />
                    )}
                </div>
            </section>

            {/* Detailed Call & Image Generation Logs */}
            <section className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <h3 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        {t('records.title')} <span className="mf-num text-[12px] font-normal text-[var(--text-muted)]">{recordsData?.total || 0}</span>
                    </h3>
                    <div className="flex flex-wrap items-center gap-2">
                        <Select
                            size="small"
                            value={kindFilter || ''}
                            onChange={(v) => {
                                setKindFilter(v ? String(v) : undefined)
                                setPage(1)
                            }}
                            style={{ width: 120 }}
                        >
                            <Select.Option value="">{t('records.allKinds')}</Select.Option>
                            <Select.Option value="llm">{t('records.onlyLlm')}</Select.Option>
                            <Select.Option value="image">{t('records.onlyImage')}</Select.Option>
                            <Select.Option value="embedding">{t('records.onlyEmbedding')}</Select.Option>
                        </Select>
                        <Select
                            size="small"
                            value={modelFilter || ''}
                            onChange={(v) => {
                                setModelFilter(v ? String(v) : undefined)
                                setPage(1)
                            }}
                            style={{ width: 180 }}
                        >
                            <Select.Option value="">{t('records.allModels')}</Select.Option>
                            {modelOptions.map((m) => (
                                <Select.Option key={m} value={m}>
                                    {m}
                                </Select.Option>
                            ))}
                        </Select>
                    </div>
                </div>

                {recordsError && (
                    <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--status-danger-soft)] px-3 py-2 text-[13px] text-[var(--status-danger)]">
                        <span>{t('records.loadFailed')}</span>
                        <Button size="small" theme="light" onClick={() => refetchRecords()}>{t('retry')}</Button>
                    </div>
                )}

                <div className="rounded-[var(--radius-lg)] border border-[var(--border)] bg-[var(--bg-panel)] overflow-hidden">
                    <Table
                        size="small"
                        rowKey="id"
                        loading={recordsLoading}
                        columns={recordColumns}
                        dataSource={records}
                        empty={<div className="mf-empty"><div className="mf-empty-title">{t('records.emptyTitle')}</div></div>}
                        pagination={{
                            currentPage: page,
                            pageSize,
                            total: recordsData?.total || 0,
                            showTotal: true,
                            onChange: (cp: number, ps: number) => {
                                setPage(cp)
                                setPageSize(ps)
                            },
                        }}
                    />
                </div>
            </section>
        </div>
    )
}
