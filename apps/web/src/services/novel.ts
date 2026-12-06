import api from './api'
import type { ComposedPage, NovelReferenceRole, Storyboard } from './project'

export interface NovelParagraph {
    id: string
    number: number
    text: string
}

export interface NovelChapter {
    id: string
    volume_id: string
    number: number
    title: string
    analysis_status: 'pending' | 'running' | 'completed' | 'failed' | 'not_applicable'
    analysis?: {
        summary: string
        scenes: { title: string; summary: string; paragraph_numbers: number[] }[]
    } | null
    analysis_error?: string | null
}

export interface NovelIllustration {
    id: string
    chapter_id: string
    paragraph_number?: number | null
    alt?: string | null
    caption?: string | null
    filename: string
    image_url: string
    role: 'cover' | 'illustration'
    status: 'pending' | 'running' | 'assigned' | 'unassigned' | 'failed'
    assignment?: 'manual' | 'vision' | null
    asset_id?: string | null
    asset_image_id?: string | null
    error?: string | null
    suggestions: {
        asset_id: string
        name: string
        confidence?: number
        reason?: string
    }[]
}

export interface NovelVolume {
    id: string
    number: number
    title: string
    chapters: NovelChapter[]
}

export interface NovelEvidence {
    chapter_id: string
    paragraph_id: string
    paragraph_number: number
    quote: string
    stage?: string | null
}

export interface NovelFinding {
    id: string
    kind: string
    name: string
    description: string
    evidence: NovelEvidence[]
    asset_id?: string | null
}

export interface NovelSeries {
    id: string
    title: string
    volumes: NovelVolume[]
    findings: NovelFinding[]
}

export interface NovelBulkRun {
    status: 'queued' | 'running' | 'retrying' | 'completed' | 'failed'
    chapter_count?: number
    completed_count?: number
    chapter_id?: string | null
    volume_id?: string | null
    error?: string | null
}

export interface NovelVisualProfile {
    max_auto_redraws?: number
    follow_manga_style?: boolean
    world: string
    era: string
    region: string
    color_mode: 'monochrome' | 'limited' | 'color'
    image_backend: '' | 'codex_imagegen' | 'antigravity'
    output_language: string
    style_preset: 'manga_ink' | 'anime_cel' | 'anime_key_visual' | 'custom'
    style: string
    style_reference_ids: string[]
    cast_notes: string
    tags: string[]
}

export interface NovelStyleReference {
    id: string
    filename: string
    image_url: string
    source: 'book' | 'upload' | 'official' | 'continuation'
}

export interface NovelStyleAnalysis extends Pick<NovelVisualProfile, 'style_preset' | 'style' | 'tags' | 'color_mode'> {
    reference_ids: string[]
}

export interface NovelSourceRange {
    chapter_id: string
    start: number
    end: number
}

export interface NovelPlanEpisode {
    title: string
    synopsis: string
    sources: NovelSourceRange[]
    episode_id: string | null
    page_count?: number
}

export interface NovelPlanAsset {
    id: string
    name: string
    type: string
    description: string
    locked: boolean
    manga_asset_id?: string | null
    manga_asset_name?: string
}

export interface MangaCharacterOption {
    id: string
    name: string
    image_path: string
    episode_label: string
}

export interface NovelPlan {
    id: string
    source_series_id?: string | null
    base_episode_id?: string | null
    continuation?: {
        series_id: string
        base_episode_id: string
        parent_episode_id?: string
        first_action?: string
        evidence?: string
        base_page_number?: number | null
        branch_id?: string
    }
    episodes: NovelPlanEpisode[]
    pages_per_episode: number
    planning_mode?: 'auto'
    assets: NovelPlanAsset[]
    visual_profile?: NovelVisualProfile
}

export interface NovelContinuationOptions {
    series: Pick<NovelSeries, 'id' | 'title'>[]
    source_series_id: string | null
    base_episode_id: string
    previous_end?: { chapter_id: string; end: number } | null
}

export interface NovelContinuationCandidate {
    evidence_page?: { number: number; image_path: string }
    chapter_id: string
    start: number
    reason: string
    next_action: string
    evidence: string
    base_page_number?: number
    skip_ranges?: NovelSourceRange[]
}

export interface NovelContinuationMatch {
    status: 'recommended' | 'ambiguous' | 'manual'
    candidates: NovelContinuationCandidate[]
    note: string
}

