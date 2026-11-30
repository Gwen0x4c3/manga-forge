import FlowBrowserPair, { browserStatus } from '@/components/FlowBrowserPair'
import { useCallback, useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Button, Checkbox, Input, Modal, Popconfirm, Select, Tag, Toast } from '@douyinfe/semi-ui'
import { providerService } from '@/services/project'
import type { ModelProviderItem, ProviderPreset, RoleBindingItem } from '@/services/project'
import { IconDelete, IconEdit, IconPlus, IconRefresh, IconExternal } from "@/components/StudioIcons"

const ROLE_META: Record<string, { title: string; subtitle: string; code: string }> = {
    main_llm: {
        code: '01',
        title: '主推理与分镜编剧',
        subtitle: '负责分镜剧本生成、连续性审校、剧情侦探 QA 与 Render Agent 调度',
    },
    vision_llm: {
        code: '02',
        title: '多模态漫画识图理解',
        subtitle: '负责读取漫画原稿、逐页 OCR 与人物/伏笔提取（留空自动复用主模型）',
    },
    image_gen: {
        code: '03',
        title: '原画渲染与作图引擎',
        subtitle: '用于绘制漫画分镜原画。漫画转视频直接使用章节中已有的画面。',
    },
    embedding: {
        code: '04',
        title: '向量检索嵌入（可选）',
        subtitle: '用于跨章节语义向量召回；留空时自动优雅降级为内置多路 CJK 分词检索',
    },
}

const CATEGORY_SECTIONS: Array<{ key: string; label: string }> = [
    { key: 'aggregator', label: '全网聚合路由' },
    { key: 'global', label: '国际主流模型' },
    { key: 'china', label: '国内主流模型 & Coding Plan' },
    { key: 'image', label: '图像与视频工作流' },
    { key: 'custom', label: '自定义 OpenAI 兼容网关' },
]

function formatCtx(ctx?: number | null): string {
    if (!ctx) return ''
    if (ctx >= 1_000_000) return `${(ctx / 1_000_000).toFixed(ctx % 1_000_000 === 0 ? 0 : 1)}M`
    return `${Math.round(ctx / 1000)}K`
}

