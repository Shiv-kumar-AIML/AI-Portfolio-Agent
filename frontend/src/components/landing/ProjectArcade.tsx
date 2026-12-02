import { MessageCircle } from 'lucide-react'
import { AnimatePresence, motion, useInView } from 'motion/react'
import { useRef, useState } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { cn } from '@/lib/utils'
import type { Project } from '@/types'
import { SectionHeading } from './SectionHeading'
import { shortTitle, useProjects } from './data'
import { useAutoAdvance } from './useAutoAdvance'

const CARTRIDGE_COLORS = ['#e39a62', '#4fb3bb', '#7cc35c', '#c9a7f0', '#f1b88c', '#8fb4ef']
const MAX_CARTRIDGES = 6
// a screen switching on: a bright line opens into the picture
const SWITCH_ON = {
  initial: { opacity: 0, scaleY: 0.02, filter: 'brightness(2.2) saturate(0)' },
  animate: { opacity: 1, scaleY: 1, filter: 'brightness(1) saturate(1)' },
  exit: { opacity: 0 },
  transition: { duration: 0.45, ease: 'easeOut' as const },
}

/** For a project without screenshots: a game title screen made from its profile entry. */
function TitleScreen({ project }: { project: Project }) {
  return (
    <motion.div
      key={project.slug}
      {...SWITCH_ON}
      className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-[radial-gradient(ellipse_at_center,#10292b_0%,#081516_70%,#040a0b_100%)] p-5 text-center font-pixel sm:gap-4 sm:p-8"
    >
      <p className="text-[11px] tracking-[0.2em] text-[#4fb3bb] sm:text-xs md:text-sm">{project.year ?? ''} · {project.tags.slice(0, 2).join(' · ')}</p>
      <p className="text-2xl font-bold text-[#f4e8d6] [text-shadow:0_0_12px_rgb(227_154_98/0.8)] sm:text-4xl md:text-5xl">
        {shortTitle(project.title)}
      </p>
      <p className="max-w-xl font-sans text-xs leading-relaxed text-[#bfe9ec] sm:text-sm md:text-base">{project.tagline}</p>
    </motion.div>
  )
}

/**
 * Featured projects as game cartridges. Picking one "loads" it into a CRT: its real screens if the
 * project has a case study (cycling, with channel buttons), otherwise a title screen.
 */
export function ProjectArcade() {
  const projects = (useProjects() ?? []).filter((p) => p.featured).slice(0, MAX_CARTRIDGES)
  // Mounted only with data: useInView must see the screen on its first render, or it never observes.
  return projects.length ? <Arcade projects={projects} /> : null
}

function Arcade({ projects }: { projects: Project[] }) {
  const { ask, busy } = useChatActions()
  const [picked, setPicked] = useState(0)
  const screenBox = useRef<HTMLDivElement>(null)
  const inView = useInView(screenBox, { amount: 0.4 })
  const game = projects[Math.min(picked, projects.length - 1)]
  const screens = game?.caseStudy?.screens ?? []
  const [slide, choose] = useAutoAdvance(screens.length, inView, 3800)

  const name = shortTitle(game.title)
  const screen = screens[slide]

  return (
    <section className="w-full bg-[#17120f] bg-[radial-gradient(rgb(244_232_214/0.06)_1px,transparent_1px)] bg-[length:16px_16px] px-4 py-16 text-[#f4e8d6] sm:py-20 md:py-24">
      <div className="mx-auto flex max-w-5xl flex-col items-center gap-8 sm:gap-10">
        <SectionHeading eyebrow="▶ Press start" title="Project Arcade" align="center" tone="night">
          Pick a cartridge to load it.
        </SectionHeading>

        <div className="w-full rounded-xl border-2 border-[#0a0705] bg-[#a8602e] p-3 shadow-[0_8px_0_#0a0705,inset_0_4px_0_#e39a62] sm:p-5">
          <div
            ref={screenBox}
            className="lp-crt-glow relative aspect-[4/3] overflow-hidden rounded-2xl border-2 border-[#0a0705] bg-[#040a0b] sm:aspect-[1280/601] sm:rounded-[20px]"
          >
            <AnimatePresence initial={false} mode="popLayout">
              {screen ? (
                <motion.img
                  key={screen.src}
                  {...SWITCH_ON}
                  src={screen.src}
                  alt={screen.caption}
                  loading="lazy"
                  decoding="async"
                  className="absolute inset-0 size-full object-cover object-top-left"
                />
              ) : (
                <TitleScreen key={game.slug} project={game} />
              )}
            </AnimatePresence>
            <div aria-hidden="true" className="lp-scanlines pointer-events-none absolute inset-0" />
            <div aria-hidden="true" className="lp-roll pointer-events-none absolute inset-x-0 h-1/5 bg-gradient-to-b from-transparent via-white/5 to-transparent" />
            <div aria-hidden="true" className="pointer-events-none absolute inset-0 rounded-2xl shadow-[inset_0_0_90px_rgb(0_0_0/0.75)]" />
            <p className="absolute top-3 left-3 rounded-sm border border-[#4fb3bb] bg-[#0a0705]/80 px-2 py-0.5 font-pixel text-[11px] text-[#7fe3ea] sm:text-xs md:text-sm">
              {screen ? `CH ${slide + 1}` : 'TITLE'} · {name}
            </p>
            <div className="absolute inset-x-3 bottom-3 flex flex-wrap items-end justify-between gap-2">
              {screen && (
                <p className="max-w-full rounded bg-[#0a0705]/85 px-2.5 py-1.5 font-pixel text-xs sm:text-sm md:text-lg" aria-live="polite">
                  {screen.caption}
                  <span className="lp-blink text-[#e39a62]">_</span>
                </p>
              )}
              <dl className="ml-auto hidden gap-2 sm:flex">
                {(game.metrics ?? []).slice(0, 2).map((m) => (
                  <div key={m.label} className="flex flex-col-reverse rounded border border-dashed border-[#ffd27a]/60 bg-[#0a0705]/85 px-3 py-1.5 text-right">
                    <dt className="text-[11px] text-[#d9c9b6]">{m.label}</dt>
                    <dd className="font-pixel text-lg font-bold text-[#ffd27a] md:text-2xl">{m.value}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={busy}
              onClick={() => ask(`Tell me about ${name}.`)}
              className="inline-flex h-11 items-center gap-2 rounded-md border-2 border-[#0a0705] bg-[#2b1d15] px-3.5 font-pixel text-xs text-[#f4e8d6] shadow-[0_3px_0_#0a0705] disabled:opacity-50 sm:text-sm"
            >
              <MessageCircle className="size-4" /> Ask me about {name}
            </button>
            {screens.length > 1 && (
              <div className="flex gap-1.5 sm:gap-2" role="group" aria-label="Channels">
                {screens.map((s, i) => (
                  <button
                    key={s.src}
                    type="button"
                    onClick={() => choose(i)}
                    aria-pressed={i === slide}
                    aria-label={`Channel ${i + 1}: ${s.caption}`}
                    className={cn(
                      'h-11 min-w-11 rounded-md border-2 border-[#0a0705] px-2 font-pixel text-xs sm:text-sm',
                      i === slide ? 'bg-[#4fb3bb] text-[#0a0705] shadow-[0_1px_0_#0a0705]' : 'bg-[#2b1d15] text-[#f4e8d6] shadow-[0_3px_0_#0a0705]'
                    )}
                  >
                    CH{i + 1}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4">
          {projects.map((p, i) => {
            const on = p.slug === game.slug
            const color = p.caseStudy?.accent ?? CARTRIDGE_COLORS[i % CARTRIDGE_COLORS.length]
            return (
              <button
                key={p.slug}
                type="button"
                onClick={() => {
                  setPicked(i)
                  choose(0)
                }}
                aria-pressed={on}
                className={cn(
                  'group flex flex-col rounded-t-lg rounded-b-sm border-2 border-[#0a0705] bg-[#3a2a20] px-2 pt-1.5 pb-2 text-left transition-[transform,box-shadow,background-color] duration-300 sm:px-2.5 sm:pb-2.5',
                  on ? 'lp-bob bg-[#4a362a]' : 'hover:-translate-y-1 hover:bg-[#45332a]'
                )}
                style={{
                  boxShadow: on ? `0 0 0 2px #f4e8d6, 0 8px 0 #0a0705, 0 0 28px ${color}99` : '0 5px 0 #0a0705',
                }}
              >
                {/* grip ridges along the top of the shell */}
                <span aria-hidden="true" className="mb-1.5 flex items-center justify-between gap-2">
                  <span className="h-1.5 flex-1 bg-[repeating-linear-gradient(90deg,#0a0705_0_2px,transparent_2px_6px)] opacity-60" />
                  <span
                    className={cn(
                      'font-pixel text-[10px] leading-none sm:text-[11px] md:text-xs',
                      on ? 'text-[#ffd27a]' : 'text-[#a8917c]'
                    )}
                  >
                    {on ? '▶ LOADED' : String(i + 1).padStart(2, '0')}
                  </span>
                </span>
                {/* the label */}
                <span className="flex flex-1 flex-col overflow-hidden rounded-sm border-2 border-[#0a0705] bg-[#f4e8d6]">
                  <span aria-hidden="true" className="h-2 sm:h-2.5" style={{ background: color }} />
                  <span className="flex flex-1 flex-col gap-1 px-2.5 py-2">
                    <span className="line-clamp-2 min-h-[2lh] font-pixel text-sm leading-tight font-bold text-[#2b1d15] sm:text-base md:text-[17px]">
                      {shortTitle(p.title)}
                    </span>
                    <span className="truncate text-[11px] text-[#7a6555] sm:text-xs">{p.tags.slice(0, 2).join(' · ')}</span>
                  </span>
                </span>
              </button>
            )
          })}
        </div>
      </div>
    </section>
  )
}
