import './models.css'
import PageHeader from '@/layouts/PageHeader'
import FlowBrowserPair, { browserStatus } from '@/components/FlowBrowserPair'
import { useEffect, useState } from 'react'
import { Link, useLocation, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Checkbox, Input, Modal, Popconfirm, Tag, Toast } from '@douyinfe/semi-ui'
import Select from '@/i18n/LocalizedSelect'
import { providerService } from '@/services/project'
import type { ModelProviderItem, ProviderPreset, RoleBindingItem } from '@/services/project'
import { IconDelete, IconEdit, IconPlus, IconRefresh, IconExternal } from '@/components/StudioIcons'

const ROLE_META = {
    main_llm: { title: 'roles.main_llm.title', subtitle: 'roles.main_llm.subtitle' },
    vision_llm: { title: 'roles.vision_llm.title', subtitle: 'roles.vision_llm.subtitle' },
    image_gen: { title: 'roles.image_gen.title', subtitle: 'roles.image_gen.subtitle' },
    embedding: { title: 'roles.embedding.title', subtitle: 'roles.embedding.subtitle' },
} as const

function roleMeta(role: string) {
    return role in ROLE_META ? ROLE_META[role as keyof typeof ROLE_META] : { title: '', subtitle: '' } as const
}

const CATEGORY_SECTIONS = [
    { key: 'aggregator', label: 'categories.aggregator' },
    { key: 'global', label: 'categories.global' },
    { key: 'china', label: 'categories.china' },
    { key: 'image', label: 'categories.image' },
    { key: 'custom', label: 'categories.custom' },
] as const

