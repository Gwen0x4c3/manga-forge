import { Link, useNavigate } from 'react-router-dom'
import { Button } from '@douyinfe/semi-ui'
import { useTranslation } from 'react-i18next'
import { storageFileUrl } from '@/services/project'
import type { StoryBranchTreeNode } from '@/services/project'

interface Props {
    projectId: string
    branches: StoryBranchTreeNode[]
    activeBranchId: string
    onSelectBranch: (branchId: string) => void
}

export default function BranchTreeGraph({ projectId, branches, activeBranchId, onSelectBranch }: Props) {
    const { t } = useTranslation(['storyAtlas', 'common'])
    const navigate = useNavigate()

    if (branches.length === 0) {
        return (
            <div className="mf-empty">
                <div className="mf-empty-title text-[14px]">{t('branchTree.emptyTitle')}</div>
                <div className="text-[13px]">{t('branchTree.emptyDescription')}</div>
            </div>
        )
    }

    const branchById = new Map(branches.map((b) => [b.id, b]))
    const epNumberById = new Map<string, number>()
    branches.forEach((b) => {
        b.episodes.forEach((ep) => epNumberById.set(ep.id, ep.number))
    })

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-4 text-[13px]" style={{ color: 'var(--text-muted)' }}>
                <p className="m-0">
                    {t('branchTree.intro')}
                </p>
                <span className="mf-num shrink-0">{t('branchTree.count', { count: branches.length })}</span>
            </div>

            <ul className="m-0 p-0 list-none border-t" style={{ borderColor: 'var(--border)' }}>
                {branches.map((branch) => {
                    const isActive = branch.id === activeBranchId
                    const parentBranch = branch.base_branch_id ? branchById.get(branch.base_branch_id) : null
                    const baseEpNo = branch.base_episode_id ? epNumberById.get(branch.base_episode_id) : null

                    return (
                        <li
                            key={branch.id}
                            aria-current={isActive ? 'true' : undefined}
                            className="py-4 space-y-3 border-b"
                            style={{ borderColor: 'var(--border)' }}
                        >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                                    <span className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                                        {branch.name}
                                    </span>
                                    {branch.is_default && (
                                        <span
                                            className="text-[12px] px-1.5 py-0.5 rounded-[4px] border"
                                            style={{ borderColor: 'var(--border)', color: 'var(--text-secondary)' }}
                                        >
                                            {t('branchTree.default')}
                                        </span>
                                    )}
                                    {parentBranch && (
                                        <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                                            {baseEpNo !== null
                                                ? t('branchTree.forkedFromEpisode', { branch: parentBranch.name, number: baseEpNo })
                                                : t('branchTree.forkedFrom', { branch: parentBranch.name })}
                                        </span>
                                    )}
                                    <span className="text-[12px] mf-num" style={{ color: 'var(--text-muted)' }}>
                                        {t('episode.count', { count: branch.episode_count })}
                                    </span>
                                    {isActive && (
                                        <span className="text-[12px]" style={{ color: 'var(--accent)' }}>{t('branchTree.current')}</span>
                                    )}
                                </div>
                                {!isActive && (
                                    <Button size="small" theme="light" onClick={() => onSelectBranch(branch.id)}>
                                        {t('branchTree.switchTo')}
                                    </Button>
                                )}
                            </div>

                            {branch.episodes.length === 0 ? (
                                <div className="text-[13px] py-1" style={{ color: 'var(--text-muted)' }}>
                                    {t('branchTree.noEpisodes')}
                                </div>
                            ) : (
                                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                                    {branch.episodes.map((ep, idx) => (
                                        <div key={ep.id} className="flex items-center gap-2 shrink-0">
                                            {idx > 0 && (
                                                <div aria-hidden="true" className="w-5 h-px" style={{ backgroundColor: 'var(--border)' }} />
                                            )}
                                            <div
                                                onClick={() => navigate(`/projects/${projectId}/episodes/${ep.id}`)}
                                                className="w-44 rounded-lg border p-2 flex items-center gap-2.5 cursor-pointer transition-colors hover:bg-[var(--bg-hover)]"
                                                style={{
                                                    backgroundColor: 'var(--bg-panel)',
                                                    borderColor: 'var(--border)',
                                                }}
                                            >
                                                <div
                                                    className="w-9 h-12 rounded shrink-0 overflow-hidden"
                                                    style={{ backgroundColor: 'var(--bg-elevated)' }}
                                                >
                                                    {ep.cover_path ? (
                                                        <img
                                                            src={storageFileUrl(ep.cover_path)}
                                                            alt={ep.title}
                                                            className="w-full h-full object-cover"
                                                        />
                                                    ) : (
                                                        <div
                                                            className="w-full h-full flex items-center justify-center text-[12px] font-editorial"
                                                            style={{ color: 'var(--text-secondary)' }}
                                                        >
                                                            {ep.label}
                                                        </div>
                                                    )}
                                                </div>
                                                <div className="min-w-0 flex-1 space-y-0.5">
                                                    <div className="flex items-center gap-2 text-[12px]">
                                                        <span className="font-semibold mf-num" style={{ color: 'var(--text-primary)' }}>
                                                            {t('common:episode.numbered', { number: ep.label })}
                                                        </span>
                                                        {ep.source === 'generated' && (
                                                            <span style={{ color: 'var(--text-muted)' }}>{t('episode.generated')}</span>
                                                        )}
                                                    </div>
                                                    <Link
                                                        to={`/projects/${projectId}/episodes/${ep.id}`}
                                                        className="block truncate text-[13px] hover:text-[var(--accent)]"
                                                        style={{ color: 'var(--text-secondary)' }}
                                                    >
                                                        {ep.title}
                                                    </Link>
                                                    <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                                                        {ep.status}
                                                    </div>
                                                </div>
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </li>
                    )
                })}
            </ul>
        </div>
    )
}