export interface NovelContinuationSelection {
    follow_manga_style?: boolean
    series_id: string
    chapter_id: string
    start: number
    end_chapter_id: string
    first_action?: string
    matched_evidence?: string
    base_page_number?: number
    pages_per_episode?: number
    episode_count?: number
    skip_ranges?: NovelSourceRange[]
}

export interface NovelPanelReference {
    kind: 'asset' | 'style'
    asset_id: string | null
    image_id: string | null
    style_reference_id: string | null
    label: string
    image_url: string | null
    pending: boolean
    role: NovelReferenceRole | null
}

export interface NovelPanelRenderPreview {
    panel_id: string
    prompt: string
    negative_prompt: string | null
    references: NovelPanelReference[]
}

export interface NovelRenderPreview {
    pages?: {
        page_number: number
        boxes: { panel_id: string; x_pct: number; y_pct: number; w_pct: number; h_pct: number }[]
        size?: [number, number]
        prompt?: string
        negative_prompt?: string | null
        references?: NovelPanelReference[]
    }[]
    panels: NovelPanelRenderPreview[]
    asset_options: {
        asset_id: string
        label: string
        images: { image_id: string; label: string; image_url: string }[]
    }[]
    style_options: NovelStyleReference[]
}

export interface NovelAssetSuggestion {
    priority: 'high' | 'normal'
    asset_id: string
    name: string
    type: string
    description: string
    visual_tags: string[]
    acting_notes: string
    issues: ('missing_reference' | 'weak_reference' | 'missing_visual_details')[]
    reference_status: 'missing' | 'generated' | 'original_design' | 'user_primary' | 'book_illustration' | 'available' | 'selected' | 'pending_design'
    panel_ids: string[]
    source_refs: NovelSourceRange[]
    reference_image_id: string | null
    reference_image_url?: string | null
    reference_prompt?: string | null
}

export interface NovelAssetReadiness {
    basis: 'chapter' | 'outline' | 'storyboard'
    suggestions: NovelAssetSuggestion[]
}

const base = '/novels/series'
const modelTimeout = { timeout: 300_000 }
type ProductionRun = { episode_id: string; run_id: string; status: string }
type SourceSelection = { chapter_ids: string[]; first_paragraph?: number; last_paragraph?: number; episode_count?: number; pages_per_episode?: number }
type NextProduction = { title: string; source: SourceSelection } |
    { title: string; plan_id: string; index: number; episode_id: string | null; active: boolean }
const continuationPath = (episodeId: string) => `/novels/episodes/${episodeId}/continuation`

