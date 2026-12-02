import {
  ArrowDown,
  ArrowUp,
  Binary,
  Combine,
  type LucideIcon,
  MessageCircle,
  Search,
  Sparkles,
  Text,
  Trophy,
} from 'lucide-react'
import { useInView, useReducedMotion } from 'motion/react'
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from 'react'
import { useChatActions } from '@/components/chat/ChatActions'
import { explainRag } from '@/lib/api'
import { cn } from '@/lib/utils'
import type { RagChunkRef, RagExplain } from '@/types'
import { SectionHeading } from './SectionHeading'
import { shortTitle, useProjects } from './data'

type StageId = 'query' | 'embed' | 'search' | 'fuse' | 'rerank'

const STAGES: Array<{ id: StageId; title: string; icon: LucideIcon; ms: Array<keyof RagExplain['timings_ms']> }> = [
  { id: 'query', title: 'Query', icon: Text, ms: [] },
  { id: 'embed', title: 'Embed', icon: Binary, ms: ['embed'] },
  { id: 'search', title: 'BM25 + Dense', icon: Search, ms: ['bm25', 'dense'] },
  { id: 'fuse', title: 'RRF fuse', icon: Combine, ms: ['fuse'] },
  { id: 'rerank', title: 'Rerank', icon: Trophy, ms: ['rerank'] },
]

const REVEAL_MS = 650
const MAX_QUERY = 200

const label = (c: RagChunkRef) => (c.section ? `${c.title} — ${c.section}` : c.title)

