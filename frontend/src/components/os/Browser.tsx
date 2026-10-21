import { ArrowLeft, ArrowRight, Globe, Lock, Plus, RotateCw, SquareArrowOutUpRight, X } from 'lucide-react'
import { motion, useDragControls } from 'motion/react'
import { useCallback, useState, type RefObject } from 'react'
import { NEW_TAB, normalizeUrl, prettyUrl } from '@/lib/browserUrl'
import { cn } from '@/lib/utils'
import type { PublicProfile } from '@/types'
import { BrowserPage, tabLabel } from './BrowserPages'
import { TrafficLights, WINDOW_VARIANTS } from './chrome'

/**
 * The mini-OS browser: tabs with their own back/forward history, an address bar, and pages from
 * BrowserPages. Links clicked anywhere in the OS — and links the agent opens — land here.
 */

export interface Tab {
  id: number
  history: string[]
  index: number
  reloads: number
}

const MAX_TABS = 6
let nextTabId = 1

export function useBrowserTabs() {
  const [state, setState] = useState<{ tabs: Tab[]; activeId: number | null }>({ tabs: [], activeId: null })
  const update = useCallback((fn: (tab: Tab) => Tab) => {
    setState((s) => ({ ...s, tabs: s.tabs.map((t) => (t.id === s.activeId ? fn(t) : t)) }))
  }, [])

  /** A new tab on `url` — or the tab already showing it. */
  const open = useCallback((url: string) => {
    const id = nextTabId++
    setState((s) => {
      const existing = s.tabs.find((t) => t.history[t.index] === url)
      if (existing) return { ...s, activeId: existing.id }
      return { tabs: [...s.tabs, { id, history: [url], index: 0, reloads: 0 }].slice(-MAX_TABS), activeId: id }
    })
  }, [])

  const navigate = useCallback(
    (url: string) =>
      update((t) => (t.history[t.index] === url ? t : { ...t, history: [...t.history.slice(0, t.index + 1), url], index: t.index + 1 })),
    [update]
  )

  const close = useCallback((id: number) => {
    setState((s) => {
      const i = s.tabs.findIndex((t) => t.id === id)
      const tabs = s.tabs.filter((t) => t.id !== id)
      const activeId = s.activeId === id ? (tabs[Math.min(i, tabs.length - 1)]?.id ?? null) : s.activeId
      return { tabs, activeId }
    })
  }, [])

  return {
    tabs: state.tabs,
    active: state.tabs.find((t) => t.id === state.activeId),
    open,
    navigate,
    close,
    select: useCallback((id: number) => setState((s) => ({ ...s, activeId: id })), []),
    back: useCallback(() => update((t) => ({ ...t, index: Math.max(0, t.index - 1) })), [update]),
    forward: useCallback(() => update((t) => ({ ...t, index: Math.min(t.history.length - 1, t.index + 1) })), [update]),
    reload: useCallback(() => update((t) => ({ ...t, reloads: t.reloads + 1 })), [update]),
    clear: useCallback(() => setState({ tabs: [], activeId: null }), []),
  }
}

export type BrowserTabs = ReturnType<typeof useBrowserTabs>

function AddressBar({ url, onGo }: { url: string; onGo: (url: string) => void }) {
  // what's being typed; null = show the tab's address
  const [draft, setDraft] = useState<string | null>(null)
  const secure = url.startsWith('https:')
  return (
    <form
      className="vx-sm flex min-w-0 flex-1 items-center gap-1.5 bg-card px-2.5 py-1"
      onSubmit={(e) => {
        e.preventDefault()
        const next = normalizeUrl(draft ?? url)
        if (!next) return
        setDraft(null)
        onGo(next)
        ;(document.activeElement as HTMLElement | null)?.blur()
      }}
    >
      {secure ? <Lock className="size-3 shrink-0 text-emerald-600" /> : <Globe className="size-3 shrink-0 text-muted-foreground" />}
      <input
        value={draft ?? prettyUrl(url)}
        onChange={(e) => setDraft(e.target.value)}
        onFocus={(e) => e.target.select()}
        onBlur={() => setDraft(null)}
        onKeyDown={(e) => e.key === 'Escape' && e.currentTarget.blur()}
        aria-label="Address"
        placeholder="Search or type a URL"
        spellCheck={false}
        className="min-w-0 flex-1 bg-transparent font-mono text-xs outline-none placeholder:text-muted-foreground sm:text-[13px]"
      />
    </form>
  )
}

const navButton = 'grid size-7 shrink-0 place-items-center rounded-md text-foreground/80 hover:bg-foreground/10 disabled:opacity-35 disabled:hover:bg-transparent'

