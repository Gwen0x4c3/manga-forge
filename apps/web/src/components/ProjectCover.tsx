import { useState, type ReactNode } from 'react'
import { storageFileUrl, type Project } from '@/services/project'

export default function ProjectCover({ project, fallback }: { project: Project; fallback?: ReactNode }) {
    const [failedPath, setFailedPath] = useState<string | null>(null)
    const path = project.cover_image_path
    if (path && path !== failedPath) {
        return <img className="cover-art" src={storageFileUrl(path)} alt="" loading="lazy"
            decoding="async" onError={() => setFailedPath(path)} />
    }
    return <span className="type-cover" aria-hidden="true">{fallback ?? project.title.slice(0, 1)}</span>
}
