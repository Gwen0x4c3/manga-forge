import { BrowserRouter, Routes, Route } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AppLayout from '@/layouts/AppLayout'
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
import { SemiLocaleBridge } from '@/i18n/SemiLocaleBridge'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <SemiLocaleBridge>
          <Routes>
            <Route element={<AppLayout />}>
              <Route path="/" element={<HomePage />} />
              <Route path="/projects" element={<ProjectList />} />
              <Route path="/models" element={<ModelsPage />} />
              <Route path="/usage" element={<UsagePage />} />
              <Route path="/projects/:projectId/continuations" element={<NovelContinuationPlans />} />
              <Route path="/projects/:projectId/novel" element={<NovelStudio />} />
              <Route path="/projects/:id" element={<ProjectDetail />} />
              <Route path="/projects/:projectId/imports/mangadex" element={<MangaDexImportPage />} />
              <Route path="/projects/:projectId/episodes/:episodeId" element={<EpisodeDetail />} />
              <Route path="/projects/:projectId/episodes/:episodeId/generate" element={<GenerationStudio />} />
            </Route>
          </Routes>
        </SemiLocaleBridge>
      </BrowserRouter>
    </QueryClientProvider>
  )
}
