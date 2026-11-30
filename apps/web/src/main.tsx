import '@douyinfe/semi-ui/react19-adapter'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
// The stylesheet is evaluated after App's dependency graph (which pulls in Semi UI's
// CSS) so that, at equal specificity, the Workbench rules win.
import './index.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>
)
