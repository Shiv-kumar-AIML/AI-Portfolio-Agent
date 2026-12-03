import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Binary,
  ChevronDown,
  Combine,
  type LucideIcon,
  MessageCircle,
  Search,
  Text,
  Trophy,
} from 'lucide-react'
import { motion, useInView, useReducedMotion } from 'motion/react'
import { type FormEvent, type KeyboardEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { explainRag } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { RagChunkRef, RagExplain } from '@/types'
import { SectionHeading } from './SectionHeading'
import { shortTitle, useProjects } from './data'

type StageId = 'query' | 'embed' | 'search' | 'fuse' | 'rerank'
type TimingKey = keyof RagExplain['timings_ms']
type Row = RagChunkRef & { score: number }
type FusedRow = RagExplain['fused'][number]

const STAGES: Array<{ id: StageId; title: string; icon: LucideIcon; ms: TimingKey[] }> = [
  { id: 'query', title: 'Query', icon: Text, ms: [] },
  { id: 'embed', title: 'Embed', icon: Binary, ms: ['embed'] },
  { id: 'search', title: 'BM25 + Dense', icon: Search, ms: ['bm25', 'dense'] },
  { id: 'fuse', title: 'RRF fuse', icon: Combine, ms: ['fuse'] },
  { id: 'rerank', title: 'Rerank', icon: Trophy, ms: ['rerank'] },
]

const REVEAL_MS = 650
const MAX_QUERY = 200
const SHORT_LIST = 5
/** The k in reciprocal-rank fusion: score = Σ 1 / (RRF_K + rank). */
const RRF_K = 60

// Chart colours: orange = keywords (BM25), teal = meaning (dense). The same pair as the embedding grid.
const KEYWORD = 'rgb(227 154 98)'
const MEANING = 'rgb(79 179 187)'

const label = (c: RagChunkRef) => (c.section ? `${c.title} — ${c.section}` : c.title)

/** The chunk text is markdown; the snippet is shown as plain text. */
const plain = (text: string) =>
  text
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const norm = (word: string) => word.toLowerCase().replace(/[^a-z0-9.+#]/g, '')

/** The BM25 term a word of the query became, or null when it was dropped. */
const termFor = (word: string, terms: string[]) => {
  const w = norm(word)
  return w ? (terms.find((t) => w.startsWith(t) || t.startsWith(w)) ?? null) : null
}

/** Wraps the words that match a query term (terms are stems, so "pipelines" matches "pipelin"). */
function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const useful = terms.filter((t) => t.length >= 2)
  if (!useful.length) return <>{text}</>
  return (
    <>
      {text.split(/(\s+)/).map((word, i) => {
        const w = norm(word)
        const hit = w && useful.some((t) => w.startsWith(t))
        return hit ? (
          <mark key={i} className="rounded-sm bg-[#ffd27a]/70 px-0.5 text-inherit dark:bg-[#e39a62]/45">
            {word}
          </mark>
        ) : (
          word
        )
      })}
    </>
  )
}

/** Step 1: the question word by word — what each word became, or that it was dropped. */
function QueryTokens({ query, terms }: { query: string; terms: string[] }) {
  const tokens = query.split(/\s+/).filter(Boolean)
  return (
    <div className="flex flex-col gap-4">
      <Caption>Your question, word by word</Caption>
      <div className="flex flex-wrap gap-x-2 gap-y-3">
        {tokens.map((word, i) => {
          const term = termFor(word, terms)
          return (
            <div
              key={`${word}-${i}`}
              className="flex animate-in flex-col items-center gap-1 fade-in slide-in-from-bottom-1"
              style={{ animationDelay: `${i * 60}ms`, animationFillMode: 'both' }}
            >
              <span
                className={cn(
                  'rounded-md border-2 px-2.5 py-1 font-mono text-sm sm:text-base md:text-lg',
                  term ? 'border-primary bg-primary/10 text-foreground' : 'border-dashed border-border text-muted-foreground/60 line-through'
                )}
              >
                {word}
              </span>
              <span className={cn('font-mono text-[10px] sm:text-[11px]', term ? 'text-primary' : 'text-muted-foreground/60')}>
                {term ? (term === norm(word) ? 'kept' : `→ ${term}`) : 'dropped'}
              </span>
            </div>
          )
        })}
      </div>
      <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-3">
        <Caption>BM25 will look for</Caption>
        <div className="flex flex-wrap gap-1.5">
          {terms.length ? (
            terms.map((t, i) => (
              <span key={`${t}-${i}`} className="rounded-sm bg-[#120d0a] px-2 py-0.5 font-mono text-xs text-[#7fe3ea] sm:text-sm">
                {t}
              </span>
            ))
          ) : (
            <span className="text-xs text-muted-foreground italic sm:text-sm">No keywords left — only meaning search can help here.</span>
          )}
        </div>
      </div>
    </div>
  )
}

/** Step 2: the query embedding as a heat grid — each cell one dimension, orange positive, teal negative. */
function VectorGrid({ vector }: { vector: number[] }) {
  const peak = Math.max(...vector.map(Math.abs), 1e-6)
  return (
    <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[2px] sm:grid-cols-[repeat(32,minmax(0,1fr))] lg:gap-[3px]">
      {vector.map((v, i) => {
        const a = Math.min(1, Math.abs(v) / peak)
        return (
          <span
            key={i}
            title={`dim ${i}: ${v}`}
            className="aspect-square animate-in rounded-[2px] fade-in zoom-in-50"
            style={{
              background: v >= 0 ? `rgb(227 154 98 / ${0.12 + a * 0.88})` : `rgb(47 127 134 / ${0.12 + a * 0.88})`,
              animationDelay: `${(i % 32) * 10 + Math.floor(i / 32) * 15}ms`,
              animationDuration: '350ms',
              animationFillMode: 'both',
            }}
          />
        )
      })}
    </div>
  )
}

/** Step 3: how much the two searches agree — found by words only, by both, by meaning only. */
function Overlap({ bm25, dense }: { bm25: Row[]; dense: Row[] }) {
  const b = new Set(bm25.map((r) => r.id))
  const d = new Set(dense.map((r) => r.id))
  const both = [...b].filter((id) => d.has(id)).length
  const parts = [
    { n: b.size - both, label: 'only words', color: KEYWORD },
    { n: both, label: 'both agree', color: `linear-gradient(90deg, ${KEYWORD}, ${MEANING})` },
    { n: d.size - both, label: 'only meaning', color: MEANING },
  ]
  const total = Math.max(1, parts.reduce((s, p) => s + p.n, 0))
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex h-7 overflow-hidden rounded-md border-2 border-vx-edge">
        {parts.map(
          (p) =>
            p.n > 0 && (
              <motion.span
                key={p.label}
                initial={{ width: 0 }}
                animate={{ width: `${(p.n / total) * 100}%` }}
                transition={{ duration: 0.6, ease: 'easeOut' }}
                className="grid place-items-center font-mono text-[11px] font-semibold text-[#120d0a] sm:text-xs"
                style={{ background: p.color }}
              >
                {p.n}
              </motion.span>
            )
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">
        {parts.map((p) => (
          <span key={p.label} className="inline-flex items-center gap-1.5">
            <span className="size-2.5 rounded-sm" style={{ background: p.color }} />
            {p.n} {p.label}
          </span>
        ))}
      </div>
      {bm25.length === 0 && (
        <p className="rounded-md border border-[#e39a62]/50 bg-[#e39a62]/10 px-2.5 py-1.5 text-[11px] sm:text-xs">
          No passage shares these exact words, so meaning search carried this question on its own. That is why the
          pipeline runs both.
        </p>
      )}
    </div>
  )
}

/** A ranked list with score bars. Hovering a row highlights the same chunk in every list. */
function RankList({
  title,
  note,
  rows,
  hover,
  onHover,
  topIds,
  digits = 3,
  color = MEANING,
}: {
  title: string
  note?: string
  rows: Row[]
  hover: string | null
  onHover: (id: string | null) => void
  topIds: Set<string>
  digits?: number
  color?: string
}) {
  const max = Math.max(...rows.map((r) => r.score), 1e-9)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="inline-flex items-center gap-1.5 font-pixel text-xs font-bold sm:text-sm">
          <span className="size-2.5 rounded-sm" style={{ background: color }} />
          {title}
        </h4>
        {note && <p className="text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">{note}</p>}
      </div>
      {rows.length === 0 ? (
        <p className="rounded-sm border border-dashed border-border px-2 py-3 text-center text-xs text-muted-foreground italic sm:text-sm">
          No matches.
        </p>
      ) : (
        <ol className="flex flex-col gap-0.5">
          {rows.map((r, i) => (
            <RowShell key={r.id} id={r.id} i={i} hover={hover} onHover={onHover} star={topIds.has(r.id)}>
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 opacity-25"
                style={{ width: `${(r.score / max) * 100}%`, background: color }}
              />
              <span className="relative w-[2ch] shrink-0 text-right text-muted-foreground">{i + 1}</span>
              <RowLabel row={r} star={topIds.has(r.id)} />
              <span className="relative shrink-0 tabular-nums text-muted-foreground">{r.score.toFixed(digits)}</span>
            </RowShell>
          ))}
        </ol>
      )}
    </div>
  )
}

/** Step 4: the fused list, each score bar split into what BM25 gave it and what dense search gave it. */
function FusedList({
  rows,
  hover,
  onHover,
  topIds,
}: {
  rows: FusedRow[]
  hover: string | null
  onHover: (id: string | null) => void
  topIds: Set<string>
}) {
  const part = (rank: number | null) => (rank ? 1 / (RRF_K + rank) : 0)
  const max = Math.max(...rows.map((r) => part(r.bm25_rank) + part(r.dense_rank)), 1e-9)
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">
        <span className="inline-flex items-center gap-3">
          <span className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm" style={{ background: KEYWORD }} /> from BM25
          </span>
          <span className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm" style={{ background: MEANING }} /> from dense
          </span>
        </span>
        <span>B / D = rank in each search</span>
      </div>
      <ol className="flex flex-col gap-0.5">
        {rows.map((r, i) => {
          const b = part(r.bm25_rank)
          const d = part(r.dense_rank)
          return (
            <RowShell key={r.id} id={r.id} i={i} hover={hover} onHover={onHover} star={topIds.has(r.id)}>
              <span aria-hidden="true" className="absolute inset-y-0 left-0 flex opacity-30">
                <span style={{ width: `${(b / max) * 100}cqw`, background: KEYWORD }} />
                <span style={{ width: `${(d / max) * 100}cqw`, background: MEANING }} />
              </span>
              <span className="relative w-[2ch] shrink-0 text-right text-muted-foreground">{i + 1}</span>
              <RowLabel row={r} star={topIds.has(r.id)} />
              <span className="relative hidden shrink-0 gap-1 sm:flex">
                <RankBadge name="B" rank={r.bm25_rank} />
                <RankBadge name="D" rank={r.dense_rank} />
              </span>
              <span className="relative shrink-0 tabular-nums text-muted-foreground">{r.score.toFixed(4)}</span>
            </RowShell>
          )
        })}
      </ol>
    </div>
  )
}

function RowShell({
  id,
  i,
  hover,
  onHover,
  star,
  children,
}: {
  id: string
  i: number
  hover: string | null
  onHover: (id: string | null) => void
  star: boolean
  children: ReactNode
}) {
  return (
    <li
      onMouseEnter={() => onHover(id)}
      onMouseLeave={() => onHover(null)}
      className={cn(
        'relative flex animate-in items-center gap-2 overflow-hidden rounded-sm px-2 py-1 font-mono text-[11px] [container-type:inline-size] fade-in slide-in-from-left-1 sm:text-xs md:py-1.5 md:text-[13px]',
        hover === id ? 'ring-1 ring-primary' : star && 'ring-1 ring-[#e39a62]/40'
      )}
      style={{ animationDelay: `${Math.min(i, 10) * 25}ms`, animationFillMode: 'both' }}
    >
      {children}
    </li>
  )
}

function RowLabel({ row, star }: { row: RagChunkRef; star: boolean }) {
  return (
    <span className="relative min-w-0 flex-1 truncate font-sans" title={label(row)}>
      {star && <span className="mr-1 text-[#e39a62]">★</span>}
      {label(row)}
    </span>
  )
}

/** Step 5: a slope chart — every final source, from its place after fusion to its place after the reranker. */
function SlopeChart({
  top,
  hover,
  onHover,
}: {
  top: RagExplain['top']
  hover: string | null
  onHover: (id: string | null) => void
}) {
  const reduced = useReducedMotion()
  const n = Math.max(top.length, ...top.map((t) => t.fused_rank))
  const W = 560
  const H = 170
  const [x0, x1, pad] = [44, W - 44, 10]
  const yL = (rank: number) => pad + ((rank - 1) * (H - 2 * pad)) / Math.max(1, n - 1)
  const yR = (rank: number) => pad + ((rank - 1) * (H - 2 * pad)) / Math.max(1, top.length - 1)
  // Left-hand labels of neighbouring ranks would overlap: label a rank only when it has room.
  const labelled = new Set<number>()
  let lastY = -Infinity
  for (const r of top.map((t) => t.fused_rank).sort((a, b) => a - b)) {
    if (yL(r) - lastY >= 12) {
      labelled.add(r)
      lastY = yL(r)
    }
  }
  return (
    <div className="flex flex-col gap-1">
      <div className="flex justify-between font-pixel text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">
        <span>after fusion</span>
        <span>after rerank</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full" role="img" aria-label="How the reranker reordered the fused shortlist">
        {Array.from({ length: n }, (_, i) => (
          <circle key={i} cx={x0} cy={yL(i + 1)} r={2} className="fill-border" />
        ))}
        {top.map((t, i) => {
          const moved = t.fused_rank - (i + 1)
          const color = moved > 0 ? '#7cc35c' : moved < 0 ? '#e0675c' : 'var(--muted-foreground)'
          const on = hover === t.id
          return (
            <g
              key={t.id}
              onMouseEnter={() => onHover(t.id)}
              onMouseLeave={() => onHover(null)}
              opacity={hover && !on ? 0.3 : 1}
              className="cursor-default transition-opacity"
            >
              <motion.path
                d={`M${x0},${yL(t.fused_rank)} C${(x0 + x1) / 2},${yL(t.fused_rank)} ${(x0 + x1) / 2},${yR(i + 1)} ${x1},${yR(i + 1)}`}
                fill="none"
                stroke={color}
                strokeWidth={on ? 3.5 : 2.25}
                strokeLinecap="round"
                initial={reduced ? false : { pathLength: 0 }}
                animate={{ pathLength: 1 }}
                transition={{ duration: 0.7, delay: i * 0.12, ease: 'easeInOut' }}
              />
              <circle cx={x0} cy={yL(t.fused_rank)} r={4} fill={color} />
              <circle cx={x1} cy={yR(i + 1)} r={5} fill={color} />
              {labelled.has(t.fused_rank) && (
                <text x={x0 - 9} y={yL(t.fused_rank) + 3.5} textAnchor="end" className="fill-muted-foreground font-mono text-[11px]">
                  #{t.fused_rank}
                </text>
              )}
              <text x={x1 + 10} y={yR(i + 1) + 3.5} className="fill-foreground font-mono text-[11px] font-semibold">
                #{i + 1}
              </text>
            </g>
          )
        })}
      </svg>
    </div>
  )
}

/**
 * The visitor types a question and watches the real retrieval pipeline run on it, as one console: a strip of
 * the five stages, and below it the selected stage — what it does on the left, what it did to this question on
 * the right. Everything comes from POST /api/rag/explain, the same search the chat agent's tool runs.
 */
export function RagExplorer() {
  const { ask, busy, profile } = useChatActions()
  const projects = useProjects()
  const examples = [
    profile?.agentDemo?.question,
    ...(projects ?? []).filter((p) => p.featured).slice(0, 2).map((p) => `What is ${shortTitle(p.title)}?`),
  ].filter((q): q is string => !!q)

  const [query, setQuery] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [result, setResult] = useState<RagExplain | null>(null)
  const [stepsShown, setRevealed] = useState(0)
  const [picked, setPicked] = useState<number | null>(null)
  const [showAll, setShowAll] = useState(false)
  const [hover, setHover] = useState<string | null>(null)
  const reduced = useReducedMotion()
  const box = useRef<HTMLElement>(null)
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const inView = useInView(box, { once: true, amount: 0.2 })
  const started = useRef(false)
  // Only the newest search may write its result: an older one that answers late is dropped.
  const latest = useRef(0)

  const run = useCallback(async (q: string) => {
    const text = q.trim()
    if (!text) return setError('Type a question first.')
    if (text.length > MAX_QUERY) return setError(`Keep it under ${MAX_QUERY} characters.`)
    const id = ++latest.current
    started.current = true
    setQuery(text)
    setError(null)
    setLoading(true)
    setRevealed(0)
    setPicked(null)
    setShowAll(false)
    try {
      const res = await explainRag(text)
      if (id === latest.current) setResult(res)
    } catch (e) {
      if (id !== latest.current) return
      setResult(null)
      setError(e instanceof Error ? e.message : 'Search failed — please try again.')
    } finally {
      if (id === latest.current) setLoading(false)
    }
  }, [])

  // The first time the section is seen, run the first example so it never sits empty.
  const firstExample = examples[0]
  useEffect(() => {
    if (inView && !started.current && firstExample) {
      started.current = true
      void run(firstExample)
    }
  }, [inView, firstExample, run])

  // Stages light up one after another once the result is in (all at once with reduced motion).
  const revealed = reduced ? STAGES.length : stepsShown
  useEffect(() => {
    if (!result || reduced) return
    const timers = STAGES.map((_, i) => setTimeout(() => setRevealed((r) => Math.max(r, i + 1)), i * REVEAL_MS))
    return () => timers.forEach(clearTimeout)
  }, [result, reduced])

  // The screen follows the animation until the visitor picks a stage; then it stays on their pick.
  const selected = picked ?? Math.max(0, revealed - 1)
  const pick = (i: number) => {
    const next = Math.max(0, Math.min(STAGES.length - 1, i))
    if (result) setRevealed(STAGES.length)
    setPicked(next)
    return next
  }
  const onTabKey = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    e.preventDefault()
    tabs.current[pick(selected + step)]?.focus()
  }

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void run(query)
  }

  const topIds = new Set(result?.top.map((t) => t.id) ?? [])
  const stageState = (i: number): 'idle' | 'running' | 'done' =>
    loading ? (i === 0 ? 'running' : 'idle') : result && i < revealed ? 'done' : 'idle'
  const ms = (keys: TimingKey[]) => (keys.length && result ? keys.reduce((sum, k) => sum + (result.timings_ms[k] ?? 0), 0) : null)
  const totalMs = result ? Object.values(result.timings_ms).reduce((a, b) => a + (b ?? 0), 0) : null
  const stage = STAGES[selected]
  const ready = !!result && !loading && selected < revealed
  const cut = <T,>(rows: T[]) => (showAll ? rows : rows.slice(0, SHORT_LIST))
  const longest = result ? Math.max(result.bm25.length, result.dense.length, result.fused.length) : 0

  return (
    <section ref={box} className="w-full bg-background px-4 py-16 sm:py-20 md:py-24">
      <div className="mx-auto flex max-w-6xl flex-col gap-6 sm:gap-8">
        <SectionHeading eyebrow="Under the hood" title="Watch my RAG search">
          Ask anything. It runs the same search my chat agent uses on my notes. Click a step to see what it did to your
          question.
        </SectionHeading>

        <div className="vx flex flex-col overflow-hidden bg-card">
          {/* the query box */}
          <form onSubmit={onSubmit} noValidate className="flex flex-col gap-3 border-b-2 border-border p-3 sm:p-5">
            <div className="flex flex-col gap-2 sm:flex-row sm:gap-3">
              <input
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value)
                  if (error) setError(null)
                }}
                maxLength={MAX_QUERY}
                placeholder="Ask about a project, a skill, a tool…"
                aria-label="Search query"
                aria-invalid={!!error}
                className="h-12 min-w-0 flex-1 rounded-md border-2 border-border bg-background px-4 font-mono text-sm outline-none placeholder:text-muted-foreground focus-visible:border-primary aria-invalid:border-destructive sm:text-base md:h-14 md:text-lg"
              />
              <button
                type="submit"
                className="vx-sm vx-press inline-flex h-12 items-center justify-center gap-2 bg-teal-dark px-6 font-pixel text-sm text-white disabled:opacity-60 sm:text-base md:h-14 md:text-lg"
              >
                <Search className={cn('size-4 md:size-5', loading && 'animate-pulse')} /> {loading ? 'Searching…' : 'Run search'}
              </button>
            </div>
            {error && (
              <p role="alert" className="text-xs text-destructive sm:text-sm">
                {error}
              </p>
            )}
            {examples.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-[11px] text-muted-foreground sm:text-xs md:text-sm">Try:</span>
                {examples.map((q) => (
                  <button
                    key={q}
                    type="button"
                    onClick={() => void run(q)}
                    className="rounded-full border border-border bg-secondary px-2.5 py-0.5 text-[11px] hover:border-primary hover:text-primary disabled:opacity-60 sm:px-3 sm:py-1 sm:text-xs md:text-sm"
                  >
                    {q}
                  </button>
                ))}
              </div>
            )}
          </form>

          {/* the funnel in one line */}
          {result && !loading && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 border-b-2 border-border bg-secondary/60 px-3 py-2 font-mono text-[10px] text-muted-foreground sm:px-5 sm:text-xs md:text-sm">
              <span className="whitespace-nowrap">
                <b className="font-semibold text-foreground">{result.corpus_chunks}</b> passages →
              </span>
              <span className="whitespace-nowrap">
                <b className="font-semibold" style={{ color: KEYWORD }}>
                  {result.bm25.length}
                </b>{' '}
                +{' '}
                <b className="font-semibold" style={{ color: MEANING }}>
                  {result.dense.length}
                </b>{' '}
                candidates →
              </span>
              <span className="whitespace-nowrap">
                <b className="font-semibold text-foreground">{result.fused.length}</b> fused →
              </span>
              <span className="whitespace-nowrap">
                <b className="font-semibold text-primary">{result.top.length}</b> sources
              </span>
              {totalMs !== null && <span className="ml-auto whitespace-nowrap">{(totalMs / 1000).toFixed(2)} s total</span>}
            </p>
          )}

          {/* the pipeline: one key per stage */}
          <div
            role="tablist"
            aria-label="Retrieval steps"
            onKeyDown={onTabKey}
            className="flex snap-x snap-mandatory gap-4 overflow-x-auto p-3 sm:gap-6 sm:p-5"
          >
            {STAGES.map((s, i) => {
              const st = stageState(i)
              const on = i === selected
              const Icon = s.icon
              const t = st === 'done' ? ms(s.ms) : null
              return (
                <button
                  key={s.id}
                  ref={(el) => {
                    tabs.current[i] = el
                  }}
                  type="button"
                  role="tab"
                  id={`rag-tab-${s.id}`}
                  aria-selected={on}
                  aria-controls="rag-screen"
                  tabIndex={on ? 0 : -1}
                  onClick={() => pick(i)}
                  className={cn(
                    'relative flex min-w-[8.5rem] flex-1 shrink-0 snap-start items-center gap-2.5 rounded-md border-2 px-3 py-2.5 text-left transition-colors duration-300 sm:min-w-0 md:py-3',
                    'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#e39a62]',
                    // the connector to the previous key
                    i > 0 &&
                      "before:absolute before:top-1/2 before:right-full before:h-0.5 before:w-4 before:transition-colors before:duration-500 before:content-[''] sm:before:w-6",
                    i > 0 && (st === 'done' ? 'before:bg-primary' : 'before:bg-border'),
                    on
                      ? 'border-vx-edge bg-primary text-primary-foreground shadow-[0_0_0_4px_color-mix(in_oklab,var(--primary)_30%,transparent)]'
                      : st === 'done'
                        ? 'border-vx-edge bg-teal-dark text-white hover:bg-primary/80'
                        : 'border-border bg-secondary text-muted-foreground hover:border-primary'
                  )}
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-black/15 md:size-8">
                    <Icon className={cn('size-4 md:size-[18px]', st === 'running' && 'animate-pulse')} />
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-pixel text-xs leading-tight sm:text-sm md:text-base">{s.title}</span>
                    <span className="font-mono text-[10px] opacity-80 sm:text-[11px] md:text-xs">
                      {t !== null ? `${Math.round(t)} ms` : st === 'running' ? '…' : `step ${i + 1}`}
                    </span>
                  </span>
                </button>
              )
            })}
          </div>

          {/* the screen: the selected stage */}
          <div
            id="rag-screen"
            role="tabpanel"
            aria-labelledby={`rag-tab-${stage.id}`}
            className="grid border-t-2 border-border md:h-[30rem] md:grid-cols-[minmax(0,4fr)_minmax(0,7fr)]"
          >
            <div
              key={`explain-${stage.id}`}
              className="flex animate-in flex-col gap-3 border-b-2 border-border p-4 duration-300 fade-in sm:p-5 md:overflow-y-auto md:border-r-2 md:border-b-0 md:p-6"
            >
              <p className="font-mono text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">
                Step {selected + 1} of {STAGES.length}
              </p>
              <h3 className="font-pixel text-lg leading-tight font-bold sm:text-xl md:text-2xl">{STEP_TEXT[stage.id].title}</h3>
              <p className="text-sm leading-relaxed text-muted-foreground md:text-[15px]">{STEP_TEXT[stage.id].body}</p>
              {result && <StepFact stage={stage.id} result={result} />}
              {stage.id === 'rerank' && ready && result && (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => ask(result.query)}
                  className="vx-sm vx-press mt-1 inline-flex h-11 items-center justify-center gap-2 bg-teal-dark px-4 font-pixel text-sm text-white disabled:opacity-50 md:text-base"
                >
                  <MessageCircle className="size-4" /> Ask the agent this
                </button>
              )}
              <div className="mt-auto flex gap-2 pt-2">
                <button
                  type="button"
                  disabled={selected === 0}
                  onClick={() => pick(selected - 1)}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-md border border-border bg-secondary font-pixel text-xs hover:border-primary disabled:opacity-40 sm:text-sm"
                >
                  <ArrowLeft className="size-3.5" /> Prev
                </button>
                <button
                  type="button"
                  disabled={selected === STAGES.length - 1}
                  onClick={() => pick(selected + 1)}
                  className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-md border border-border bg-secondary font-pixel text-xs hover:border-primary disabled:opacity-40 sm:text-sm"
                >
                  Next <ArrowRight className="size-3.5" />
                </button>
              </div>
            </div>

            <div className="max-h-[32rem] overflow-y-auto bg-background/60 p-4 sm:p-5 md:max-h-none md:p-6">
              {!ready ? (
                <div className="flex h-full min-h-40 flex-col justify-center gap-2.5" aria-live="polite">
                  {loading || result ? (
                    <>
                      {[0, 1, 2, 3, 4].map((i) => (
                        <span key={i} className="h-6 animate-pulse rounded-sm bg-secondary" style={{ width: `${92 - i * 13}%` }} />
                      ))}
                      <span className="sr-only">Running the search…</span>
                    </>
                  ) : (
                    <p className="text-center text-xs text-muted-foreground sm:text-sm">Run a search to see this step.</p>
                  )}
                </div>
              ) : (
                <div key={`data-${stage.id}`} className="flex animate-in flex-col gap-4 duration-300 fade-in">
                  {stage.id === 'query' && <QueryTokens query={result.query} terms={result.terms} />}

                  {stage.id === 'embed' &&
                    (result.embedding ? (
                      <>
                        <div className="flex justify-between gap-2">
                          <Caption>Each square is one of {result.embedding.dims} numbers</Caption>
                          <Caption>
                            <span style={{ color: KEYWORD }}>■</span> positive · <span style={{ color: MEANING }}>■</span> negative
                          </Caption>
                        </div>
                        <VectorGrid vector={result.embedding.vector} />
                        {result.dense.length > 0 && (
                          <div className="flex flex-col gap-1.5 rounded-md border border-border bg-card p-3">
                            <Caption>Closest passages by meaning</Caption>
                            {result.dense.slice(0, 3).map((r) => (
                              <p key={r.id} className="flex items-center gap-2 text-xs sm:text-sm">
                                <span className="min-w-0 flex-1 truncate">{label(r)}</span>
                                <span className="shrink-0 font-mono text-[11px] text-muted-foreground sm:text-xs">
                                  cos {r.score.toFixed(3)}
                                </span>
                              </p>
                            ))}
                          </div>
                        )}
                      </>
                    ) : (
                      <p className="text-xs text-muted-foreground italic sm:text-sm">
                        The embedding model is still loading, so this search used keywords only.
                      </p>
                    ))}

                  {stage.id === 'search' && (
                    <>
                      <Overlap bm25={result.bm25} dense={result.dense} />
                      <div className="grid gap-4 lg:grid-cols-2">
                        <RankList title="BM25" note="same words" color={KEYWORD} rows={cut(result.bm25)} digits={2} {...{ hover, topIds }} onHover={setHover} />
                        <RankList title="Dense" note="same meaning" color={MEANING} rows={cut(result.dense)} {...{ hover, topIds }} onHover={setHover} />
                      </div>
                    </>
                  )}

                  {stage.id === 'fuse' && <FusedList rows={cut(result.fused)} hover={hover} onHover={setHover} topIds={topIds} />}

                  {(stage.id === 'search' || stage.id === 'fuse') && longest > SHORT_LIST && (
                    <button
                      type="button"
                      onClick={() => setShowAll((v) => !v)}
                      className="inline-flex items-center gap-1 self-start text-xs text-primary hover:underline sm:text-sm"
                    >
                      <ChevronDown className={cn('size-4 transition-transform', showAll && 'rotate-180')} />
                      {showAll ? `Show top ${SHORT_LIST}` : `Show all ${longest}`}
                    </button>
                  )}

                  {stage.id === 'rerank' && (
                    <>
                      <SlopeChart top={result.top} hover={hover} onHover={setHover} />
                      <ol className="flex flex-col gap-1.5">
                        {result.top.map((t, i) => (
                          <li
                            key={t.id}
                            onMouseEnter={() => setHover(t.id)}
                            onMouseLeave={() => setHover(null)}
                            className={cn(
                              'flex animate-in gap-2.5 rounded-md border border-border bg-card p-2 fade-in slide-in-from-bottom-1 sm:p-2.5',
                              hover === t.id && 'ring-2 ring-primary'
                            )}
                            style={{ animationDelay: `${i * 70}ms`, animationFillMode: 'both' }}
                          >
                            <span className="grid size-7 shrink-0 place-items-center rounded-sm bg-teal-dark font-pixel text-sm text-white">
                              {i + 1}
                            </span>
                            <div className="flex min-w-0 flex-1 flex-col gap-0.5">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                <p className="min-w-0 truncate text-xs font-semibold sm:text-sm">{label(t)}</p>
                                <Movement moved={t.fused_rank - (i + 1)} from={t.fused_rank} />
                                {t.rerank_score !== null && (
                                  <span className="font-mono text-[10px] text-muted-foreground sm:text-[11px]">
                                    {t.rerank_score.toFixed(2)}
                                  </span>
                                )}
                              </div>
                              <p className="line-clamp-1 text-[11px] text-muted-foreground sm:text-xs">
                                <Highlight text={plain(t.snippet)} terms={result.terms} />
                              </p>
                            </div>
                          </li>
                        ))}
                      </ol>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  )
}

/** What each stage does, in plain words: the left half of the screen. */
const STEP_TEXT: Record<StageId, { title: string; body: string }> = {
  query: {
    title: 'Your question, as search terms',
    body: 'Common words are dropped and the rest are cut to their stem, so "pipelines" and "pipeline" match. These stems are what the keyword search looks for.',
  },
  embed: {
    title: 'Your question, as meaning',
    body: 'A small model turns the whole question into a list of numbers. Passages whose numbers point the same way mean the same thing, even when they use different words.',
  },
  search: {
    title: 'Two searches, side by side',
    body: 'BM25 finds passages that share your words. Dense search finds passages that share your meaning. Each keeps its own top 20, and the bar shows how much they agree.',
  },
  fuse: {
    title: 'Merging the two lists',
    body: 'Reciprocal-rank fusion scores every passage by its rank in both lists. Each bar shows how much of the score came from each search, so a passage both agree on rises to the top.',
  },
  rerank: {
    title: 'The final five',
    body: 'A cross-encoder reads your question and each passage together. It is slower but much more accurate, so it only judges the fused shortlist. The lines show how it reordered them; these five go to the chat as its sources.',
  },
}

/** The one technical detail of a stage for this run: model, formula or corpus size. */
function StepFact({ stage, result }: { stage: StageId; result: RagExplain }) {
  const fact: Record<StageId, string> = {
    query: `${result.terms.length} term${result.terms.length === 1 ? '' : 's'} kept`,
    embed: result.embedding ? `${result.embedding.model} · ${result.embedding.dims} dims` : 'dense search warming up',
    search: `over ${result.corpus_chunks} passages`,
    fuse: `score = Σ 1 / (${RRF_K} + rank)`,
    rerank: result.reranker ? `cross-encoder · ${result.reranker}` : 'reranker unavailable — fused order kept',
  }
  return (
    <p className="self-start rounded-sm bg-secondary px-2 py-1 font-mono text-[11px] break-all text-foreground sm:text-xs md:text-[13px]">
      {fact[stage]}
    </p>
  )
}

function Caption({ children }: { children: ReactNode }) {
  return <p className="text-[10px] text-muted-foreground sm:text-[11px] md:text-xs">{children}</p>
}

function RankBadge({ name, rank }: { name: string; rank: number | null }) {
  return (
    <span
      className={cn(
        'rounded-sm px-1 font-mono text-[10px] sm:text-[11px]',
        rank ? 'bg-primary/15 text-primary' : 'bg-secondary text-muted-foreground/60'
      )}
      title={rank ? `${name === 'B' ? 'BM25' : 'Dense'} rank ${rank}` : `not in the ${name === 'B' ? 'BM25' : 'dense'} top 20`}
    >
      {name}
      {rank ?? '–'}
    </span>
  )
}

function Movement({ moved, from }: { moved: number; from: number }) {
  if (moved === 0) return <span className="font-mono text-[10px] text-muted-foreground sm:text-[11px]">= #{from}</span>
  const up = moved > 0
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-sm px-1 font-mono text-[10px] sm:text-[11px]',
        up ? 'bg-[#7cc35c]/20 text-[#3f7d2c] dark:text-[#9be07d]' : 'bg-destructive/10 text-destructive'
      )}
      title={`was #${from} after fusion`}
    >
      <Icon className="size-3" /> from #{from}
    </span>
  )
}
