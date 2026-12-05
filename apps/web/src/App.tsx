import { createBrowserRouter, RouterProvider } from 'react-router-dom'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import AppLayout from '@/layouts/AppLayout'
import { SemiLocaleBridge } from '@/i18n/SemiLocaleBridge'
import { pageRoutes } from './routes'

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
    },
  },
})

const router = createBrowserRouter([{ id: 'studio', Component: AppLayout, children: pageRoutes }])

export default function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <SemiLocaleBridge>
        <RouterProvider router={router} />
      </SemiLocaleBridge>
    </QueryClientProvider>
  )
}
