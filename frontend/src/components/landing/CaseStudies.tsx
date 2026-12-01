import { MessageCircle } from 'lucide-react'
import { AnimatePresence, motion, useInView } from 'motion/react'
import { useRef } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { ExternalLink } from '@/components/ExternalLink'
import { cn } from '@/lib/utils'
import type { CaseStudy, Project } from '@/types'
import { shortTitle, useProjects } from './data'
import { useAutoAdvance } from './useAutoAdvance'

/** A browser window that crossfades through a project's real screens, with captions and progress. */
function ScreenShow({ study, title, dark }: { study: CaseStudy; title: string; dark: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const inView = useInView(box, { amount: 0.3 })
  const [index, choose] = useAutoAdvance(study.screens.length, inView)
  const screen = study.screens[index]
  return (
    <div ref={box} className="relative min-w-0 flex-[1_1_520px]">
      {study.cover && (
        <img
          src={study.cover}
          alt=""
          aria-hidden="true"
          loading="lazy"
          decoding="async"
          className={cn(
            'absolute -top-6 hidden w-[40%] rounded-md sm:block',
            dark ? 'lp-float-r -right-4 border border-[#c9a66b] shadow-[0_10px_30px_rgb(0_0_0/0.6)]' : 'lp-float-l -left-4 vx'
          )}
        />
      )}
      <div
        className={cn(
          'relative overflow-hidden rounded-lg',
          dark ? 'border border-[#c9a66b] shadow-[0_0_0_4px_#0d0b08,0_18px_50px_rgb(201_166_107/0.18)]' : 'vx shadow-[0_8px_0_var(--vx-edge)]'
        )}
      >
        <div
          className={cn('flex items-center gap-1.5 px-3 py-2', dark ? 'border-b border-[#3a3020] bg-[#17140f]' : 'border-b-2 border-vx-edge')}
          style={dark ? undefined : { background: study.accent }}
        >
          {[1, 0.65, 0.4].map((o) => (
            <span key={o} className="size-2.5 rounded-full" style={{ opacity: o, background: dark ? study.accent : '#fffaf3' }} />
          ))}
          <span className={cn('ml-2 truncate text-xs sm:text-[13px]', dark ? 'text-[#c9a66b]' : 'text-[#fffaf3]')}>{title}</span>
        </div>
        <div className="relative aspect-[1280/601] bg-black">
          <AnimatePresence initial={false}>
            <motion.img
              key={screen.src}
              src={screen.src}
              alt={screen.caption}
              loading="lazy"
              decoding="async"
              width={1280}
              height={601}
              initial={{ opacity: 0, scale: 1.02 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.6 }}
              className="absolute inset-0 size-full object-cover object-top-left"
            />
          </AnimatePresence>
        </div>
      </div>
      <p
        className={cn('mt-4 min-h-6 text-sm sm:text-base md:text-[17px]', dark ? 'font-serif font-semibold text-[#e6cf9f]' : 'font-pixel')}
        aria-live="polite"
      >
        {screen.caption}
      </p>
      <div className="mt-2.5 grid gap-2" style={{ gridTemplateColumns: `repeat(${study.screens.length}, minmax(0, 1fr))` }}>
        {study.screens.map((s, i) => (
          <button
            key={s.src}
            type="button"
            onClick={() => choose(i)}
            aria-label={`Show screen ${i + 1}: ${s.caption}`}
            aria-current={i === index}
            className="flex h-6 items-center"
          >
            <span className={cn('h-1.5 w-full overflow-hidden rounded-full', dark ? 'bg-[#2a241a]' : 'bg-border')}>
              <span
                className="block h-full rounded-full transition-[width] duration-500"
                style={{ width: i === index ? '100%' : '0%', background: study.accent }}
              />
            </span>
          </button>
        ))}
      </div>
    </div>
  )
}

function Study({ project, index }: { project: Project & { caseStudy: CaseStudy }; index: number }) {
  const { ask, busy } = useChatActions()
  const study = project.caseStudy
  const dark = !!study.dark
  const name = shortTitle(project.title)
  const link = project.links?.demo || project.links?.github
  return (
    <section className={cn('w-full px-4 py-16 sm:py-20 md:py-24', dark ? 'bg-[#0d0b08] text-[#f1e6d2]' : 'bg-background')}>
      <div className={cn('mx-auto flex max-w-6xl flex-wrap items-center gap-12 md:gap-14', index % 2 === 1 && 'flex-row-reverse')}>
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.3 }}
          transition={{ duration: 0.6 }}
          className="flex min-w-0 flex-[1_1_360px] flex-col gap-4 sm:gap-5"
        >
          <p
            className="font-pixel text-xs tracking-[0.14em] uppercase sm:text-sm md:text-[15px]"
            style={{ color: dark ? study.accent : undefined }}
          >
            <span className={dark ? undefined : 'text-[#94501f] dark:text-wood'}>
              Case study {String(index + 1).padStart(2, '0')} · {name}
            </span>
          </p>
          <h2
            className={cn(
              'text-[1.9rem] leading-[1.1] font-bold text-balance sm:text-4xl md:text-[2.6rem] lg:text-5xl',
              dark ? 'font-serif text-[#f1e6d2]' : 'vx-title'
            )}
          >
            {study.headline}
          </h2>
          <p className={cn('text-sm leading-relaxed sm:text-base md:text-[17px]', dark ? 'text-[#c8b9a0]' : 'text-muted-foreground')}>
            {project.tagline}
          </p>
          <ul className="flex flex-col gap-2.5 text-sm leading-normal sm:text-[15px] md:text-base">
            {study.features.map((f) => (
              <li key={f} className="flex gap-2.5">
                <span
                  aria-hidden="true"
                  className={cn('mt-[0.45em] size-2.5 shrink-0', dark && 'size-2 rotate-45')}
                  style={{ background: study.accent }}
                />
                {f}
              </li>
            ))}
          </ul>
          {!!project.metrics?.length && (
            <dl className="flex flex-wrap gap-3">
              {project.metrics.map((m) => (
                <div
                  key={m.label}
                  className={cn('flex flex-col-reverse px-4 py-3', dark ? 'rounded-md border border-[#c9a66b] bg-[#17140f]' : 'vx bg-card')}
                >
                  <dt className={cn('text-[11px] sm:text-xs', dark ? 'text-[#c8b9a0]' : 'text-muted-foreground')}>{m.label}</dt>
                  <dd
                    className={cn(
                      'text-2xl font-bold sm:text-[1.7rem] md:text-3xl',
                      dark ? 'font-serif text-[#e6cf9f]' : 'font-pixel'
                    )}
                  >
                    {m.value}
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => ask(`How did you build ${name}?`)}
              className={cn(
                'inline-flex h-11 items-center gap-2 px-4 text-sm disabled:opacity-50 sm:text-[15px]',
                dark ? 'rounded-md bg-[#c9a66b] font-semibold text-[#17140f]' : 'vx-sm vx-press bg-teal-dark font-pixel text-white'
              )}
            >
              <MessageCircle className="size-4" /> Ask how it works
            </button>
            {link && (
              <ExternalLink
                href={link}
                className={cn(
                  'inline-flex h-11 items-center px-4 text-sm sm:text-[15px]',
                  dark ? 'rounded-md border border-[#c9a66b] text-[#e6cf9f]' : 'vx-sm vx-press bg-card font-pixel'
                )}
              >
                Visit {name}
              </ExternalLink>
            )}
          </div>
        </motion.div>
        <ScreenShow study={study} title={name} dark={dark} />
      </div>
    </section>
  )
}

/** One full-width section per project that has a case study (real screens) in profile.json. */
export function CaseStudies() {
  const projects = useProjects()
  const studies = (projects ?? []).filter((p): p is Project & { caseStudy: CaseStudy } => !!p.caseStudy?.screens?.length)
  if (!studies.length) return null
  return (
    <>
      {studies.map((p, i) => (
        <Study key={p.slug} project={p} index={i} />
      ))}
    </>
  )
}
