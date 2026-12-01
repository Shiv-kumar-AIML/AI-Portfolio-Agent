import { MessageCircle, RotateCcw } from 'lucide-react'
import { useInView, useReducedMotion } from 'motion/react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { cn } from '@/lib/utils'
import type { AgentDemo } from '@/types'
import { SectionHeading } from './SectionHeading'

type Kind = AgentDemo['steps'][number]['kind']

// How each kind of frame looks in the terminal (the colours are the terminal's own, both themes).
const STYLE: Record<Kind, { mark: string; markColor: string; color: string; indent?: boolean }> = {
  thinking: { mark: '●', markColor: 'text-[#e39a62]', color: 'text-[#9c8a78]' },
  tool: { mark: '⚙', markColor: 'text-[#7fe3ea]', color: 'text-[#7fe3ea]' },
  info: { mark: '▸', markColor: 'text-[#9c8a78]', color: 'text-[#f4e8d6]', indent: true },
  hit: { mark: '✓', markColor: 'text-[#7cc35c]', color: 'text-[#7cc35c]', indent: true },
  answer: { mark: '›', markColor: 'text-[#e39a62]', color: 'text-[#f4e8d6]' },
  meta: { mark: '◆', markColor: 'text-[#ffd27a]', color: 'text-[#ffd27a]' },
  done: { mark: '■', markColor: 'text-[#9c8a78]', color: 'text-[#9c8a78]' },
}

const LEGEND = [
  { name: 'tool calls', color: 'bg-[#7fe3ea]' },
  { name: 'retrieval', color: 'bg-[#7cc35c]' },
  { name: 'answer', color: 'bg-[#e39a62]' },
  { name: 'sources + suggestions', color: 'bg-[#ffd27a]' },
]

const TYPE_MS = 55
const STEP_MS = 430

/**
 * One turn of the site's own agent, replayed slowly in a terminal when it scrolls into view:
 * the question types itself, then each stream frame appears. The script lives in
 * profile.json (agentDemo); "Ask it yourself" sends the same question to the real chat.
 */
export function AgentTrace() {
  const demo = useChatActions().profile?.agentDemo
  // Mounted only with data: useInView must see the terminal on its first render, or it never observes.
  return demo ? <Trace demo={demo} /> : null
}

function Trace({ demo }: { demo: AgentDemo }) {
  const { ask, busy } = useChatActions()
  const box = useRef<HTMLDivElement>(null)
  const inView = useInView(box, { once: true, amount: 0.35 })
  const reduced = useReducedMotion()
  const [typed, setTyped] = useState(0)
  const [shown, setShown] = useState(0)
  const [run, setRun] = useState(0)

  // Timers only: the counters start at 0 and Replay resets them. Reduced motion shows it all at once.
  useEffect(() => {
    if (!inView || reduced) return
    const timers: ReturnType<typeof setTimeout>[] = []
    const typeEnd = demo.question.length * TYPE_MS
    for (let i = 1; i <= demo.question.length; i++) timers.push(setTimeout(() => setTyped(i), i * TYPE_MS))
    let at = typeEnd + 300
    demo.steps.forEach((step, i) => {
      at += step.kind === 'answer' ? STEP_MS * 1.6 : STEP_MS
      timers.push(setTimeout(() => setShown(i + 1), at))
    })
    return () => timers.forEach(clearTimeout)
  }, [demo, inView, reduced, run])

  const replay = useCallback(() => {
    setTyped(0)
    setShown(0)
    setRun((r) => r + 1)
  }, [])

  const typedChars = reduced ? demo.question.length : typed
  const shownSteps = reduced ? demo.steps.length : shown
  const finished = shownSteps === demo.steps.length

  return (
    <section className="w-full bg-background px-4 py-16 sm:py-20 md:py-24">
      <div className="mx-auto flex max-w-5xl flex-col gap-8 sm:gap-10">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <SectionHeading eyebrow="Live trace" title="Watch the agent think">
            One real turn of the chat above, slowed down: the model picks a tool, hybrid search finds the passages,
            and the answer streams back with its sources.
          </SectionHeading>
          <div className="flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={replay}
              className="vx-sm vx-press inline-flex h-11 items-center gap-2 bg-card px-4 font-pixel text-sm sm:text-[15px]"
            >
              <RotateCcw className="size-4" /> Replay
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => ask(demo.question)}
              className="vx-sm vx-press inline-flex h-11 items-center gap-2 bg-teal-dark px-4 font-pixel text-sm text-white disabled:opacity-50 sm:text-[15px]"
            >
              <MessageCircle className="size-4" /> Ask it yourself
            </button>
          </div>
        </div>

        <div ref={box} className="vx overflow-hidden rounded-lg bg-[#120d0a] shadow-[0_6px_0_var(--vx-edge)]">
          <div className="flex items-center gap-2 border-b-2 border-[#0a0705] bg-[#2b1d15] px-3.5 py-2.5">
            <span className="size-3 rounded-full bg-[#c8453a]" />
            <span className="size-3 rounded-full bg-[#e3b341]" />
            <span className="size-3 rounded-full bg-[#7cc35c]" />
            <span className="ml-2 truncate font-mono text-xs text-[#b3a08c] sm:text-[13px]">visitor@portfolio: ~/agent — stream</span>
          </div>
          <div
            className="flex min-h-[22rem] flex-col gap-2 overflow-x-auto px-4 py-5 font-mono text-xs leading-relaxed text-[#f4e8d6] sm:min-h-[26rem] sm:px-6 sm:py-6 sm:text-[13px] md:text-sm"
            aria-live="off"
          >
            <p className="flex gap-2.5 whitespace-nowrap">
              <span className="text-[#7cc35c]">visitor ›</span>
              <span>{demo.question.slice(0, typedChars)}</span>
              {!finished && <span className="lp-blink text-[#e39a62]">▌</span>}
            </p>
            {demo.steps.slice(0, shownSteps).map((step, i) => {
              const s = STYLE[step.kind] ?? STYLE.info
              return (
                <p
                  key={`${run}-${i}`}
                  className={cn('flex animate-in gap-2.5 duration-300 fade-in slide-in-from-left-2', s.indent && 'pl-[2ch]')}
                >
                  <span className={cn('w-[2ch] shrink-0', s.markColor)}>{s.mark}</span>
                  <span className={cn('min-w-0 whitespace-pre-wrap', s.color, step.kind === 'answer' && 'max-w-[68ch]')}>
                    {step.text}
                  </span>
                </p>
              )
            })}
          </div>
        </div>

        <ul className="flex flex-wrap gap-2.5" aria-label="Legend">
          {LEGEND.map((l) => (
            <li key={l.name} className="vx-sm inline-flex items-center gap-2 bg-card px-3 py-1.5 font-mono text-xs sm:text-[13px]">
              <span className={cn('size-2.5 border border-vx-edge', l.color)} />
              {l.name}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