export const novelService = {
    continuation: (episodeId: string) => api.get<NovelContinuationOptions>(continuationPath(episodeId)),
    continuationSources: (episodeId: string) => api.get<NovelSourceRange[]>(`${continuationPath(episodeId)}/sources`),
    matchContinuation: (episodeId: string, seriesId: string) =>
        api.post<NovelContinuationMatch>(`${continuationPath(episodeId)}/match`, { series_id: seriesId }, modelTimeout),
    planContinuation: (episodeId: string, selection: NovelContinuationSelection) =>
        api.post<NovelPlan>(`${continuationPath(episodeId)}/plans`, selection, modelTimeout),
    produceContinuation: (episodeId: string, selection: NovelContinuationSelection) =>
        api.post<ProductionRun>(`${continuationPath(episodeId)}/produce`, selection, modelTimeout),
    list: () => api.get<Pick<NovelSeries, 'id' | 'title'>[]>(base),
    create: (projectId: string) => api.post<Pick<NovelSeries, 'id' | 'title'>>(base, { project_id: projectId }),
    get: (projectId: string) => api.get<NovelSeries>(`${base}/${projectId}`),
    upload: (projectId: string, body: FormData) => api.post<NovelVolume>(`${base}/${projectId}/volumes`, body),
    importChapter: (projectId: string, volume: number, number: number, body: FormData) =>
        api.put<NovelChapter>(`${base}/${projectId}/volumes/${volume}/chapters/${number}`, body),
    chapter: (chapterId: string) => api.get<NovelChapter & { paragraphs: NovelParagraph[]; illustrations?: NovelIllustration[] }>(`/novels/chapters/${chapterId}`),
    chapterAssetReadiness: (chapterId: string) =>
        api.get<NovelAssetReadiness>(`/novels/chapters/${chapterId}/asset-readiness`),
    plannedEpisodeAssetReadiness: (projectId: string, planId: string, index: number) =>
        api.get<NovelAssetReadiness>(`${base}/${projectId}/plans/${planId}/episodes/${index}/asset-readiness`),
    storyboardAssetReadiness: (episodeId: string, storyboard: Storyboard) =>
        api.post<NovelAssetReadiness>(`/novels/episodes/${episodeId}/asset-readiness`, { storyboard }),
    saveAssetVisualDetails: (projectId: string, assetId: string, details: Partial<Pick<NovelAssetSuggestion, 'description' | 'visual_tags' | 'acting_notes'>>) =>
        api.patch<Pick<NovelAssetSuggestion, 'asset_id' | 'description' | 'visual_tags' | 'acting_notes'>>(`${base}/${projectId}/assets/${assetId}/visual-details`, details),
    uploadIllustration: (chapterId: string, body: FormData) =>
        api.post<NovelIllustration>(`/novels/chapters/${chapterId}/illustrations`, body),
    assignIllustration: (illustrationId: string, assetId: string | null) =>
        api.put<NovelIllustration>(`/novels/illustrations/${illustrationId}/assignment`, { asset_id: assetId }),
    understandIllustration: (illustrationId: string) =>
        api.post<NovelIllustration>(`/novels/illustrations/${illustrationId}/understand`, undefined, modelTimeout),
    understand: (chapterId: string) => api.post(`/novels/chapters/${chapterId}/understand`, undefined, modelTimeout),
    understandSeries: (projectId: string, volumeId?: string) =>
        api.post<{ task_id: string; chapter_count: number }>(`${base}/${projectId}/understand`, { volume_id: volumeId }),
    understandingRun: (projectId: string, taskId: string) =>
        api.get<NovelBulkRun>(`${base}/${projectId}/understand/${taskId}`),
    visual: (projectId: string) => api.get<NovelVisualProfile>(`${base}/${projectId}/visual-profile`),
    saveVisual: (projectId: string, profile: NovelVisualProfile) =>
        api.put<NovelVisualProfile>(`${base}/${projectId}/visual-profile`, profile),
    styleReferences: (projectId: string) => api.get<NovelStyleReference[]>(`${base}/${projectId}/style-references`),
    uploadStyleReference: (projectId: string, file: File) => {
        const body = new FormData()
        body.set('file', file)
        return api.post<NovelStyleReference>(`${base}/${projectId}/style-references`, body)
    },
    analyzeStyle: (projectId: string, referenceIds: string[]) =>
        api.post<NovelStyleAnalysis>(`${base}/${projectId}/style-analysis`, { reference_ids: referenceIds }, modelTimeout),
    plans: (projectId: string) => api.get<NovelPlan[]>(`${base}/${projectId}/plans`),
    plan: (projectId: string, body: { chapter_ids: string[]; episode_count?: number; pages_per_episode?: number }) =>
        api.post<NovelPlan>(`${base}/${projectId}/plans`, body, modelTimeout),
    nextProduction: (projectId: string) => api.get<NextProduction | null>(`${base}/${projectId}/next-production`),
    produceFirst: (projectId: string, body: SourceSelection) =>
        api.post<ProductionRun>(`${base}/${projectId}/produce`, body, modelTimeout),
    mangaCharacters: (projectId: string, planId: string) =>
        api.get<MangaCharacterOption[]>(`${base}/${projectId}/plans/${planId}/manga-characters`),
    savePlan: (projectId: string, plan: NovelPlan) =>
        api.put<NovelPlan>(`${base}/${projectId}/plans/${plan.id}`, {
            episodes: plan.episodes.map(({ title, synopsis, sources }) => ({ title, synopsis, sources })),
            assets: plan.assets.map(({ id, description, locked, manga_asset_id }) => ({ id, description, locked, manga_asset_id })),
        }),
    lettering: (episodeId: string, language: string) =>
        api.post<{ episode_id: string; output_language: string; storyboard: Storyboard; layout: { pages: ComposedPage[] } | null }>(
            `/novels/episodes/${episodeId}/lettering`, { language }, modelTimeout,
        ),
    renderPreview: (episodeId: string, storyboard: Storyboard) =>
        api.post<NovelRenderPreview>(`/novels/episodes/${episodeId}/render-preview`, { storyboard }),
    generate: (projectId: string, planId: string, index: number, render: boolean, storyboardMemoryId?: string, automatic = false) =>
        api.post<ProductionRun>(`${base}/${projectId}/plans/${planId}/episodes/${index}/generate`, undefined, { params: { render, storyboard_memory_id: storyboardMemoryId, automatic } }),
}
