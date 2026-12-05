import { Navigate, type RouteObject } from 'react-router-dom'
import HomePage from '@/pages/Home'
import ProjectList from '@/pages/ProjectList'
import ProjectDetail from '@/pages/ProjectDetail'
import EpisodeDetail from '@/pages/EpisodeDetail'
import GenerationStudio from '@/pages/GenerationStudio'
import MangaDexImportPage from '@/pages/MangaDexImport'
import UsagePage from '@/pages/Usage'
import ModelsPage from '@/pages/Models'
import NovelStudio from '@/pages/NovelStudio'
import { NovelContinuationPlans } from '@/pages/NovelStudio/NovelPlanning'

export const pageRoutes: RouteObject[] = [
  { index: true, Component: HomePage },
  { path: 'examples/workbench', element: <Navigate to="/" replace /> },
  { path: 'projects', Component: ProjectList },
  { path: 'models', Component: ModelsPage },
  { path: 'usage', Component: UsagePage },
  {
    id: 'project',
    path: 'projects/:projectId',
    children: [
      { id: 'directory', index: true, Component: ProjectDetail },
      { id: 'mangadex', path: 'imports/mangadex', Component: MangaDexImportPage },
      {
        id: 'project-canvas',
        children: [
          { id: 'novel', path: 'novel', Component: NovelStudio },
          { id: 'continuations', path: 'continuations', Component: NovelContinuationPlans },
          { id: 'reader', path: 'episodes/:episodeId', Component: EpisodeDetail },
          { id: 'editor', path: 'episodes/:episodeId/generate', Component: GenerationStudio },
        ],
      },
    ],
  },
]
