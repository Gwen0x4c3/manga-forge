import type { Episode } from '@/services/project'
import i18n from '@/i18n'

export function canStartNovelContinuation(episode: Episode) {
    if (episode.source_series_id || episode.continuation_plan_id) return episode.status === 'published'
    return episode.source.startsWith('import_')
}

/**
 * Format an episode label cleanly for display.
 * - Pure numeric labels ("75", "75.5") -> "第 75 话"
 * - Unnumbered / "none" / "null" -> "番外"
 * - Descriptive extra labels ("Vol.0 番外", "番外", "Extra 1") -> shown directly without "第 ... 话"
 */
export function formatEpisodeLabel(
    label?: string | null,
    number?: number | string | null,
): string {
    const raw = (label ?? '').trim()
    const lowered = raw.toLowerCase()
    if (!raw || lowered === 'none' || lowered === 'null') {
        const num = Number(number)
        if (Number.isFinite(num) && num < 10000) {
            return i18n.t('common:episode.numbered', { number })
        }
        return i18n.t('common:episode.extra')
    }
    if (/^\d+(?:\.\d+)?$/.test(raw)) {
        return i18n.t('common:episode.numbered', { number: raw })
    }
    if (/^(第|Vol\.|SP|Extra|Omake|番外|外传|特别篇)/i.test(raw) || /番外|外传|特别篇/i.test(raw)) {
        return raw
    }
    return i18n.t('common:episode.numbered', { number: raw })
}

export function episodeHeading(episode: Pick<Episode, 'number' | 'label' | 'title'>): string {
    const label = formatEpisodeLabel(episode.label, episode.number)
    const title = episode.title?.trim()
    if (!title) return label
    const compact = title.replace(/\s+/g, '')
    if (compact.startsWith(label.replace(/\s+/g, '')) || compact.startsWith(`第${episode.label || episode.number}话`)) return title
    return `${label} · ${title}`
}