/** The chunk text is markdown; the snippet is shown as plain text. */
const plain = (text: string) =>
  text
    .replace(/[*_`#>|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/** Wraps the words that match a query term (terms are stems, so "pipelines" matches "pipelin"). */
function Highlight({ text, terms }: { text: string; terms: string[] }) {
  const useful = terms.filter((t) => t.length >= 2)
  if (!useful.length) return <>{text}</>
  return (
    <>
      {text.split(/(\s+)/).map((word, i) => {
        const w = word.toLowerCase().replace(/[^a-z0-9.+#]/g, '')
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

/** The query embedding as a heat strip: each cell is one dimension, orange positive, teal negative. */
function VectorGrid({ vector }: { vector: number[] }) {
  const peak = Math.max(...vector.map(Math.abs), 1e-6)
  return (
    <div className="grid grid-cols-[repeat(24,minmax(0,1fr))] gap-[2px] sm:grid-cols-[repeat(32,minmax(0,1fr))] md:grid-cols-[repeat(48,minmax(0,1fr))]">
      {vector.map((v, i) => {
        const a = Math.min(1, Math.abs(v) / peak)
        return (
          <span
            key={i}
            title={`dim ${i}: ${v}`}
            className="aspect-square animate-in rounded-[2px] fade-in zoom-in-50"
            style={{
              background: v >= 0 ? `rgb(227 154 98 / ${0.12 + a * 0.88})` : `rgb(47 127 134 / ${0.12 + a * 0.88})`,
              animationDelay: `${(i % 48) * 12}ms`,
              animationDuration: '400ms',
              animationFillMode: 'both',
            }}
          />
        )
      })}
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
  extra,
}: {
  title: string
  note: string
  rows: Array<RagChunkRef & { score: number }>
  hover: string | null
  onHover: (id: string | null) => void
  topIds: Set<string>
  extra?: (row: RagChunkRef & { score: number }) => ReactNode
}) {
  const max = Math.max(...rows.map((r) => r.score), 1e-9)
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex items-baseline justify-between gap-2">
        <h4 className="font-pixel text-sm font-bold sm:text-base">{title}</h4>
        <p className="text-[11px] text-muted-foreground sm:text-xs">{note}</p>
      </div>
      {rows.length === 0 ? (
        <p className="text-xs text-muted-foreground italic sm:text-sm">No matches.</p>
      ) : (
        <ol className="flex flex-col gap-0.5">
          {rows.map((r, i) => (
            <li
              key={r.id}
              onMouseEnter={() => onHover(r.id)}
              onMouseLeave={() => onHover(null)}
              className={cn(
                'relative flex animate-in items-center gap-2 overflow-hidden rounded-sm px-2 py-1 font-mono text-[11px] fade-in slide-in-from-left-1 sm:text-xs',
                hover === r.id ? 'bg-primary/15 ring-1 ring-primary' : topIds.has(r.id) && 'bg-[#ffd27a]/20'
              )}
              style={{ animationDelay: `${i * 25}ms`, animationFillMode: 'both' }}
            >
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 bg-primary/10"
                style={{ width: `${(r.score / max) * 100}%` }}
              />
              <span className="relative w-[3ch] shrink-0 text-right text-muted-foreground">{i + 1}</span>
              <span className="relative min-w-0 flex-1 truncate font-sans" title={label(r)}>
                {topIds.has(r.id) && <span className="mr-1 text-[#c27a2c]">★</span>}
                {label(r)}
              </span>
              {extra?.(r)}
              <span className="relative shrink-0 tabular-nums text-muted-foreground">{r.score.toFixed(3)}</span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}

/**
 * The visitor types a question and watches the real retrieval pipeline run on it: query terms, the
 * query embedding, BM25 and dense top 20, reciprocal-rank fusion, and the cross-encoder's top 5.
 * Everything comes from POST /api/rag/explain — the same search the chat agent's tool runs.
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
  const [hover, setHover] = useState<string | null>(null)
  const reduced = useReducedMotion()
  const box = useRef<HTMLElement>(null)
  const inView = useInView(box, { once: true, amount: 0.2 })
  const started = useRef(false)

  const run = useCallback(
    async (q: string) => {
      const text = q.trim()
      if (!text) return setError('Type a question first.')
      if (text.length > MAX_QUERY) return setError(`Keep it under ${MAX_QUERY} characters.`)
      setQuery(text)
      setError(null)
      setLoading(true)
      setRevealed(0)
      try {
        setResult(await explainRag(text))
      } catch (e) {
        setResult(null)
        setError(e instanceof Error ? e.message : 'Search failed — please try again.')
      } finally {
        setLoading(false)
      }
    },
    []
  )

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
    const timers = STAGES.map((_, i) => setTimeout(() => setRevealed(i + 1), i * REVEAL_MS))
    return () => timers.forEach(clearTimeout)
  }, [result, reduced])

  const onSubmit = (e: FormEvent) => {
    e.preventDefault()
    void run(query)
  }

  const topIds = new Set(result?.top.map((t) => t.id) ?? [])
  const stageState = (i: number): 'idle' | 'active' | 'done' =>
    loading ? (i === 0 ? 'active' : 'idle') : !result ? 'idle' : i < revealed - 1 ? 'done' : i === revealed - 1 ? 'active' : 'idle'
  const ms = (keys: Array<keyof RagExplain['timings_ms']>) =>
    keys.length && result ? keys.reduce((sum, k) => sum + (result.timings_ms[k] ?? 0), 0) : null

  return (
    <section ref={box} className="w-full bg-background px-4 py-16 sm:py-20 md:py-24">
      <div className="mx-auto flex max-w-5xl flex-col gap-6 sm:gap-8">
        <SectionHeading eyebrow="Under the hood" title="Watch my RAG search">
          Type any question. It runs the same search my chat agent uses on my notes, and shows every step: keyword
          and meaning search, the fusion, and the reranker that picks the final five.
        </SectionHeading>

        {/* the query box */}
        <form onSubmit={onSubmit} noValidate className="flex flex-col gap-2.5">
          <div className="flex flex-col gap-2.5 sm:flex-row">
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
              className="vx-sm h-12 min-w-0 flex-1 bg-card px-4 font-mono text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring aria-invalid:ring-2 aria-invalid:ring-destructive sm:text-[15px]"
            />
            <button
              type="submit"
              disabled={loading}
              className="vx-sm vx-press inline-flex h-12 items-center justify-center gap-2 bg-teal-dark px-5 font-pixel text-sm text-white disabled:opacity-60 sm:text-[15px]"
            >
              <Search className={cn('size-4', loading && 'animate-pulse')} /> {loading ? 'Searching…' : 'Run search'}
            </button>
          </div>
          {error && (
            <p role="alert" className="text-xs text-destructive sm:text-sm">
              {error}
            </p>
          )}
          {examples.length > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[11px] text-muted-foreground sm:text-xs">Try:</span>
              {examples.map((q) => (
                <button
                  key={q}
                  type="button"
                  disabled={loading}
                  onClick={() => void run(q)}
                  className="rounded-full border border-border bg-secondary px-3 py-1 text-[11px] hover:border-primary hover:text-primary disabled:opacity-60 sm:text-xs md:text-sm"
                >
                  {q}
                </button>
              ))}
            </div>
          )}
        </form>

        {/* the pipeline diagram */}
        <ol className="grid grid-cols-5 gap-1.5 sm:flex sm:items-stretch sm:gap-2" aria-label="Retrieval pipeline">
          {STAGES.map((s, i) => {
            const st = stageState(i)
            const Icon = s.icon
            const t = st !== 'idle' ? ms(s.ms) : null
            return (
              <li key={s.id} className="flex min-w-0 items-center gap-2 sm:flex-1">
                <div
                  className={cn(
                    'flex min-w-0 flex-1 flex-col items-center gap-1 rounded-md border-2 border-vx-edge px-1 py-2 text-center transition-colors duration-500 sm:py-2.5',
                    st === 'idle' && 'bg-secondary text-muted-foreground',
                    st === 'active' && 'bg-primary text-primary-foreground shadow-[0_0_0_4px_color-mix(in_oklab,var(--primary)_30%,transparent)]',
                    st === 'done' && 'bg-teal-dark text-white'
                  )}
                >
                  <Icon className={cn('size-4 sm:size-5', st === 'active' && 'animate-pulse')} />
                  <span className="font-pixel text-[10px] leading-tight sm:text-xs md:text-sm">{s.title}</span>
                  <span className="font-mono text-[10px] opacity-80 sm:text-[11px]">{t !== null ? `${Math.round(t)} ms` : ' '}</span>
                </div>
                {i < STAGES.length - 1 && (
                  <span
                    aria-hidden="true"
                    className={cn('hidden font-mono text-sm transition-colors duration-500 sm:inline', st === 'done' ? 'text-teal-dark' : 'text-border')}
                  >
                    →
                  </span>
                )}
              </li>
            )
          })}
        </ol>

        {result && (
          <div className="flex flex-col gap-4 sm:gap-5">
            {/* 1 · query terms */}
            {revealed >= 1 && (
              <Panel n={1} title="Your question, as search terms" note="Stopwords dropped, words stemmed — what BM25 matches on">
                <div className="flex flex-wrap gap-1.5">
                  {result.terms.length ? (
                    result.terms.map((t, i) => (
                      <span key={`${t}-${i}`} className="rounded-sm bg-[#120d0a] px-2 py-0.5 font-mono text-xs text-[#7fe3ea] sm:text-[13px]">
                        {t}
                      </span>
                    ))
                  ) : (
                    <span className="text-xs text-muted-foreground italic sm:text-sm">No keywords left — only meaning search can help here.</span>
                  )}
                </div>
              </Panel>
            )}

            {/* 2 · embedding */}
            {revealed >= 2 && (
              <Panel
                n={2}
                title="Your question, as meaning"
                note={result.embedding ? `${result.embedding.model} · ${result.embedding.dims} numbers` : 'Dense search is warming up'}
              >
                {result.embedding ? (
                  <>
                    <VectorGrid vector={result.embedding.vector} />
                    <p className="text-[11px] text-muted-foreground sm:text-xs">
                      Each square is one number of the embedding (orange positive, teal negative). Passages whose vectors
                      point the same way mean the same thing, even with different words.
                    </p>
                  </>
                ) : (
                  <p className="text-xs text-muted-foreground italic sm:text-sm">
                    The embedding model is still loading, so this search used keywords only.
                  </p>
                )}
              </Panel>
            )}

            {/* 3 · the two searches */}
            {revealed >= 3 && (
              <Panel
                n={3}
                title={`Two searches over ${result.corpus_chunks} passages`}
                note="Hover a row to find it in every list · ★ made the final five"
              >
                <div className="grid gap-5 md:grid-cols-2 md:gap-6">
                  <RankList title="BM25" note="exact words" rows={result.bm25} hover={hover} onHover={setHover} topIds={topIds} />
                  <RankList title="Dense" note="cosine similarity" rows={result.dense} hover={hover} onHover={setHover} topIds={topIds} />
                </div>
              </Panel>
            )}

            {/* 4 · fusion */}
            {revealed >= 4 && (
              <Panel n={4} title="Reciprocal-rank fusion" note="score = Σ 1 / (60 + rank) over both lists">
                <RankList
                  title="Fused top 20"
                  note="agreement wins"
                  rows={result.fused}
                  hover={hover}
                  onHover={setHover}
                  topIds={topIds}
                  extra={(r) => {
                    const f = result.fused.find((x) => x.id === r.id)
                    return (
                      <span className="relative hidden shrink-0 gap-1 sm:flex">
                        <RankBadge name="B" rank={f?.bm25_rank ?? null} />
                        <RankBadge name="D" rank={f?.dense_rank ?? null} />
                      </span>
                    )
                  }}
                />
              </Panel>
            )}

            {/* 5 · rerank */}
            {revealed >= 5 && (
              <Panel
                n={5}
                title="Reranked: the five passages the answer is built from"
                note={result.reranker ? `cross-encoder ${result.reranker} reads question + passage together` : 'Reranker unavailable — fused order kept'}
              >
                <ol className="flex flex-col gap-2.5">
                  {result.top.map((t, i) => {
                    const moved = t.fused_rank - (i + 1)
                    return (
                      <li
                        key={t.id}
                        onMouseEnter={() => setHover(t.id)}
                        onMouseLeave={() => setHover(null)}
                        className={cn(
                          'flex animate-in gap-3 rounded-md border-2 border-vx-edge bg-background p-3 fade-in slide-in-from-bottom-2 sm:p-4',
                          hover === t.id && 'ring-2 ring-primary'
                        )}
                        style={{ animationDelay: `${i * 90}ms`, animationFillMode: 'both' }}
                      >
                        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-teal-dark font-pixel text-sm text-white sm:size-10 sm:text-base">
                          {i + 1}
                        </span>
                        <div className="flex min-w-0 flex-1 flex-col gap-1">
                          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                            <p className="min-w-0 font-pixel text-sm font-bold sm:text-base">{label(t)}</p>
                            <Movement moved={moved} from={t.fused_rank} />
                            {t.rerank_score !== null && (
                              <span className="font-mono text-[11px] text-muted-foreground sm:text-xs">score {t.rerank_score.toFixed(2)}</span>
                            )}
                          </div>
                          <p className="line-clamp-3 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                            <Highlight text={plain(t.snippet)} terms={result.terms} />
                          </p>
                        </div>
                      </li>
                    )
                  })}
                </ol>
                <div className="mt-1 flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => ask(result.query)}
                    className="vx-sm vx-press inline-flex h-11 items-center gap-2 bg-teal-dark px-4 font-pixel text-sm text-white disabled:opacity-50 sm:text-[15px]"
                  >
                    <MessageCircle className="size-4" /> Ask the agent this
                  </button>
                  <p className="flex items-center gap-1.5 text-[11px] text-muted-foreground sm:text-xs">
                    <Sparkles className="size-3.5" /> The chat gets these five passages and answers with them as sources.
                  </p>
                </div>
              </Panel>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

function Panel({ n, title, note, children }: { n: number; title: string; note: string; children: ReactNode }) {
  return (
    <div className="vx-sm flex animate-in flex-col gap-3 bg-card px-4 py-3.5 duration-500 fade-in slide-in-from-bottom-2 sm:px-5 sm:py-4">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
        <h3 className="font-pixel text-sm font-bold sm:text-base md:text-lg">
          <span className="text-muted-foreground">{String(n).padStart(2, '0')} </span>
          {title}
        </h3>
        <p className="text-[11px] text-muted-foreground sm:text-xs md:text-sm">{note}</p>
      </div>
      {children}
    </div>
  )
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
  if (moved === 0) return <span className="font-mono text-[11px] text-muted-foreground sm:text-xs">= #{from}</span>
  const up = moved > 0
  const Icon = up ? ArrowUp : ArrowDown
  return (
    <span
      className={cn(
        'inline-flex items-center gap-0.5 rounded-sm px-1.5 font-mono text-[11px] sm:text-xs',
        up ? 'bg-[#7cc35c]/20 text-[#3f7d2c] dark:text-[#9be07d]' : 'bg-destructive/10 text-destructive'
      )}
      title={`was #${from} after fusion`}
    >
      <Icon className="size-3" /> from #{from}
    </span>
  )
}