export default function ModelsPage() {
    const queryClient = useQueryClient()
    const [searchParams, setSearchParams] = useSearchParams()
    const { data, isLoading, isError, refetch, isFetching } = useQuery({
        queryKey: ['providers-overview'],
        queryFn: () => providerService.overview(),
        refetchInterval: q => q.state.data?.providers.some(p => p.preset_key === 'google_flow_browser') ? 10000 : false,
    })

    // Modal state for Create / Edit provider
    const [modalOpen, setModalOpen] = useState(false)
    const [editingProvider, setEditingProvider] = useState<ModelProviderItem | null>(null)
    const [activePreset, setActivePreset] = useState<ProviderPreset | null>(null)

    const [formName, setFormName] = useState('')
    const [formBaseUrl, setFormBaseUrl] = useState('')
    const [formApiKey, setFormApiKey] = useState('')
    const isFlow = activePreset?.key === 'google_flow_browser'
    const isCodex = activePreset?.key === 'codex_imagegen'
    const [formDefaultModel, setFormDefaultModel] = useState('')
    const [formModels, setFormModels] = useState<string[]>([])
    const [activateRoles, setActivateRoles] = useState<string[]>(['main_llm'])
    const [testing, setTesting] = useState(false)
    const [testResult, setTestResult] = useState<{ ok: boolean; latency_ms: number; message: string } | null>(null)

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

    const openPresetModal = useCallback((preset: ProviderPreset) => {
        setEditingProvider(null)
        setActivePreset(preset)
        setFormName(preset.name)
        setFormBaseUrl(preset.base_url)
        setFormApiKey('')
        setFormDefaultModel(preset.default_model)
        setFormModels(preset.models.map((m) => m.id))
        const defaultRoles: string[] = []
        if (preset.supports_llm) defaultRoles.push('main_llm')
        else if (preset.supports_image && preset.key !== 'google_flow_browser') defaultRoles.push('image_gen')
        setActivateRoles(defaultRoles)
        setTestResult(null)
        setModalOpen(true)
    }, [])

    const openEditModal = useCallback((p: ModelProviderItem) => {
        const preset = data?.presets.find(item => item.key === p.preset_key) || null
        setEditingProvider(p)
        setActivePreset(preset)
        setFormName(p.name)
        setFormBaseUrl(p.base_url)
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
    }, [data?.presets])

    useEffect(() => {
        const target = searchParams.get('flow')
        if (!target || !data) return
        const existing = data.providers.find(p => p.preset_key === 'google_flow_browser' && p.id === target)
        if (existing) openEditModal(existing)
        else if (target === 'new' && flowPreset) openPresetModal(flowPreset)
        const next = new URLSearchParams(searchParams)
        next.delete('flow')
        setSearchParams(next, { replace: true })
    }, [data, flowPreset, searchParams, setSearchParams, openEditModal, openPresetModal])

    const saveMutation = useMutation({
        mutationFn: async () => {
            if (!formName.trim()) throw new Error('请填写服务商显示名称')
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
                api_key: formApiKey.trim() || undefined,
                default_model: formDefaultModel.trim(),
                models_cache: formModels,
                extra_headers: activePreset?.extra_headers,
                activate_roles: activateRoles,
            })
        },
        onSuccess: saved => {
            Toast.success(editingProvider ? '服务商配置已更新（实时生效）' : '服务商已接入并实时生效')
            if (isFlow && !editingProvider) openEditModal(saved)
            else setModalOpen(false)
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
            if (isFlow) queryClient.invalidateQueries({ queryKey: ['flow-accounts'] })
        },
        onError: (err: unknown) => {
            Toast.error(err instanceof Error ? err.message : '保存失败')
        },
    })

    const deleteMutation = useMutation({
        mutationFn: (id: string) => providerService.remove(id),
        onSuccess: () => {
            Toast.success('服务商已移除')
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
            Toast.success(`${ROLE_META[updated.role]?.title || updated.role} 已实时切换至 ${updated.effective_model || updated.effective_provider}`)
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
            Toast.error('连接探测请求失败')
        } finally {
            setTesting(false)
        }
    }

    const handleQuickTestProvider = async (p: ModelProviderItem) => {
        try {
            const res = await providerService.test({ provider_id: p.id })
            if (res.ok) Toast.success(`${p.name}: ${res.message} (${res.latency_ms}ms)`)
            else Toast.error(`${p.name}: ${res.message}`)
            queryClient.invalidateQueries({ queryKey: ['providers-overview'] })
        } catch {
            Toast.error('测试连接失败')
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
                    <div className="mf-skeleton h-4 w-96" />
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
        <div className="space-y-8">
            <header className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
                <div className="space-y-1.5">
                    <h1 className="text-[24px] font-semibold m-0 text-[var(--text-primary)]">
                        模型与服务商管理
                    </h1>
                    <p className="text-sm text-[var(--text-secondary)] m-0">
                        在此配置服务商与 Flow 扩展，再按角色分配推理、识图、作图与向量模型。
                    </p>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Button theme="light" icon={<IconRefresh />} loading={isFetching} onClick={() => refetch()}>
                        刷新状态
                    </Button>
                    <Button
                        theme="solid"
                        icon={<IconPlus />}
                        onClick={() => {
                            const custom = presetByKey.get('custom') || presets[0]
                            if (custom) openPresetModal(custom)
                        }}
                    >
                        添加自定义服务商
                    </Button>
                </div>
            </header>

            {isError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-md)] bg-[var(--status-danger-soft)] px-3 py-2 text-[13px] text-[var(--status-danger)]">
                    <span>服务商列表加载失败，请稍后重试。</span>
                    <Button size="small" theme="light" onClick={() => refetch()}>重试</Button>
                </div>
            )}

            {flowPreset && <section id="flow-accounts" className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[var(--border)] bg-[var(--bg-panel)] p-4">
                <div>
                    <h2 className="m-0 text-[14px] font-semibold">漫画转视频（Google Flow）</h2>
                    <p className="mt-1 mb-0 text-xs text-[var(--text-muted)]">在 Flow 网页中选择 Google 账号，在章节里选择连接和视频模型。</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {flowAccounts.map(p => <Button key={p.id} size="small" onClick={() => openEditModal(p)}>
                        {p.name}：{browserStatus(p.flow_status)}
                    </Button>)}
                    <Button size="small" icon={<IconPlus />} onClick={() => openPresetModal(flowPreset)}>添加 Flow 连接</Button>
                </div>
            </section>}

            {/* SECTION 1: 4-ROLE MODEL ROUTING */}
            <section className="space-y-3">
                <div className="flex items-center justify-between">
                    <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                        按任务角色路由模型
                    </h2>
                    <span className="text-xs text-[var(--text-muted)]">
                        支持混搭：例如 DeepSeek 写分镜 + GLM/Gemini 漫画识图 + Nano Banana / GPT-Image 作图
                    </span>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-px bg-[var(--border)] rounded-[6px] overflow-hidden border border-[var(--border)]">
                    {roles.map((r, i) => {
                        const meta = ROLE_META[r.role] || { title: r.role, subtitle: '' }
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
                            <div key={r.role} className="bg-[var(--bg-panel)] p-4 space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="space-y-0.5">
                                        <div className="flex items-center gap-2">
                                            <span className="mf-num text-[12px] text-[var(--text-muted)]">
                                                {i + 1}
                                            </span>
                                            <span className="text-sm font-semibold text-[var(--text-primary)]">
                                                {meta.title}
                                            </span>
                                        </div>
                                        <p className="text-xs text-[var(--text-muted)] m-0">{meta.subtitle}</p>
                                    </div>
                                    <span className="inline-flex items-center rounded-[4px] border border-[var(--border)] bg-[var(--bg-elevated)] px-2 py-0.5 text-[12px] shrink-0">
                                        <span className="text-[var(--text-secondary)]">
                                            {r.effective_source === 'database' ? 'Web 生效' : '.env 回退'}
                                        </span>
                                    </span>
                                </div>

                                <div className="rounded-[4px] bg-[var(--bg-elevated)] border border-[var(--border-subtle)] px-3 py-2 text-[13px] text-[var(--text-secondary)] flex items-center justify-between gap-2">
                                    <span className="truncate">
                                        当前生效：<strong className="font-semibold text-[var(--text-primary)]">{r.effective_provider}</strong>
                                        <span className="mx-1.5 text-[var(--text-muted)]">/</span>
                                        <strong className="font-semibold text-[var(--text-primary)]">{r.effective_model || '未启用'}</strong>
                                    </span>
                                </div>

                                <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                                    <div className="sm:col-span-5">
                                        <Select
                                            size="small"
                                            style={{ width: '100%' }}
                                            value={draft.provider_id}
                                            placeholder="自动回退 (.env / 继承主模型)"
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
                                                {r.role === 'vision_llm' ? '自动继承主模型' : '使用 .env 默认配置'}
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
                                    <div className="sm:col-span-5">
                                        <Input
                                            size="small"
                                            disabled={!draft.provider_id || chosenProvider?.preset_key === 'codex_imagegen'}
                                            value={draft.model_id}
                                            placeholder={chosenProvider?.default_model || '输入模型 ID'}
                                            onChange={(val) =>
                                                setRoleDraft(r.role, { ...draft, model_id: val })
                                            }
                                        />
                                    </div>
                                    <div className="sm:col-span-2 flex justify-end">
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
                                            应用
                                        </Button>
                                    </div>
                                </div>

                                {r.role === 'vision_llm' && (
                                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[var(--border-subtle)] bg-[var(--bg-elevated)] px-3 py-2">
                                        <div className="space-y-0.5">
                                            <div className="text-[13px] font-medium text-[var(--text-primary)]">
                                                单话视觉理解并发数
                                            </div>
                                            <div className="text-[12px] text-[var(--text-muted)]">
                                                话间始终严格串行；若使用高并发 API 服务商（如 Gemini / OpenRouter / OpenAI），调大并发可成倍提速
                                            </div>
                                        </div>
                                        <Select
                                            size="small"
                                            style={{ width: 204 }}
                                            value={draft.concurrency}
                                            onChange={(v) =>
                                                setRoleDraft(r.role, { ...draft, concurrency: Number(v) || 1 })
                                            }
                                        >
                                            <Select.Option value={1}>1x，严格串行（零盲区）</Select.Option>
                                            <Select.Option value={2}>2x，轻度并发</Select.Option>
                                            <Select.Option value={3}>3x，中等并发</Select.Option>
                                            <Select.Option value={4}>4x，高速并发</Select.Option>
                                            <Select.Option value={6}>6x，极速并发</Select.Option>
                                            <Select.Option value={8}>8x，最大并发</Select.Option>
                                        </Select>
                                    </div>
                                )}

                                {draft.provider_id && candidateModels.length > 0 && (
                                    <div className="flex flex-wrap gap-1.5">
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
                                    </div>
                                )}
                            </div>
                        )
                    })}
                </div>
            </section>

            {/* SECTION 2: CONFIGURED PROVIDERS */}
            <section className="space-y-3">
                <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                    已接入的服务商 <span className="mf-num text-[12px] font-normal text-[var(--text-muted)]">{providers.length}</span>
                </h2>
                {providers.length === 0 ? (
                    <div className="mf-empty">
                        <div className="mf-empty-title">目前使用环境配置</div>
                        <div>这里会列出已接入的服务商，选择下方服务商或本地连接器即可接入。</div>
                        <Button theme="light" icon={<IconPlus />} onClick={() => {
                            const custom = presetByKey.get('custom') || presets[0]
                            if (custom) openPresetModal(custom)
                        }}>添加自定义服务商</Button>
                    </div>
                ) : (
                    <div className="overflow-x-auto">
                    <table className="w-full border-collapse text-[13px]">
                        <thead>
                            <tr className="text-left text-[12px] font-medium text-[var(--text-muted)]">
                                <th className="pb-2 pr-4 font-medium">名称</th>
                                <th className="pb-2 pr-4 font-medium">角色</th>
                                <th className="pb-2 pr-4 font-medium">模型</th>
                                <th className="pb-2 pr-4 font-medium">密钥</th>
                                <th className="pb-2 pr-4 font-medium">状态</th>
                                <th className="pb-2 font-medium text-right">操作</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                        {providers.map((p) => {
                            const boundRoles = roles.filter((r) => r.provider_id === p.id).map((r) => ROLE_META[r.role]?.title || r.role)
                            return (
                                <tr key={p.id} className="align-middle transition-colors hover:bg-[var(--bg-hover)]">
                                    <td className="py-3 pr-4">
                                        <div className="font-semibold text-[var(--text-primary)]">{p.name}</div>
                                        <div className="text-[12px] text-[var(--text-muted)]">
                                            {p.preset_key === 'google_flow_browser' ? '漫画转视频' :
                                                (p.base_url || '(默认端点)').replace(/^\/(?:home|Users)\/[^/]+\//, '~/')}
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
                                            {p.preset_key === 'google_flow_browser' ? '浏览器登录' :
                                                p.preset_key === 'google_flow' ? '-' :
                                                    p.preset_key === 'codex_imagegen' ? 'ChatGPT 登录' :
                                                        p.has_api_key ? p.api_key_masked : '无鉴权'}
                                        </span>
                                    </td>
                                    <td className="py-3 pr-4 text-[12px]">
                                        {p.preset_key === 'google_flow_browser' ? (
                                            <span className="text-[var(--text-secondary)]">{browserStatus(p.flow_status)}</span>
                                        ) : p.preset_key === 'google_flow' ? (
                                            <span className="text-[var(--text-secondary)]">旧中转已停用</span>
                                        ) : p.last_test_status ? (
                                            <span className="flex flex-col gap-0.5" style={{ color: p.last_test_status === 'ok' ? 'var(--status-ok)' : 'var(--status-danger)' }}>
                                                <span>{p.last_test_status === 'ok' && p.preset_key !== 'codex_imagegen' ? '连接正常' : p.last_test_message}</span>
                                                {p.last_test_status !== 'ok' && p.last_test_message && <span className="text-[var(--text-muted)]">{p.last_test_status}</span>}
                                            </span>
                                        ) : (
                                            <span className="text-[var(--text-muted)]">未测试</span>
                                        )}
                                    </td>
                                    <td className="py-3 text-right">
                                        <div className="flex flex-wrap items-center justify-end gap-2">
                                            <Button size="small" theme="light" onClick={() => handleQuickTestProvider(p)}>
                                                测试连接
                                            </Button>
                                            <Button disabled={p.preset_key === 'google_flow'} size="small" theme="light" icon={<IconEdit />} onClick={() => openEditModal(p)}>
                                                {p.preset_key === 'google_flow_browser' ? '配置连接' : '编辑'}
                                            </Button>
                                            <Popconfirm
                                                title={`确认移除服务商「${p.name}」？`}
                                                content="移除后绑定了该服务商的角色将自动回退到 .env 配置。"
                                                onConfirm={() => deleteMutation.mutate(p.id)}
                                            >
                                                <Button size="small" type="danger" theme="borderless" icon={<IconDelete />} aria-label="移除服务商" title="移除服务商" />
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
            </section>

            
            {/* SECTION 3: ONE-CLICK PRESET CATALOG */}
            <section className="space-y-5">
                <h2 className="text-[16px] font-semibold m-0 text-[var(--text-primary)]">
                    快捷预设
                </h2>

                {CATEGORY_SECTIONS.map((cat) => {
                    const items = presets.filter((p) => p.category === cat.key)
                    if (items.length === 0) return null
                    return (
                        <div key={cat.key} className="space-y-2">
                            <div className="mf-label">{cat.label}</div>
                            <ul className="m-0 list-none divide-y divide-[var(--border)] border-y border-[var(--border)] p-0">
                                {items.map((preset) => {
                                    const alreadyCount = providers.filter((p) => p.preset_key === preset.key).length
                                    return (
                                        <li
                                            key={preset.key}
                                            onClick={() => openPresetModal(preset)}
                                            className="flex cursor-pointer flex-col gap-1.5 py-3 transition-colors hover:bg-[var(--bg-hover)]"
                                        >
                                            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                                <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                                                    {preset.name}
                                                </span>
                                                <span className="flex flex-wrap items-center gap-x-2 text-[12px] text-[var(--text-secondary)]">
                                                    {preset.supports_llm && <span>LLM</span>}
                                                    {preset.supports_vision && <span>识图</span>}
                                                    {preset.supports_image && <span>作图</span>}
                                                    {preset.supports_embedding && <span>Embedding</span>}
                                                    {preset.default_model && <span className="mf-num">{preset.default_model}</span>}
                                                </span>
                                                <span className="ml-auto text-[12px]" style={{ color: alreadyCount > 0 ? 'var(--status-ok)' : 'var(--accent)' }}>
                                                    {alreadyCount > 0 ? <>已接入 <span className="mf-num">{alreadyCount}</span></> : '接入'}
                                                </span>
                                            </div>
                                            <p className="text-[13px] leading-relaxed m-0 text-[var(--text-secondary)]">
                                                {preset.description}
                                            </p>
                                        </li>
                                    )
                                })}
                            </ul>
                        </div>
                    )
                })}
            </section>

            
            {/* CREATE / EDIT PROVIDER MODAL */}
            <Modal
                title={isFlow ? 'Google Flow 视频连接' : editingProvider ? `编辑服务商：${editingProvider.name}` : `接入服务商：${activePreset?.name || '自定义'}`}
                visible={modalOpen}
                onCancel={() => setModalOpen(false)}
                width={620}
                footer={
                    <div className="flex items-center justify-between gap-2">
                        <Button theme="light" loading={testing} onClick={handleTestInModal}>
                            {isFlow ? '测试 Flow 连接' : isCodex ? '检查 Codex 登录' : '测试连接并拉取模型'}
                        </Button>
                        <div className="flex gap-2">
                            <Button onClick={() => setModalOpen(false)}>取消</Button>
                            <Button theme="solid" loading={saveMutation.isPending} onClick={() => saveMutation.mutate()}>
                                {editingProvider ? '保存修改' : '保存并启用'}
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
                                    <span className="flex items-center gap-1">获取 Key <IconExternal size={14} /></span>
                                </a>
                            )}
                        </div>
                    )}

                    <div className={isFlow || isCodex ? '' : 'grid grid-cols-1 md:grid-cols-2 gap-3'}>
                        <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                显示名称
                            </label>
                            <Input value={formName} onChange={setFormName} placeholder="例如：智谱 Coding Plan" />
                        </div>
                        {!isFlow && !isCodex && <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                默认模型 ID（可手填任意最新模型）
                            </label>
                            <Input
                                value={formDefaultModel}
                                onChange={setFormDefaultModel}
                                placeholder={activePreset?.default_model || '例如：glm-5.4 / gpt-4.1 / claude-sonnet-4-5'}
                            />
                        </div>}
                    </div>

                    {!isCodex && <div>
                        <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                            {(editingProvider?.interface_type || activePreset?.interface_type) === 'antigravity'
                                ? 'agy 命令路径或桥接目录（可选，留空默认使用本机 agy）'
                                : isFlow ? 'Google Flow 网页' : 'API Base URL'}
                        </label>
                        <Input
                            value={formBaseUrl}
                            disabled={isFlow}
                            onChange={setFormBaseUrl}
                            placeholder={
                                (editingProvider?.interface_type || activePreset?.interface_type) === 'antigravity'
                                    ? '留空默认 agy，或填 /usr/local/bin/agy 或桥接目录路径'
                                    : 'https://open.bigmodel.cn/api/coding/paas/v4'
                            }
                        />
                    </div>}

                    {!isFlow && !isCodex && (editingProvider?.interface_type || activePreset?.interface_type) !== 'antigravity' && (
                        <div>
                            <label className="mf-label block mb-1" style={{ color: 'var(--text-primary)' }}>
                                API Key{' '}
                                {editingProvider?.has_api_key && (
                                    <span className="text-[12px] font-normal text-[var(--text-muted)]">
                                        （已保存 {editingProvider.api_key_masked}，留空保持不变）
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
                            <div className="text-xs text-[var(--text-muted)]">点击快速填入推荐或已拉取的模型 ID：</div>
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
                                            {m.supports_vision && <span className="ml-1.5 text-[var(--text-muted)]">识图</span>}
                                            {m.supports_image_gen && <span className="ml-1.5 text-[var(--text-muted)]">作图</span>}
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
                            <div className="text-xs font-medium text-[var(--text-primary)]">保存后立即绑定至角色：</div>
                            <div className="flex flex-wrap gap-4">
                                {(
                                    [
                                        { key: 'main_llm', label: '主推理 / 编剧模型' },
                                        { key: 'vision_llm', label: '漫画识图模型' },
                                        { key: 'image_gen', label: '作图引擎' },
                                        { key: 'embedding', label: '向量嵌入' },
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
                                        {r.label}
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
                            {testResult.ok ? '连接成功：' : '连接失败：'}
                            {testResult.message}
                            {testResult.latency_ms > 0 ? <span className="mf-num">（{testResult.latency_ms} ms）</span> : ''}
                        </div>
                    )}
                </div>
            </Modal>
        </div>
    )
}
