import './assets'
import { createRoot } from 'react-dom/client'
import '@excalidraw/excalidraw/index.css'
import './styles.css'
import { App } from './App'
import { Presentation } from './Presentation'

// The presentation window is this same page, opened with the drawing to present.
const query = new URLSearchParams(window.location.search)
const present = query.get('present')
// The right-hand side of a split window is this page again, in a frame, with `pane`.
const pane = query.get('pane')

createRoot(document.getElementById('root')!).render(
  present ? <Presentation path={present} first={Number(query.get('slide')) || 0} /> : <App pane={pane ?? undefined} />
)
