import { FileText, Mail } from 'lucide-react'
import { AnimatePresence, motion, useReducedMotion } from 'motion/react'
import { useState } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { cn } from '@/lib/utils'
import { SectionHeading } from './SectionHeading'
import { useAbout } from './data'

/** "2025-11" → "Nov 2025" */
const monthYear = (ym: string) => {
  const [y, m] = ym.split('-').map(Number)
  return m ? new Date(y, m - 1).toLocaleString('en', { month: 'short', year: 'numeric' }) : String(y)
}

function Face({ side, src, alt, label, name, sub, tone, children }: {
  side: 'front' | 'back'
  src: string
  alt: string
  label: [string, string]
  name: string
  sub: React.ReactNode
  tone: string
  children?: React.ReactNode
}) {
  return (
    <div
      className={cn('vx absolute inset-0 flex flex-col overflow-hidden rounded-[10px] backface-hidden', tone, side === 'back' && 'rotate-y-180')}
      style={{ boxShadow: '0 8px 0 var(--vx-edge)' }}
    >
      <div className="flex justify-between px-3.5 py-2 font-pixel text-xs sm:text-sm">
        <span>{label[0]}</span>
        <span>{label[1]}</span>
      </div>
      <div className="relative mx-3 flex-1 overflow-hidden rounded-md border-[3px] border-vx-edge bg-[#fffaf3]">
        <img src={src} alt={alt} loading="lazy" decoding="async" className="size-full object-cover" />
        {children}
      </div>
      <div className="flex flex-col items-center gap-0.5 px-3.5 pt-2.5 pb-3">
        <span className="font-pixel text-xl font-bold text-[#fffaf3] [text-shadow:2px_2px_0_var(--vx-edge)] sm:text-2xl">{name}</span>
        <span className="font-pixel text-[11px] sm:text-xs">{sub}</span>
      </div>
    </div>
  )
}

/**
 * "About me" as a game character: a card with the owner's anime portrait that flips (3D) to the
 * real photo, which arrives pixelated and sharpens, beside a character sheet built from the profile.
 */
export function PlayerCard() {
  const { profile, openContact } = useChatActions()
  const about = useAbout()
  const reduced = useReducedMotion()
  const [flipped, setFlipped] = useState(false)
  const [flips, setFlips] = useState(0)
  const photos = profile?.photos
  if (!profile || !about || !photos?.real || !photos.anime) return null

  const job = about.experience.find((j) => !j.end) ?? about.experience[0]
  const edu = about.education[0]
  const firstName = profile.firstName.toUpperCase()
  const stats = [
    ['Class', profile.title],
    ['Base', profile.location?.split(',').slice(0, 2).join(',')],
    ['Guild', job && `${job.company}, since ${monthYear(job.start)}`],
    ['Training', edu && `${edu.degree}${edu.start ? `, ${edu.start.slice(0, 4)}–${(edu.end ?? '').slice(0, 4)}` : ''}`],
    ['Special moves', (profile.specialMoves?.length ? profile.specialMoves : about.skills[0]?.items.slice(0, 3))?.join(' · ')],
    ['Status', profile.availability],
  ].filter((s): s is [string, string] => !!s[1])

  return (
    <section className="w-full bg-background px-4 py-16 sm:py-20 md:py-24">
      <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-center gap-12 md:gap-16">
        <div className="lp-bob flex flex-col items-center gap-4" style={{ animationDuration: '4s' }}>
          <button
            type="button"
            onClick={() => {
              setFlipped((f) => !f)
              setFlips((n) => n + 1)
            }}
            aria-label={flipped ? 'Flip back to the anime card' : 'Flip the card to see the real photo'}
            className="h-[392px] w-[296px] perspective-distant sm:h-[452px] sm:w-[340px]"
          >
            <div
              className={cn('relative size-full transform-3d', !reduced && 'transition-transform duration-700 ease-[cubic-bezier(.3,1.4,.5,1)]')}
              style={{ transform: flipped ? 'rotateY(180deg)' : 'none' }}
            >
              <Face
                side="front"
                src={photos.anime}
                alt={`${profile.firstName} as an anime character`}
                label={['PLAYER 1', 'LV. AI/ML']}
                name={firstName}
                sub={<>TAP TO REVEAL<span className="lp-blink"> ▶</span></>}
                tone="bg-wood text-[#2b1d15]"
              >
                <div aria-hidden="true" className="lp-shine pointer-events-none absolute -top-[20%] left-0 h-[140%] w-2/5 bg-gradient-to-r from-transparent via-white/55 to-transparent" />
              </Face>
              <Face
                side="back"
                src={photos.real}
                alt={profile.name}
                label={['THE REAL ONE', 'IRL']}
                name={profile.name.toUpperCase()}
                sub={profile.location?.split(',').slice(0, 2).join(',').toUpperCase()}
                tone="bg-teal-dark text-[#fffaf3]"
              >
                {/* a 28px copy of the photo shown big without smoothing (8-bit), fading to reveal the real one */}
                <AnimatePresence>
                  {flipped && !reduced && photos.pixel && (
                    <motion.div
                      key={flips}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-0 overflow-hidden"
                      initial={{ opacity: 1 }}
                      animate={{ opacity: 0 }}
                      transition={{ delay: 0.75, duration: 1.1, ease: 'easeOut' }}
                    >
                      <img src={photos.pixel} alt="" className="size-full object-cover [image-rendering:pixelated]" />
                    </motion.div>
                  )}
                </AnimatePresence>
              </Face>
            </div>
          </button>
          <p className="font-pixel text-xs text-muted-foreground sm:text-sm">
            {flipped ? 'Click again for the anime version' : 'Click the card to flip it'}
          </p>
        </div>

        <div className="flex max-w-xl min-w-0 flex-[1_1_380px] flex-col gap-6">
          <SectionHeading eyebrow="Character sheet" title="About me">
            {about.bio}
          </SectionHeading>
          <dl className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {stats.map(([k, v], i) => (
              <motion.div
                key={k}
                initial={{ opacity: 0, x: -10 }}
                whileInView={{ opacity: 1, x: 0 }}
                viewport={{ once: true }}
                transition={{ delay: 0.1 + i * 0.08 }}
                className="vx-sm bg-card px-3.5 py-3"
              >
                <dt className="font-pixel text-[11px] tracking-[0.1em] text-[#94501f] uppercase sm:text-xs dark:text-wood">{k}</dt>
                <dd className="mt-1 text-sm font-medium sm:text-[15px]">{v}</dd>
              </motion.div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-3">
            <button
              type="button"
              onClick={openContact}
              className="vx vx-press inline-flex h-12 items-center gap-2 bg-wood px-5 font-pixel text-base font-semibold text-[#2b1d15] sm:text-[17px]"
            >
              <Mail className="size-4" /> Say hello
            </button>
            {profile.resumeUrl && (
              <a
                href={profile.resumeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="vx vx-press inline-flex h-12 items-center gap-2 bg-card px-5 font-pixel text-base sm:text-[17px]"
              >
                <FileText className="size-4" /> Resume
              </a>
            )}
          </div>
        </div>
      </div>
    </section>
  )
}
