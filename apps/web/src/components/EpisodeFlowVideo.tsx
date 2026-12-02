import { browserStatus } from './FlowBrowserPair'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Popconfirm, Select, TextArea } from '@douyinfe/semi-ui'
import { flowService } from '@/services/flow'
import type { FlowOptions, FlowRun } from '@/services/flow'
import { storageFileUrl } from '@/services/project'
import { IconExternal } from '@/components/StudioIcons'

const active = (r: FlowRun) => r.status === 'queued' || r.status === 'running'
const statusText = { queued: 'runStatus.queued', running: 'runStatus.running', succeeded: 'runStatus.succeeded', failed: 'runStatus.failed' } as const

export default function EpisodeFlowVideo({ episodeId }: { episodeId: string }) {
    const { t, i18n } = useTranslation('episode')
    const cache = useQueryClient()
    const [provider, setProvider] = useState('')
    const [options, setOptions] = useState<FlowOptions>({ model: 'veo-3.1-lite', aspect_ratio: 'landscape', pages_per_clip: 2 })
    const [edits, setEdits] = useState<{ plan: string; prompts: Record<number, string> }>({ plan: '', prompts: {} })
    const connections = useQuery({ queryKey: ['flow-accounts'], queryFn: flowService.accounts, refetchInterval: 7000 })
    const accounts = connections.data || []
    const account = accounts.find(a => a.id === provider || (!provider && accounts.length === 1))
    let settingsPath = '/models#flow-accounts'
    if (account) settingsPath = `/models?flow=${encodeURIComponent(account.id)}`
    else if (connections.isSuccess && !accounts.length) settingsPath = '/models?flow=new'
    const preview = useQuery({
        queryKey: ['flow-plan', episodeId, options], queryFn: () => flowService.plan(episodeId, options), retry: false,
    })
    const historyKey = ['flow-runs', episodeId]
    const history = useQuery({
        queryKey: historyKey, queryFn: () => flowService.runs(episodeId),
        refetchInterval: q => q.state.data?.some(active) ? 3500 : false,
    })
    const plan = preview.data
    const prompts = plan?.shots.map((s, i) => (edits.plan === plan.plan_id ? edits.prompts[i] : undefined) ?? s.prompt) || []
    const refresh = (run: FlowRun) => {
        cache.setQueryData<FlowRun[]>(historyKey, prev => [run, ...(prev || []).filter(r => r.id !== run.id)])
        cache.invalidateQueries({ queryKey: historyKey })
        cache.invalidateQueries({ queryKey: ['generation-runs', episodeId] })
    }
    const start = useMutation({
        mutationFn: (mode: FlowRun['mode']) => flowService.start(episodeId, {
            ...options, mode, provider_id: account!.id, connection_id: account!.connection_id!, plan_id: plan!.plan_id,
            prompts: mode === 'video' ? prompts : undefined, request_id: globalThis.crypto?.randomUUID?.(),
        }),
        onSuccess: refresh,
        onError: () => { preview.refetch(); history.refetch(); connections.refetch() },
    })
    const resume = useMutation({
        mutationFn: (r: FlowRun) => flowService.resume(episodeId, r.id, account!.id, r.uncertain),
        onSuccess: refresh,
        onError: () => { history.refetch(); connections.refetch() },
    })
    const busy = start.isPending || resume.isPending || !!history.data?.some(active)
    const ready = account?.status === 'ready' && !!account.connection_id
    const disabled = busy || !ready || !plan?.shots.length || !history.isSuccess
    const refs = new Map(plan?.sources.map(s => [s.key, s]))

    const failureDetails = (run: FlowRun) => {
        if (run.status !== 'failed') return null
        const reason = run.error && <p className="text-[var(--status-error)]">{run.error}</p>
        if (run.legacy || !connections.isSuccess) return reason
        const original = accounts.find(a => a.id === run.provider_id && a.connection_id === run.connection_id)
        if (!original) {
            const restartSync = run.mode === 'sync' && run.id === history.data?.[0]?.id
            return <>
                <p>{t('flow.originalRemoved')}{run.mode === 'video' && t('flow.checkOriginalFirst')}</p>
                {restartSync && <Button size="small" disabled={disabled} onClick={() => start.mutate('sync')}>
                    {t('flow.resync')}
                </Button>}
            </>
        }
        if (account?.id !== original.id) return <>{reason}<p>{t('flow.selectOriginal', { name: original.name })}</p></>
        if (!ready) return <>{reason}<p>{t('flow.reopenTab')}</p></>
        return <>{reason}{run.uncertain ? (
            <Popconfirm title={t('flow.uncertainTitle')} content={t('flow.uncertainContent')}
                onConfirm={() => resume.mutate(run)}>
                <Button size="small" disabled={busy}>{t('flow.resubmit')}</Button>
            </Popconfirm>
        ) : <Button size="small" disabled={busy} onClick={() => resume.mutate(run)}>{t('flow.resume')}</Button>}</>
    }

    return (
        <section className="mx-auto max-w-[960px] space-y-6 px-6 py-6 text-[14px]">
            <div className="flex flex-wrap items-end gap-4">
                <label className="grid gap-1 text-[13px] font-medium">{t('flow.connection')}
                    <Select aria-label={t('flow.connection')} value={account?.id} onChange={v => setProvider(String(v))}
                        placeholder={accounts.length ? t('flow.connectionPlaceholder') : t('flow.connectionNone')} style={{ minWidth: 196 }}
                        optionList={accounts.map(a => ({ value: a.id, label: a.name + t('flow.connectionSeparator') + browserStatus(a.status) }))} />
                </label>
                <label className="grid gap-1 text-[13px] font-medium">{t('flow.model')}
                    <Select aria-label={t('flow.model')} value={options.model} onChange={v => setOptions({ ...options, model: v as FlowOptions['model'] })}
                        optionList={[{ value: 'veo-3.1-lite', label: 'Veo 3.1 Lite' }, { value: 'omni-flash-1.2', label: 'Omni 1.2 Flash' }]} />
                </label>
                <label className="grid gap-1 text-[13px] font-medium">{t('flow.aspect')}
                    <Select aria-label={t('flow.aspect')} value={options.aspect_ratio} onChange={v => setOptions({ ...options, aspect_ratio: v as FlowOptions['aspect_ratio'] })}
                        optionList={[{ value: 'landscape', label: t('flow.aspectLandscape') }, { value: 'portrait', label: t('flow.aspectPortrait') }]} />
                </label>
                <label className="grid gap-1 text-[13px] font-medium">{t('flow.pacing')}
                    <Select aria-label={t('flow.pacing')} value={options.pages_per_clip} onChange={v => setOptions({ ...options, pages_per_clip: Number(v) as 1 | 2 })}
                        optionList={[{ value: 1, label: t('flow.pacingOne') }, { value: 2, label: t('flow.pacingTwo') }]} />
                </label>
                <Link to={settingsPath} className="mf-link">{t('flow.settings')}</Link>
            </div>
            {!!history.data?.length && <h3 className="m-0 text-[13px] font-semibold text-[var(--text-primary)]">{t('flow.tasks')}</h3>}
            {history.data?.map(r => (
                <article key={r.id} className="space-y-2 border-b border-[var(--border)] pb-4">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                        <strong className="font-semibold text-[var(--text-primary)]">{r.mode === 'sync' ? t('flow.sync') : r.model}</strong>
                        <span className="text-[var(--text-secondary)]">{r.waiting_for === 'upload_rights' ? t('flow.waitingRights') : t(statusText[r.status])}</span>
                        <span className="mf-num ml-auto text-[12px] text-[var(--text-muted)]">{new Date(r.created_at).toLocaleString(i18n.language)}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[var(--text-secondary)]">
                        <span className="mf-num">{t('flow.synced', { synced: r.synced, sources: r.sources })}</span>
                        {r.mode === 'video' && <span className="mf-num">{t('flow.completed', { completed: r.completed, clips: r.clips })}</span>}
                        {r.remote_id && !r.legacy && <a className="mf-link inline-flex items-center gap-1" target="_blank" rel="noreferrer"
                            href={r.project_url || `https://flow.google.com/project/${encodeURIComponent(r.remote_id)}`}>{r.project_title || t('flow.openProject')}<IconExternal size={13} /></a>}
                    </div>
                    {r.waiting_for === 'upload_rights' && <p role="status" className="m-0">{t('flow.rightsHint')}</p>}
                    {failureDetails(r)}
                    {r.output_key && <>
                        <video className="block w-full max-w-2xl rounded-lg" controls preload="metadata" src={storageFileUrl(r.output_key)} />
                        <a className="mf-link" href={storageFileUrl(r.output_key)} download>{t('flow.download')}</a>
                    </>}
                </article>
            ))}
            {preview.isPending ? (
                <div className="space-y-3" aria-busy="true">
                    <div className="mf-skeleton h-5 w-48" />
                    <div className="mf-skeleton h-4 w-full" />
                    <div className="mf-skeleton h-4 w-3/4" />
                </div>
            ) : preview.isError ? (
                <div className="flex items-center gap-3 rounded-lg bg-[var(--status-danger-soft)] px-4 py-3 text-[var(--status-danger)]">
                    <span>{t('flow.planError')}</span>
                    <Button size="small" theme="light" onClick={() => preview.refetch()}>{t('flow.planRetry')}</Button>
                </div>
            ) : !plan?.shots.length ? (
                <div className="mf-empty">
                    <div className="mf-empty-title">{t('flow.planEmpty')}</div>
                </div>
            ) : (
                <>
                    <div className="flex flex-wrap items-center justify-between gap-3 border-y border-[var(--border)] py-3">
                        <div>
                            <strong className="mf-num font-semibold text-[var(--text-primary)]">{t('flow.shots', { count: plan.shots.length, seconds: plan.shots.length * 8 })}</strong>
                            <p className="text-[12px] text-[var(--text-muted)] mt-1 mb-0 leading-[1.7]">
                                {t('flow.planHint', { count: plan.sources.length, shots: plan.shots.length })}
                            </p>
                        </div>
                        <div className="flex gap-2">
                            <Button theme="light" disabled={disabled} onClick={() => start.mutate('sync')}>{t('flow.syncOnly')}</Button>
                            <Button theme="solid" disabled={disabled || prompts.some(p => !p.trim())}
                                loading={start.isPending} onClick={() => start.mutate('video')}>{t('flow.generate')}</Button>
                        </div>
                    </div>
                    <div className="space-y-2">
                        {plan.shots.map((shot, i) => (
                            <details key={plan.plan_id + i} className="rounded-lg border border-[var(--border)] px-3 py-2">
                                <summary className="cursor-pointer text-[13px] font-medium text-[var(--text-primary)]">{t('flow.shotSummary', { number: i + 1, label: shot.label })}</summary>
                                <div className="flex gap-2 flex-wrap my-3">
                                    {shot.references.map(key => (
                                        <figure key={key} className="m-0">
                                            <img src={storageFileUrl(key)} alt={refs.get(key)?.label} loading="lazy"
                                                className="h-20 w-16 object-contain rounded bg-[var(--bg-elevated)]" />
                                            <figcaption className="text-[12px] text-[var(--text-muted)]">{refs.get(key)?.label}</figcaption>
                                        </figure>
                                    ))}
                                </div>
                                <TextArea aria-label={t('flow.promptAria', { number: i + 1 })} value={prompts[i]} maxLength={4000} rows={5}
                                    onChange={v => setEdits(prev => ({ plan: plan.plan_id,
                                        prompts: { ...(prev.plan === plan.plan_id ? prev.prompts : {}), [i]: v } }))} />
                            </details>
                        ))}
                    </div>
                </>
            )}
        </section>
    )
}