export function Browser({
  tabs,
  profile,
  maximized,
  front,
  constraints,
  onClose,
  onMinimize,
  onMaximize,
  onFocus,
}: {
  tabs: BrowserTabs
  profile: PublicProfile | null
  maximized: boolean
  front: boolean
  constraints: RefObject<HTMLDivElement | null>
  onClose: () => void
  onMinimize: () => void
  onMaximize: () => void
  onFocus: () => void
}) {
  const drag = useDragControls()
  const { active } = tabs
  const url = active ? active.history[active.index] : NEW_TAB

  return (
    <motion.section
      drag={!maximized}
      dragControls={drag}
      dragListener={false}
      dragMomentum={false}
      dragConstraints={constraints}
      dragElastic={0.05}
      variants={WINDOW_VARIANTS}
      initial="hidden"
      animate="shown"
      exit="gone"
      onPointerDownCapture={onFocus}
      aria-label="Browser"
      className={cn(
        'absolute flex flex-col overflow-hidden border-2 border-vx-edge bg-background shadow-[0_8px_0_var(--vx-edge)] select-text',
        front ? 'z-[3]' : 'z-[2]',
        maximized
          ? 'inset-x-0 top-0 bottom-[4.5rem] rounded-none'
          : 'inset-x-2 top-2 bottom-20 rounded-lg sm:inset-x-auto sm:top-[8%] sm:bottom-auto sm:left-[calc(50%-min(400px,47cqw)+1.5rem)] sm:h-[min(640px,76cqh)] sm:w-[min(800px,94cqw)]'
      )}
    >
      {/* title bar: lights + tabs — the drag handle */}
      <header
        onPointerDown={(e) => !maximized && drag.start(e)}
        className={cn('flex h-10 shrink-0 items-end gap-3 bg-muted px-3 pt-1.5', !maximized && 'cursor-grab active:cursor-grabbing')}
      >
        <div className="self-center">
          <TrafficLights closeLabel="Close browser" onClose={onClose} onMinimize={onMinimize} onMaximize={onMaximize} />
        </div>
        <div className="flex min-w-0 flex-1 items-end gap-1 overflow-hidden" onPointerDown={(e) => e.stopPropagation()}>
          {tabs.tabs.map((tab) => {
            const { title, icon } = tabLabel(tab.history[tab.index], profile)
            const selected = tab.id === active?.id
            return (
              <div
                key={tab.id}
                className={cn(
                  'group flex h-8 max-w-44 min-w-0 flex-1 items-center gap-1.5 rounded-t-md pr-1 pl-2.5 text-xs sm:text-[13px]',
                  selected ? 'border-2 border-b-0 border-vx-edge bg-background' : 'text-muted-foreground hover:bg-background/50'
                )}
              >
                <button type="button" onClick={() => tabs.select(tab.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                  <span className="shrink-0">{icon}</span>
                  <span className="truncate">{title}</span>
                </button>
                <button
                  type="button"
                  aria-label={`Close ${title}`}
                  onClick={() => tabs.close(tab.id)}
                  className="grid size-5 shrink-0 place-items-center rounded hover:bg-foreground/10"
                >
                  <X className="size-3" />
                </button>
              </div>
            )
          })}
          <button type="button" aria-label="New tab" onClick={() => tabs.open(NEW_TAB)} className={cn(navButton, 'mb-0.5')}>
            <Plus className="size-4" />
          </button>
        </div>
      </header>

      {/* toolbar */}
      <div className="flex shrink-0 items-center gap-1 border-y-2 border-vx-edge bg-background px-2 py-1.5">
        <button type="button" aria-label="Back" disabled={!active || active.index === 0} onClick={tabs.back} className={navButton}>
          <ArrowLeft className="size-4" />
        </button>
        <button
          type="button"
          aria-label="Forward"
          disabled={!active || active.index >= active.history.length - 1}
          onClick={tabs.forward}
          className={navButton}
        >
          <ArrowRight className="size-4" />
        </button>
        <button type="button" aria-label="Reload" disabled={!active} onClick={tabs.reload} className={navButton}>
          <RotateCw className="size-3.5" />
        </button>
        <AddressBar key={url} url={url} onGo={(next) => (active ? tabs.navigate(next) : tabs.open(next))} />
        {url !== NEW_TAB && (
          <a href={url} target="_blank" rel="noopener noreferrer" aria-label="Open in a real tab" title="Open in a real tab" className={navButton}>
            <SquareArrowOutUpRight className="size-3.5" />
          </a>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {active ? (
          <BrowserPage key={`${active.id}:${active.index}`} url={url} profile={profile} reloads={active.reloads} onNavigate={tabs.navigate} />
        ) : (
          <BrowserPage url={NEW_TAB} profile={profile} reloads={0} onNavigate={tabs.open} />
        )}
      </div>
    </motion.section>
  )
}
