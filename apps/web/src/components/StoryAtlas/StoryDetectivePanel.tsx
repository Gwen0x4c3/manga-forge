import { useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button, Input, Toast } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { memoryService, storageFileUrl } from '@/services/project'
import type { StoryBibleQAResponse, StoryGraphCharacterNode } from '@/services/project'
import { IconExternal } from '@/components/StudioIcons'

interface Props {
    projectId: string
    branchId: string
    characters: StoryGraphCharacterNode[]
}

function renderInlineMarkdown(text: string): ReactNode[] {
    const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g)
    return parts.map((part, i) => {
        if (part.startsWith('**') && part.endsWith('**')) {
            return (
                <strong key={i} className="font-semibold" style={{ color: 'var(--text-primary)' }}>
                    {part.slice(2, -2)}
                </strong>
            )
        }
        if (part.startsWith('`') && part.endsWith('`')) {
            return (
                <code
                    key={i}
                    className="px-1 py-0.5 rounded-[4px] font-mono text-[14px]"
                    style={{ backgroundColor: 'var(--bg-elevated)', color: 'var(--text-primary)' }}
                >
                    {part.slice(1, -1)}
                </code>
            )
        }
        return part
    })
}

function renderResearchMarkdown(md: string): ReactNode {
    const lines = md.split('\n')
    const blocks: ReactNode[] = []
    lines.forEach((rawLine, idx) => {
        const line = rawLine.trim()
        if (!line) return
        if (line.startsWith('### ')) {
            blocks.push(
                <h5 key={idx} className="text-[14px] font-semibold mt-6 mb-2" style={{ color: 'var(--text-primary)' }}>
                    {renderInlineMarkdown(line.slice(4))}
                </h5>,
            )
        } else if (line.startsWith('## ') || line.startsWith('# ')) {
            const titleText = line.startsWith('## ') ? line.slice(3) : line.slice(2)
            blocks.push(
                <h4
                    key={idx}
                    className="mf-title text-[18px] mt-6 mb-3 pb-2 border-b"
                    style={{ borderColor: 'var(--border)' }}
                >
                    {renderInlineMarkdown(titleText)}
                </h4>,
            )
        } else if (/^[-*]\s+/.test(line)) {
            blocks.push(
                <div key={idx} className="flex gap-3 pl-1 text-[16px] leading-[1.7]" style={{ color: 'var(--text-primary)' }}>
                    <span aria-hidden="true" className="mt-[0.72em] w-1.5 h-1.5 shrink-0 rounded-sm" style={{ backgroundColor: 'var(--text-muted)' }} />
                    <div>{renderInlineMarkdown(line.replace(/^[-*]\s+/, ''))}</div>
                </div>,
            )
        } else if (/^\d+\.\s+/.test(line)) {
            const match = line.match(/^(\d+\.)\s+(.*)$/)
            blocks.push(
                <div key={idx} className="flex gap-3 pl-1 text-[16px] leading-[1.7]" style={{ color: 'var(--text-primary)' }}>
                    <span className="shrink-0 font-semibold mf-num" style={{ color: 'var(--text-muted)' }}>
                        {match?.[1]}
                    </span>
                    <div>{renderInlineMarkdown(match?.[2] || line)}</div>
                </div>,
            )
        } else {
            blocks.push(
                <p key={idx} className="text-[16px] leading-[1.7] m-0" style={{ color: 'var(--text-primary)' }}>
                    {renderInlineMarkdown(line)}
                </p>,
            )
        }
    })
    return <div className="space-y-3">{blocks}</div>
}

