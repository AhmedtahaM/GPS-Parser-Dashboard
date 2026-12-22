import { useEffect, useState } from 'react'
import Overview from './pages/Overview.jsx'
import Playground from './pages/Playground.jsx'
import ComPortSettings from './pages/ComPortSettings.jsx'
import { GpsFeedProvider } from './state/GpsFeedContext.jsx'

const PAGES = [
  { id: 'overview', label: 'Overview', Page: Overview },
  { id: 'playground', label: 'Parser Playground', Page: Playground },
  { id: 'com-ports', label: 'COM Port Settings', Page: ComPortSettings },
]

function readRoute() {
  const id = window.location.hash.replace(/^#\/?/, '')
  return PAGES.some((page) => page.id === id) ? id : 'overview'
}

export default function App() {
  const [route, setRoute] = useState(readRoute)

  useEffect(() => {
    const onChange = () => setRoute(readRoute())
    window.addEventListener('hashchange', onChange)
    return () => window.removeEventListener('hashchange', onChange)
  }, [])

  const current = PAGES.find((page) => page.id === route) ?? PAGES[0]
  const CurrentPage = current.Page

  return (
    <GpsFeedProvider>
      <div className="min-h-screen md:flex">
        <aside className="bg-slate-900 text-slate-100 md:sticky md:top-0 md:h-screen md:w-64 md:shrink-0">
          <div className="px-5 pt-4 md:pt-6">
            <p className="text-xs font-semibold uppercase tracking-widest text-sky-300">TMT Fleet Insight</p>
            <h1 className="mt-1 text-base font-semibold">GPS Parser Dashboard</h1>
          </div>
          <nav aria-label="Main" className="flex gap-1 overflow-x-auto px-3 py-3 md:flex-col md:overflow-visible md:py-6">
            {PAGES.map((page) => {
              const active = page.id === current.id
              return (
                <a
                  key={page.id}
                  href={`#/${page.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`whitespace-nowrap rounded-md border-2 px-3 py-2 text-sm font-medium transition duration-150 ease-out active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 motion-reduce:transition-none motion-reduce:active:scale-100 ${
                    active
                      ? 'border-sky-500 bg-sky-700 text-white'
                      : 'border-transparent text-slate-300 hover:border-sky-500 hover:bg-slate-800 hover:text-white active:bg-slate-700'
                  }`}
                >
                  {page.label}
                </a>
              )
            })}
          </nav>
        </aside>
        <main className="min-w-0 flex-1 p-4 sm:p-6 lg:p-8">
          <CurrentPage />
          <footer className="mt-10 border-t border-slate-200 pt-4 text-sm text-slate-600">
            Developed by Ahmed Taha
            {' · '}
            <a
              href="https://AhmedtahaM.github.io/ahmed-taha-portfolio/"
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-sky-700 underline hover:text-sky-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            >
              Portfolio
            </a>
          </footer>
        </main>
      </div>
    </GpsFeedProvider>
  )
}