function formatCtx(ctx?: number | null): string {
    if (!ctx) return ''
    if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`
    return `${Math.round(ctx / 1000)}K`
}

export default function ModelsPage() {
    const queryClient = useQueryClient()
    const location = useLocation()
    const [searchParams, setSearchParams] = useSearchParams()
    const { data, isLoading, isError, refetch, isFetching } = useQuery({
        queryKey: ['providers-overview'],
        queryFn: () => providerService.overview(),
        refetchInterval: q => q.state.data?.providers.some(p => p.preset_key === 'google_flow_browser') ? 10000 : false,
    })

    // Modal state for Create / Edit provider
    const { t } = useTranslation('models')
    const [modalOpen, setModalOpen] = useState(false)
    const [editingProvider, setEditingProvider] = useState<ModelProviderItem | null>(null)
    const [activePreset, setActivePreset] = useState<ProviderPreset | null>(null)

    const [formName, setFormName] = useState('')
    const [formBaseUrl, setFormBaseUrl] = useState('')
    const [formCliCommand, setFormCliCommand] = useState('codex')
    const [formApiKey, setFormApiKey] = useState('')
    const isFlow = activePreset?.key === 'google_flow_browser'
    const isCodex = activePreset?.key === 'codex_imagegen'
    const dockerLauncher = data?.codex_commands?.includes(formCliCommand.trim()) ? formCliCommand.trim() : 'codex'
    const [formDefaultModel, setFormDefaultModel] = useState('')
    const [formModels, setFormModels] = useState<string[]>([])
    const [activateRoles, setActivateRoles] = useState<string[]>(['main_llm'])
    const [testing, setTesting] = useState(false)
    const [testResult, setTestResult] = useState<{ ok: boolean; latency_ms: number; message: string } | null>(null)
    const [openedFlowRequest, setOpenedFlowRequest] = useState<string>()

    // Per-role draft selections
    const [roleDrafts, setRoleDrafts] = useState<
        Record<string, { provider_id: string; model_id: string; concurrency: number }>
    >({})

    const presets = data?.presets || []
    const providers = data?.providers || []
    const roles = data?.roles || []
    const presetByKey = new Map(presets.map((p) => [p.key, p]))
    const providerById = new Map(providers.map((p) => [p.id, p]))
    const flowPreset = presetByKey.get('google_flow_browser')
    const flowAccounts = providers.filter(p => p.preset_key === 'google_flow_browser' && p.enabled)

    const sections = [
        { id: 'routing', title: t('sections.routing'), count: roles.length },
        { id: 'providers', title: t('sections.providers'), count: providers.length },
        { id: 'presets', title: t('sections.presets'), count: presets.length },
        ...(flowPreset ? [{ id: 'flow-accounts', title: 'Google Flow', count: flowAccounts.length }] : []),
    ]
    const requested = searchParams.get('section') || location.hash.slice(1)
    const section = sections.find(item => item.id === requested)?.id || 'routing'

    function openPresetModal(preset: ProviderPreset) {
        setEditingProvider(null)
        setActivePreset(preset)
        setFormName(preset.name)
        setFormBaseUrl(preset.base_url)
        setFormCliCommand('codex')
        setFormApiKey('')
        setFormDefaultModel(preset.default_model)
        setFormModels(preset.models.map((m) => m.id))
        const defaultRoles: string[] = []
        if (preset.supports_llm) defaultRoles.push('main_llm')
        else if (preset.supports_image && preset.key !== 'google_flow_browser') defaultRoles.push('image_gen')
        setActivateRoles(defaultRoles)
        setTestResult(null)
        setModalOpen(true)
    }

    function openEditModal(p: ModelProviderItem) {
        const preset = data?.presets.find(item => item.key === p.preset_key) || null
        setEditingProvider(p)
        setActivePreset(preset)
        setFormName(p.name)
        setFormBaseUrl(p.base_url)
        setFormCliCommand(p.cli_command || 'codex')
        setFormApiKey('')
        setFormDefaultModel(p.default_model)
        setFormModels(p.models_cache || [])
        setActivateRoles([])
        setTestResult(
            p.last_test_status
                ? {
                      ok: p.last_test_status === 'ok',
                      latency_ms: 0,
                      message: p.last_test_message || '',
                  }
                : null,
        )
        setModalOpen(true)
    }

    // A deep link opens a draft once, even while provider data refreshes in the background.
    const flowTarget = searchParams.get('flow')
    if (flowTarget && data && openedFlowRequest !== location.key) {
        setOpenedFlowRequest(location.key)
        const existing = providers.find(p => p.preset_key === 'google_flow_browser' && p.id === flowTarget)
        if (existing) openEditModal(existing)
        else if (flowTarget === 'new' && flowPreset) openPresetModal(flowPreset)
    }

    useEffect(() => {
        if (!flowTarget || openedFlowRequest !== location.key) return
        const next = new URLSearchParams(searchParams)
        next.delete('flow')
        next.set('section', 'flow-accounts')
        setSearchParams(next, { replace: true })
    }, [flowTarget, openedFlowRequest, location.key, searchParams, setSearchParams])

    const saveMutation = useMutation({
        mutationFn: async () => {
            if (!formName.trim()) throw new Error(t('toast.nameRequired'))
            if (isFlow) {
                const name = formName.trim()
                return editingProvider
                    ? providerService.update(editingProvider.id, { name })
                    : providerService.create({ name, preset_key: 'google_flow_browser' })
            }
            if (editingProvider) {
                return providerService.update(editingProvider.id, {
                    name: formName.trim(),
                    base_url: formBaseUrl.trim(),
                    cli_command: isCodex ? formCliCommand.trim() : undefined,
                    api_key: formApiKey.trim() || undefined,
                    default_model: formDefaultModel.trim(),
                    models_cache: formModels,
                })
            }
            return providerService.create({
                preset_key: activePreset?.key || 'custom',
                name: formName.trim(),
                interface_type: activePreset?.interface_type || 'openai_compatible',
                base_url: formBaseUrl.trim(),
                cli_command: isCodex ? formCliCommand.trim() : undefined,
                api_key: formApiKey.trim() || undefined,
                default_model: formDefaultModel.trim(),
                models_cache: formModels,
                extra_headers: activePreset?.extra_headers,
                activate_roles: activateRoles,
            })
        },
        onSuccess: saved => {
            Toast.success(t(editingProvider ? 'toast.updated' : 'toast.created'))
            if (isFlow && !editingProvider) openEditModal(saved)
            else setModalOpen(false)
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
            if (isFlow) queryClient.invalidateQueries({ queryKey: ['flow-accounts'] })
        },
        onError: (err: unknown) => {
            Toast.error(err instanceof Error ? err.message : t('toast.saveFailed'))
        },
    })

    const deleteMutation = useMutation({
        mutationFn: (id: string) => providerService.remove(id),
        onSuccess: () => {
            Toast.success(t('toast.removed'))
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
            queryClient.invalidateQueries({ queryKey: ['flow-accounts'] })
        },
    })

    const roleMutation = useMutation({
        mutationFn: (payload: {
            role: string
            provider_id: string | null
            model_id: string | null
            params?: Record<string, unknown>
        }) =>
            providerService.updateRole(payload.role, {
                provider_id: payload.provider_id,
                model_id: payload.model_id,
                params: payload.params,
            }),
        onSuccess: (updated) => {
            const meta = roleMeta(updated.role)
            Toast.success(t('toast.roleSwitched', { role: meta.title ? t(meta.title) : updated.role, model: updated.effective_model || updated.effective_provider }))
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
        },
    })

    const handleTestInModal = async () => {
        setTesting(true)
        setTestResult(null)
        try {
            const res = await providerService.test({
                provider_id: editingProvider?.id,
                preset_key: editingProvider?.preset_key || activePreset?.key || 'custom',
                interface_type: editingProvider?.interface_type || activePreset?.interface_type || 'openai_compatible',
                base_url: formBaseUrl.trim(),
                cli_command: isCodex ? formCliCommand.trim() : undefined,
                api_key: isFlow ? undefined : formApiKey.trim() || undefined,
                model: formDefaultModel.trim() || undefined,
                extra_headers: activePreset?.extra_headers,
            })
            setTestResult(res)
            if (res.models.length > 0) {
                setFormModels((prev) => Array.from(new Set([...res.models, ...prev])))
                if (!formDefaultModel.trim()) {
                    setFormDefaultModel(res.models[0])
                }
            }
            if (res.ok) Toast.success(res.message)
            else Toast.error(res.message)
        } catch {
            Toast.error(t('toast.probeFailed'))
        } finally {
            setTesting(false)
        }
    }

    const handleQuickTestProvider = async (p: ModelProviderItem) => {
        try {
            const res = await providerService.test({ provider_id: p.id })
            if (res.ok) Toast.success(t('toast.quickOk', { name: p.name, message: res.message, latency: res.latency_ms }))
            else Toast.error(t('toast.quickFail', { name: p.name, message: res.message }))
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
        } catch {
            Toast.error(t('toast.quickFailed'))
        }
    }

    const getRoleDraft = (item: RoleBindingItem) => {
        if (roleDrafts[item.role]) return roleDrafts[item.role]
        const rawConc = Number((item.params || {}).concurrency || 1)
        const safeConc = Number.isFinite(rawConc) ? Math.max(1, Math.min(8, Math.round(rawConc))) : 1
        return {
            provider_id: item.provider_id || '',
            model_id: item.model_id || '',
            concurrency: safeConc,
        }
    }

    const setRoleDraft = (
        role: string,
        next: { provider_id: string; model_id: string; concurrency: number },
    ) => {
        setRoleDrafts((prev) => ({ ...prev, [role]: next }))
    }

    if (isLoading) {
        return (
            <div className="space-y-8">
                <div className="space-y-2">
                    <div className="mf-skeleton h-6 w-48" />
                    <div className="mf-skeleton h-4 w-full max-w-96" />
                </div>
                <div className="space-y-3">
                    <div className="mf-skeleton h-4 w-40" />
                    {[0, 1, 2].map((i) => <div key={i} className="mf-skeleton h-14 w-full" />)}
                </div>
                <div className="space-y-3">
                    <div className="mf-skeleton h-4 w-24" />
                    <div className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3">
                        {[0, 1, 2, 3, 4, 5].map((i) => <div key={i} className="mf-skeleton h-24 w-full" />)}
                    </div>
                </div>
            </div>
        )
    }

    return (
        <div className="mf-models-page">
            <PageHeader title={t('header.title')} description={t('header.subtitle')}
                actions={<>
                    <button type="button" disabled={isFetching} onClick={() => refetch()}>
                        <IconRefresh />{t('header.refresh')}
                    </button>
                    <button type="button" className="mf-action-main" onClick={() => {
                        const custom = presetByKey.get('custom') || presets[0]
                        if (custom) openPresetModal(custom)
                    }}>
                        <IconPlus />{t('header.addCustom')}
                    </button>
                </>} />

            {isError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--status-danger-soft)] px-3 py-2 text-[13px] text-[var(--status-danger)]">
                    <span>{t('header.loadFailed')}</span>
                    <Button size="small" theme="light" onClick={() => refetch()}>{t('header.retry')}</Button>
                </div>
            )}

            <div className="mf-model-index">
                <nav aria-label={t('sections.label')} className="mf-model-nav">
                    {sections.map(item => (
                        <Link key={item.id} to={{ search: item.id === 'routing' ? '' : '?section=' + item.id }}
                            aria-current={section === item.id ? 'page' : undefined}>
                            {item.title}<small>{item.count}</small>
                        </Link>
                    ))}
                </nav>
                <div className="mf-model-section">


            {/* SECTION 1: 4-ROLE MODEL ROUTING */}
            {section === 'routing' && <section>
                <div className="mf-model-intro">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        {t('routing.title')}
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                        {t('routing.hint')}
                    </span>
                </div>

                <div className="mf-role-grid">
                    {roles.map((r) => {
                        const meta = roleMeta(r.role)
                        const draft = getRoleDraft(r)
                        const chosenProvider = draft.provider_id ? providerById.get(draft.provider_id) : null
                        const chosenPreset = chosenProvider ? presetByKey.get(chosenProvider.preset_key) : null
                        const candidateModels = Array.from(
                            new Set([
                                ...(chosenProvider?.models_cache || []),
                                ...(chosenPreset?.models.map((m) => m.id) || []),
                                ...(chosenProvider?.default_model ? [chosenProvider.default_model] : []),
                            ]),
                        ).filter(Boolean)

                        return (
                            <div key={r.role} className="mf-model-role">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="space-y-0.5">
                                        <div className="flex items-center gap-2">
                                            <span className="mf-role-title">
                                                {meta.title ? t(meta.title) : r.role}
                                            </span>
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] m-0">{meta.title ? t(meta.subtitle) : ''}</p>
                                    </div>
                                    <span className="inline-flex items-center rounded-[4px] border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[12px] shrink-0">
                                        <span className="text-[var(--text-secondary)]">
                                            {r.effective_source === 'database' ? t('routing.sourceWeb') : t('routing.sourceEnv')}
                                        </span>
                                    </span>
                                </div>

                                <div className="mf-role-current">
                                    <span className="truncate">
                                        {t('routing.current')}<strong className="font-semibold text-[var(--text-primary)]">{r.effective_provider}</strong>
                                        <span className="mx-1.5 text-[var(--text-muted)]">/</span>
                                        <strong className="font-semibold text-[var(--text-primary)]">{r.effective_model || t('routing.notEnabled')}</strong>
                                    </span>
                                </div>

                                <div className="mf-role-fields">
                                    <div className="min-w-0">
                                        <Select
                                            size="small"
                                            style={{ width: '100%' }}
                                            aria-label={t('providers.colName')}
                                            value={draft.provider_id}
                                            placeholder={t('routing.placeholderAuto')}
                                            onChange={(v) => {
                                                const pid = String(v || '')
                                                const prov = providerById.get(pid)
                                                setRoleDraft(r.role, {
                                                    ...draft,
                                                    provider_id: pid,
                                                    model_id: prov?.default_model || '',
                                                })
                                            }}
                                        >
                                            <Select.Option value="">
                                                {r.role === 'vision_llm' ? t('routing.inheritMain') : t('routing.useEnvDefault')}
                                            </Select.Option>
                                            {providers.filter(p => p.preset_key !== 'google_flow' && (
                                                r.role === 'image_gen' || !['google_flow_browser', 'codex_imagegen'].includes(p.preset_key)
                                            )).map((p) => (
                                                <Select.Option key={p.id} value={p.id}>
                                                    {p.name}
                                                </Select.Option>
                                            ))}
                                        </Select>
                                    </div>
                                    <div className="min-w-0">
                                        <Input
                                            size="small"
                                            disabled={!draft.provider_id || chosenProvider?.preset_key === 'codex_imagegen'}
                                            aria-label={t('routing.modelPlaceholder')}
                                            value={draft.model_id}
                                            placeholder={chosenProvider?.default_model || t('routing.modelPlaceholder')}
                                            onChange={(val) =>
                                                setRoleDraft(r.role, { ...draft, model_id: val })
                                            }
                                        />
                                    </div>
                                    <div className="mf-role-apply">
                                        <Button
                                            size="small"
                                            theme="light"
                                            loading={roleMutation.isPending}
                                            onClick={() =>
                                                roleMutation.mutate({
                                                    role: r.role,
                                                    provider_id: draft.provider_id || null,
                                                    model_id: draft.model_id.trim() || null,
                                                    params:
                                                        r.role === 'vision_llm'
                                                            ? { ...(r.params || {}), concurrency: draft.concurrency }
                                                            : r.params,
                                                })
                                            }
                                        >
                                            {t('routing.apply')}
                                        </Button>
                                    </div>
                                </div>

                                {r.role === 'vision_llm' && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                                        <div className="space-y-0.5">
                                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                                                {t('routing.concurrencyTitle')}
                                            </div>
                                            <div className="text-[12px] text-[var(--text-muted)]">
                                                {t('routing.concurrencyHint')}
                                            </div>
                                        </div>
                                        <Select
                                            size="small"
                                            style={{ minWidth: 204 }}
                                            aria-label={t('routing.concurrencyTitle')}
                                            value={draft.concurrency}
                                            onChange={(v) =>
                                                setRoleDraft(r.role, { ...draft, concurrency: Number(v) || 1 })
                                            }
                                        >
                                            <Select.Option value={1}>{t('routing.concurrency.c1')}</Select.Option>
                                            <Select.Option value={2}>{t('routing.concurrency.c2')}</Select.Option>
                                            <Select.Option value={3}>{t('routing.concurrency.c3')}</Select.Option>
                                            <Select.Option value={4}>{t('routing.concurrency.c4')}</Select.Option>
                                            <Select.Option value={6}>{t('routing.concurrency.c6')}</Select.Option>
                                            <Select.Option value={8}>{t('routing.concurrency.c8')}</Select.Option>
                                        </Select>
                                    </div>
                                )}

                                {draft.provider_id && candidateModels.length > 0 && (
                                    <details className="mf-role-alternatives"><summary>{t('sections.modelOptions')} <small>{Math.min(candidateModels.length, 8)}</small></summary>
                                    <div className="flex flex-wrap gap-1.5 pt-2">
                                        {candidateModels.slice(0, 8).map((mid) => {
                                            const active = draft.model_id === mid
                                            return (
                                                <button
                                                    key={mid}
                                                    type="button"
                                                    onClick={() =>
                                                        setRoleDraft(r.role, { ...draft, model_id: mid })
                                                    }
                                                    className="inline-flex h-8 items-center rounded-[4px] border px-2 text-[12px] cursor-pointer transition-colors"
                                                    style={{
                                                        backgroundColor: active
                                                            ? 'var(--accent-soft)'
                                                            : 'var(--bg-elevated)',
                                                        borderColor: active ? 'var(--accent)' : 'var(--border)',
                                                        color: active ? 'var(--accent)' : 'var(--text-secondary)',
                                                    }}
                                                >
                                                    {mid}
                                                </button>
                                            )
                                        })}
                                    </div></details>
                                )}
                            </div>
                        )
                    })}
                </div>
            </section>}
            {/* SECTION 2: CONFIGURED PROVIDERS */}
            {section === 'providers' && <section className="space-y-4">
                <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        {t('providers.title')} <span className="mf-num text-[12px] font-normal text-[var(--text-muted)]">{providers.length}</span>
                    </h2>
                {providers.length === 0 ? (
                    <div className="mf-empty">
                        <div className="mf-empty-title">{t('providers.emptyTitle')}</div>
                        <div>{t('providers.emptyBody')}</div>
                        <Button theme="light" icon={<IconPlus />} onClick={() => {
                            const custom = presetByKey.get('custom') || presets[0]
                            if (custom) openPresetModal(custom)
                        }}>{t('header.addCustom')}</Button>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                        <thead>
                            <tr className="text-left text-[12px] font-medium text-[var(--text-muted)]">
                                <th className="pb-2 pr-4 font-medium">{t('providers.colName')}</th>
                                <th className="pb-2 pr-4 font-medium">{t('providers.colRoles')}</th>
                                <th className="pb-2 pr-4 font-medium">{t('providers.colModels')}</th>
                                <th className="pb-2 pr-4 font-medium">{t('providers.colKey')}</th>
                                <th className="pb-2 pr-4 font-medium">{t('providers.colStatus')}</th>
                                <th className="pb-2 font-medium text-right">{t('providers.colActions')}</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                        {providers.map((p) => {
                            const boundRoles = roles.filter((r) => r.provider_id === p.id).map((r) => { const m = roleMeta(r.role); return m.title ? t(m.title) : r.role })
                            return (
                                <tr key={p.id} className="align-middle transition-colors hover:bg-[var(--bg-hover)]">
                                    <td className="py-3 pr-4">
                                        <div className="font-semibold text-[var(--text-primary)]">{p.name}</div>
                                        <div className="text-[12px] text-[var(--text-muted)]">
                                            {p.preset_key === 'google_flow_browser' ? t('providers.flowVideo') :
                                                (p.cli_command || p.base_url || t('providers.defaultEndpoint')).replace(/^\/(?:home|Users)\/[^/]+\//, '~/')}
                                        </div>
                                    </td>
                                    <td className="py-3 pr-4">
                                        {boundRoles.length > 0 ? (
                                            <div className="flex flex-wrap gap-1">
                                                {boundRoles.map((rl) => <Tag key={rl} size="small">{rl}</Tag>)}
                                            </div>
                                        ) : <span className="text-[var(--text-muted)]">-</span>}
                                    </td>
                                    <td className="py-3 pr-4">
                                        {p.preset_key === 'google_flow_browser' ? <span className="text-[var(--text-muted)]">-</span> : (
                                            <div className="flex flex-col gap-0.5">
                                                <span className="text-[var(--text-primary)]">{p.default_model || '-'}</span>
                                                <span className="text-[12px] text-[var(--text-muted)]">{p.preset_key}</span>
                                            </div>
                                        )}
                                    </td>
                                    <td className="py-3 pr-4">
                                        <span className="mf-num text-[var(--text-secondary)]">
                                            {p.preset_key === 'google_flow_browser' ? t('providers.browserLogin') :
                                                p.preset_key === 'google_flow' ? '-' :
                                                    p.preset_key === 'codex_imagegen' ? t('providers.chatgptLogin') :
                                                        p.has_api_key ? p.api_key_masked : t('providers.noAuth')}
                                        </span>
                                    </td>
                                    <td className="py-3 pr-4 text-[12px]">
                                        {p.preset_key === 'google_flow_browser' ? (
                                            <span className="text-[var(--text-secondary)]">{browserStatus(p.flow_status)}</span>
                                        ) : p.preset_key === 'google_flow' ? (
                                            <span className="text-[var(--text-secondary)]">{t('providers.legacyDisabled')}</span>
                                        ) : p.last_test_status ? (
                                            <span className="flex flex-col gap-0.5" style={{ color: p.last_test_status === 'ok' ? 'var(--status-ok)' : 'var(--status-danger)' }}>
                                                <span>{p.last_test_status === 'ok' && p.preset_key !== 'codex_imagegen' ? t('providers.ok') : p.last_test_message}</span>
                                                {p.last_test_status !== 'ok' && p.last_test_message && <span className="text-[var(--text-muted)]">{p.last_test_status}</span>}
                                            </span>
                                        ) : (
                                            <span className="text-[var(--text-muted)]">{t('providers.untested')}</span>
                                        )}
                                    </td>
                                    <td className="py-3 text-right">
                                        <div className="flex flex-wrap items-center justify-end gap-2">
                                            <Button size="small" theme="light" onClick={() => handleQuickTestProvider(p)}>
                                                {t('providers.test')}
                                            </Button>
                                            <Button disabled={p.preset_key === 'google_flow'} size="small" theme="light" icon={<IconEdit />} onClick={() => openEditModal(p)}>
                                                {p.preset_key === 'google_flow_browser' ? t('providers.configure') : t('providers.edit')}
                                            </Button>
                                            <Popconfirm
                                                title={t('providers.removeTitle', { name: p.name })}
                                                content={t('providers.removeContent')}
                                                onConfirm={() => deleteMutation.mutate(p.id)}
                                            >
                                                <Button size="small" type="danger" theme="borderless" icon={<IconDelete />} aria-label={t('providers.remove')} title={t('providers.remove')} />
                                            </Popconfirm>
                                        </div>
                                    </td>
                                </tr>
                            )
                        })}
                        </tbody>
                    </table>
                    </div>
                )}
            </section>}
            {/* SECTION 3: ONE-CLICK PRESET CATALOG */}
            {section === 'presets' && <section className="space-y-5">
                <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                    {t('presets.title')}
                </h2>

                {CATEGORY_SECTIONS.map((cat) => {
                    const items = presets.filter((p) => p.category === cat.key)
                    if (items.length === 0) return null
                    return (
                        <div key={cat.key} className="space-y-2">
                            <div className="mf-label">{t(cat.label)}</div>
                            <ul className="m-0 list-none divide-y divide-[var(--border)] border-y border-[var(--border)] p-0">
                                {items.map((preset) => {
                                    const alreadyCount = providers.filter((p) => p.preset_key === preset.key).length
                                    return (
                                        <li key={preset.key}>
                                            <button
                                                type="button"
                                                onClick={() => openPresetModal(preset)}
                                                className="mf-preset-choice"
                                            >
                                                <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                                                        {preset.name}
                                                    </span>
                                                    <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--text-secondary)]">
                                                        {preset.supports_llm && <span>LLM</span>}
                                                        {preset.supports_vision && <span>{t('presets.vision')}</span>}
                                                        {preset.supports_image && <span>{t('presets.image')}</span>}
                                                        {preset.supports_embedding && <span>Embedding</span>}
                                                        {preset.default_model && <span className="mf-num">{preset.default_model}</span>}
                                                    </span>
                                                    <span className="ml-auto text-[12px]" style={{ color: alreadyCount > 0 ? 'var(--status-ok)' : 'var(--accent)' }}>
                                                        {alreadyCount > 0 ? <>{t('presets.connected')} <span className="mf-num">{alreadyCount}</span></> : t('presets.add')}
                                                    </span>
                                                </span>
                                                <span className="text-[13px] leading-relaxed m-0 text-[var(--text-secondary)]">
                                                    {preset.description}
                                                </span>
                                            </button>
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    )
                })}
            </section>}
            {section === 'flow-accounts' && flowPreset && <section id="flow-accounts" className="mf-model-flow">
                <div>
                    <h2 className="m-0 text-[14px] font-semibold">{t('flow.title')}</h2>
                    <p className="mt-1 mb-0 text-xs text-[var(--text-muted)]">{t('flow.subtitle')}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {flowAccounts.map(p => <Button key={p.id} size="small" onClick={() => openEditModal(p)}>
                        {t('flow.account', { name: p.name, status: browserStatus(p.flow_status) })}
                    </Button>)}
                    <Button size="small" icon={<IconPlus />} onClick={() => openPresetModal(flowPreset)}>{t('flow.add')}</Button>
                </div>
            </section>}
                </div>
            </div>

            {/* CREATE / EDIT PROVIDER MODAL */}
            <Modal
                title={isFlow ? t('modal.flowTitle') : editingProvider ? t('modal.editTitle', { name: editingProvider.name }) : t('modal.addTitle', { name: activePreset?.name || t('modal.customFallback') })}
                visible={modalOpen}
                onCancel={() => setModalOpen(false)}
                width={620}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <Button theme="light" loading={testing} onClick={handleTestInModal}>
                            {t(isFlow ? 'modal.testFlow' : isCodex ? 'modal.checkCodex' : 'modal.test')}
                        </Button>
                        <div className="flex gap-2">
                            <Button onClick={() => setModalOpen(false)}>{t('modal.cancel')}</Button>
                            <Button theme="solid" loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                                {t(editingProvider ? 'modal.save' : 'modal.saveEnable')}
                            </Button>
                        </div>
                    </div>
                }
            >
                <div className="space-y-4 text-xs">
                    {activePreset?.description && (
                        <div className="rounded-[4px] border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2 text-[var(--text-secondary)] flex items-center justify-between gap-2">
                            <span>{activePreset.description}</span>
                            {activePreset.docs_url && !isFlow && (
                                <a
                                    href={activePreset.docs_url}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-[var(--accent)] hover:underline shrink-0"
                                >
                                    <span className="flex items-center gap-1">{t('modal.getKey')} <IconExternal size={14} /></span>
                                </a>
                            )}
                        </div>
                    )}

                    <div className={isFlow || isCodex ? '' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
                        <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                {t('modal.displayName')}
                            </label>
                            <Input value={formName} onChange={setFormName} placeholder={t('modal.displayNamePlaceholder')} />
                        </div>
                        {!isFlow && !isCodex && <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                {t('modal.defaultModelId')}
                            </label>
                            <Input
                                value={formDefaultModel}
                                onChange={setFormDefaultModel}
                                placeholder={activePreset?.default_model || t('modal.modelPlaceholder')}
                            />
                        </div>}
                    </div>

                    {isCodex && <div className="space-y-2">
                        <label className="mf-label block" htmlFor="codex-launch-command">{t('modal.codexCommand')}</label>
                        <Input id="codex-launch-command" value={formCliCommand} list="codex-launch-options"
                            disabled={testing} maxLength={500} spellCheck={false}
                            onChange={value => { setFormCliCommand(value); setTestResult(null) }} />
                        <datalist id="codex-launch-options">
                            {data?.codex_commands?.map(command => <option key={command} value={command} />)}
                        </datalist>
                        <p className="text-[var(--text-muted)]">{t('modal.codexCommandHint')}</p>
                        {data?.in_container && <aside className="rounded border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2">
                            <p>{t('modal.codexDocker')}</p>
                            <details className="mt-1">
                                <summary className="cursor-pointer text-[var(--accent)]">{t('modal.codexDockerSetup')}</summary>
                                <p className="mt-2">{t('modal.codexDockerSteps')}</p>
                                <pre className="my-2 overflow-x-auto">{`docker compose exec api ${dockerLauncher} login --device-auth\ndocker compose exec worker ${dockerLauncher} login status`}</pre>
                                <a className="text-[var(--accent)] hover:underline" target="_blank" rel="noreferrer"
                                    href="https://github.com/Gwen0x4c3/manga-forge/blob/main/docs/docker.md#codex-imagegen">
                                    {t('modal.codexDockerGuide')}
                                </a>
                            </details>
                        </aside>}
                    </div>}
                    {!isCodex && <div>
                        <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                {t((editingProvider?.interface_type || activePreset?.interface_type) === 'antigravity'
                                    ? 'modal.agyLabel'
                                    : isFlow ? 'modal.flowLabel' : 'modal.baseUrlLabel')}
                        </label>
                        <Input
                            value={formBaseUrl}
                            disabled={isFlow}
                            onChange={setFormBaseUrl}
                            placeholder={t((editingProvider?.interface_type || activePreset?.interface_type) === 'antigravity'
                                ? 'modal.agyPlaceholder'
                                : 'modal.baseUrlPlaceholder')}
                        />
                    </div>}

                    {!isFlow && !isCodex && (editingProvider?.interface_type || activePreset?.interface_type) !== 'antigravity' && (
                        <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                API Key{' '}
                                {editingProvider?.has_api_key && (
                                    <span className="text-[12px] font-normal text-[var(--text-muted)]">
                                        {t('modal.apiKeySaved', { masked: editingProvider.api_key_masked })}
                                    </span>
                                )}
                            </label>
                            <Input
                                mode="password"
                                value={formApiKey}
                                onChange={setFormApiKey}
                                placeholder={activePreset?.api_key_placeholder || 'sk-...'}
                            />
                        </div>
                    )}

                    {/* Quick-pick model chips from preset + live /models discovery */}
                    {isFlow && <FlowBrowserPair key={editingProvider?.id || 'new'} providerId={editingProvider?.id}
                        status={providers.find(p => p.id === editingProvider?.id)?.flow_status} />}
                    {!isFlow && !isCodex && (activePreset?.models.length || formModels.length) > 0 && (
                        <div className="space-y-1.5">
                            <div className="text-xs text-[var(--text-muted)]">{t('modal.pickHint')}</div>
                            <div className="flex flex-wrap gap-1.5 max-h-32 overflow-y-auto">
                                {activePreset?.models.map((m) => {
                                    const active = formDefaultModel === m.id
                                    return (
                                        <button
                                            key={m.id}
                                            type="button"
                                            onClick={() => setFormDefaultModel(m.id)}
                                            className="inline-flex h-8 items-center rounded-[4px] border px-2 text-[12px] cursor-pointer transition-colors"
                                            style={{
                                                backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-elevated)',
                                                borderColor: active ? 'var(--accent)' : 'var(--border)',
                                                color: active ? 'var(--accent)' : 'var(--text-primary)',
                                            }}
                                        >
                                            {m.id}
                                            {m.context_window ? <span className="mf-num ml-1.5 text-[var(--text-muted)]">{formatCtx(m.context_window)}</span> : null}
                                            {m.supports_vision && <span className="ml-1.5 text-[var(--text-muted)]">{t('presets.vision')}</span>}
                                            {m.supports_image_gen && <span className="ml-1.5 text-[var(--text-muted)]">{t('presets.image')}</span>}
                                        </button>
                                    )
                                })}
                                {formModels
                                    .filter((id) => !(activePreset?.models || []).some((m) => m.id === id))
                                    .slice(0, 24)
                                    .map((id) => {
                                        const active = formDefaultModel === id
                                        return (
                                            <button
                                                key={id}
                                                type="button"
                                                onClick={() => setFormDefaultModel(id)}
                                                className="inline-flex h-8 items-center rounded-[4px] border px-2 text-[12px] cursor-pointer transition-colors"
                                                style={{
                                                    backgroundColor: active
                                                        ? 'var(--accent-soft)'
                                                        : 'var(--bg-elevated)',
                                                    borderColor: active ? 'var(--accent)' : 'var(--border)',
                                                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                                                }}
                                            >
                                                {id}
                                            </button>
                                        )
                                    })}
                            </div>
                        </div>
                    )}

                    {/* Quick Role Activation when creating */}
                    {!editingProvider && !isFlow && (
                        <div className="pt-2 border-t border-[var(--border)] space-y-2">
                            <div className="text-xs font-medium text-[var(--text-primary)]">{t('modal.bindTitle')}</div>
                            <div className="flex flex-wrap gap-4">
                                {(
                                    [
                                        { key: 'main_llm', label: 'roles.bindLabels.main_llm' },
                                        { key: 'vision_llm', label: 'roles.bindLabels.vision_llm' },
                                        { key: 'image_gen', label: 'roles.bindLabels.image_gen' },
                                        { key: 'embedding', label: 'roles.bindLabels.embedding' },
                                    ] as const
                                ).filter(r => !isCodex || r.key === 'image_gen').map((r) => (
                                    <Checkbox
                                        key={r.key}
                                        checked={activateRoles.includes(r.key)}
                                        onChange={(e) => {
                                            if (e.target.checked) {
                                                setActivateRoles((prev) => [...prev, r.key])
                                            } else {
                                                setActivateRoles((prev) => prev.filter((k) => k !== r.key))
                                            }
                                        }}
                                        >
                                        {t(r.label)}
                                    </Checkbox>
                                ))}
                            </div>
                        </div>
                    )}

                    {testResult && (
                        <div
                            role="status"
                            className="rounded-[4px] px-3 py-2 text-[13px]"
                            style={{
                                backgroundColor: testResult.ok ? 'var(--status-ok-soft)' : 'var(--status-danger-soft)',
                                color: testResult.ok ? 'var(--status-ok)' : 'var(--status-danger)',
                            }}
                        >
                            {t(testResult.ok ? 'modal.connectOk' : 'modal.connectFail')}
                            {testResult.message}
                            {testResult.latency_ms > 0 ? <span className="mf-num">{t('modal.latency', { ms: testResult.latency_ms })}</span> : ''}
                        </div>
                    )}
                </div>
            </Modal>
        </div>
    )
}