export default function StoryDetectivePanel({ projectId, branchId, characters }: Props) {
    const { t } = useTranslation(['storyAtlas', 'common'])
    const navigate = useNavigate()
    const [question, setQuestion] = useState('')
    const [loading, setLoading] = useState(false)
    const [history, setHistory] = useState<StoryBibleQAResponse[]>([])
    const [activeIdx, setActiveIdx] = useState<number>(0)

    const leadName = characters[0]?.name || t('detective.leadFallback')
    const presetQueries = [
        t('detective.presetSummary'),
        t('detective.presetCharacter', { name: leadName }),
        t('detective.presetPits'),
    ]

    const submitQuestion = async (q: string) => {
        const trimmed = q.trim()
        if (!trimmed || loading) return
        setLoading(true)
        try {
            const res = await memoryService.askBible(projectId, {
                question: trimmed,
                branch_id: branchId || undefined,
            })
            setHistory((prev) => [res, ...prev])
            setActiveIdx(0)
            setQuestion('')
        } catch {
            Toast.error(t('detective.askFailed'))
        } finally {
            setLoading(false)
        }
    }

    const activeReport = history[activeIdx] || null

    return (
        <div className="flex-1 min-h-0 overflow-y-auto">
            <div className="max-w-[880px] mx-auto px-6 py-6 space-y-6">
                {/* Question */}
                <div className="mf-well p-4 space-y-3">
                    <div className="flex items-center gap-2">
                        <Input
                            value={question}
                            onChange={setQuestion}
                            onEnterPress={() => submitQuestion(question)}
                            placeholder={t('detective.placeholder')}
                            style={{ flex: 1 }}
                        />
                        <Button theme="solid" loading={loading} onClick={() => submitQuestion(question)}>
                            {t('detective.submit')}
                        </Button>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="mf-label mr-1">{t('detective.presets')}</span>
                        {presetQueries.map((pq, i) => (
                            <button
                                key={i}
                                type="button"
                                disabled={loading}
                                onClick={() => submitQuestion(pq)}
                                className="h-8 max-w-full truncate px-2.5 rounded-md border text-[13px] cursor-pointer transition-colors hover:bg-[var(--bg-hover)] disabled:cursor-not-allowed disabled:opacity-55"
                                style={{
                                    backgroundColor: 'var(--bg-panel)',
                                    borderColor: 'var(--border)',
                                    color: 'var(--text-primary)',
                                }}
                            >
                                {pq}
                            </button>
                        ))}
                    </div>
                </div>

                {/* Question history */}
                {history.length > 0 && (
                    <section className="space-y-2">
                        <h3 className="mf-label">{t('detective.historyTitle', { count: history.length })}</h3>
                        <ul className="m-0 p-0 list-none">
                            {history.map((item, idx) => {
                                const active = idx === activeIdx
                                return (
                                    <li key={idx} className="border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                        <button
                                            type="button"
                                            aria-pressed={active}
                                            onClick={() => setActiveIdx(idx)}
                                            className="w-full text-left px-2 py-2 -mx-0 rounded border-0 cursor-pointer transition-colors hover:bg-[var(--bg-hover)] flex items-center justify-between gap-4"
                                            style={{
                                                backgroundColor: active ? 'var(--accent-subtle)' : 'transparent',
                                            }}
                                        >
                                            <span
                                                className="text-[13px] leading-snug line-clamp-2"
                                                style={{ color: active ? 'var(--accent)' : 'var(--text-primary)', fontWeight: active ? 600 : 400 }}
                                            >
                                                {item.question}
                                            </span>
                                            <span className="flex shrink-0 items-center gap-3 text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                                <span>{t('detective.historyCitations', { count: item.citations.length })}</span>
                                                <span>{t('detective.historyCharacters', { count: item.matched_characters.length })}</span>
                                            </span>
                                        </button>
                                    </li>
                                )
                            })}
                        </ul>
                    </section>
                )}

                {/* Answer */}
                {loading ? (
                    <div className="space-y-3" role="status" aria-live="polite">
                        <span className="text-[13px]" style={{ color: 'var(--text-muted)' }}>
                            {t('detective.loading')}
                        </span>
                        <div className="mf-skeleton h-5 w-2/3" />
                        <div className="mf-skeleton h-4 w-full" />
                        <div className="mf-skeleton h-4 w-full" />
                        <div className="mf-skeleton h-4 w-5/6" />
                        <div className="mf-skeleton h-4 w-full" />
                        <div className="mf-skeleton h-4 w-3/4" />
                    </div>
                ) : activeReport ? (
                    <article className="space-y-6">
                        <header className="space-y-3">
                            <h2 className="mf-title text-[24px] m-0 leading-snug">
                                {activeReport.question}
                            </h2>
                            <div className="text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                {t('detective.citationCount', { count: activeReport.citations.length })}
                            </div>

                            {activeReport.matched_characters.length > 0 && (
                                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                                    <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                                        {t('detective.relatedCharacters')}
                                    </span>
                                    {activeReport.matched_characters.map((mc) => (
                                        <span
                                            key={mc.id}
                                            className="inline-flex items-center gap-2 text-[13px]"
                                            style={{ color: 'var(--text-primary)' }}
                                        >
                                            {mc.avatar_path && (
                                                <img
                                                    src={storageFileUrl(mc.avatar_path)}
                                                    alt={mc.name}
                                                    className="w-6 h-6 rounded-full object-cover"
                                                />
                                            )}
                                            {mc.name}
                                        </span>
                                    ))}
                                </div>
                            )}
                        </header>

                        <div>{renderResearchMarkdown(activeReport.answer)}</div>

                        {/* Cited chapters */}
                        {activeReport.citations.length > 0 && (
                            <section className="space-y-2 border-t pt-6" style={{ borderColor: 'var(--border)' }}>
                                <h3 className="text-[13px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                                    {t('detective.evidenceChain', { count: activeReport.citations.length })}
                                </h3>
                                <ul className="m-0 p-0 list-none">
                                    {activeReport.citations.map((ci, idx) => (
                                        <li key={idx} className="flex items-start gap-4 py-3 border-b last:border-b-0" style={{ borderColor: 'var(--border-subtle)' }}>
                                            {ci.page_image_path && (
                                                <div
                                                    className="w-12 h-16 rounded shrink-0 overflow-hidden"
                                                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                                                >
                                                    <img
                                                        src={storageFileUrl(ci.page_image_path)}
                                                        alt={t('detective.citationArtAlt', { number: ci.episode_label })}
                                                        className="w-full h-full object-cover"
                                                    />
                                                </div>
                                            )}
                                            <div className="min-w-0 flex-1 space-y-1.5">
                                                <div className="flex items-center gap-3 text-[12px]">
                                                    <span className="mf-num" style={{ color: 'var(--text-muted)' }}>{t('common:episode.numbered', { number: ci.episode_label })}</span>
                                                    {ci.title && (
                                                        <span className="truncate font-medium" style={{ color: 'var(--text-primary)' }}>
                                                            {ci.title}
                                                        </span>
                                                    )}
                                                    <span className="ml-auto shrink-0" style={{ color: 'var(--text-muted)' }}>{ci.type}</span>
                                                </div>
                                                <p className="text-[13px] leading-[1.6] m-0 line-clamp-4" style={{ color: 'var(--text-secondary)' }}>
                                                    {ci.excerpt}
                                                </p>
                                                <button
                                                    type="button"
                                                    onClick={() => navigate(`/projects/${projectId}/episodes/${ci.episode_id}`)}
                                                    className="mf-link inline-flex items-center gap-1 text-[13px] p-0 bg-transparent border-0 cursor-pointer"
                                                >
                                                    <span>{t('detective.locateSource')}</span>
                                                    <IconExternal size={12} />
                                                </button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}
                    </article>
                ) : (
                    <div className="mf-empty">
                        <div className="mf-empty-title text-[16px] font-editorial">{t('detective.emptyTitle')}</div>
                        <p className="m-0 text-[14px] leading-[1.7] max-w-[60ch]">
                            {t('detective.emptyDescription')}
                        </p>
                    </div>
                )}
            </div>
        </div>
    )
}
