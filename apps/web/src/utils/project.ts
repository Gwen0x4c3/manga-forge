import type { Project } from '@/services/project'

export function projectWorkspace(project: Project) {
    return `/projects/${project.id}${project.workspace_kind === 'novel' ? '/novel' : '?view=episodes'}`
}

export function projectTypeLabel(project: Project) {
    if (project.workspace_kind === 'mixed') return '漫画创作 / 小说改编'
    return project.workspace_kind === 'novel' ? '小说改编' : '漫画创作'
}
