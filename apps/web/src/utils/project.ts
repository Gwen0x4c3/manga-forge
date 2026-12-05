import type { Project } from '@/services/project'
import i18n from '@/i18n'

export function splitProjectTitle(title: string) {
    const [name, ...editions] = title.split(/\s+·\s+/)
    return { name, edition: editions.join(' · ') }
}

export function projectWorkspace(project: Project) {
    return `/projects/${project.id}${project.workspace_kind === 'novel' ? '/novel' : '?view=episodes'}`
}

export function projectTypeLabel(project: Project) {
    if (project.workspace_kind === 'mixed') return i18n.t('common:project.type.mixed')
    return project.workspace_kind === 'novel' ? i18n.t('common:project.type.novel') : i18n.t('common:project.type.manga')
}
