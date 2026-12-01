import { useEffect, useState } from 'react'
import { fetchAbout, fetchProjects } from '@/lib/api'
import type { About, Job, Metric, Project } from '@/types'

// Each section below the fold needs projects or the career data; fetch each once per page load.
let projectsRequest: Promise<Project[]> | null = null
let aboutRequest: Promise<About> | null = null

function useOnce<T>(load: () => Promise<T>): T | null {
  const [data, setData] = useState<T | null>(null)
  useEffect(() => {
    let live = true
    load()
      .then((d) => live && setData(d))
      .catch(() => {
        // A section without its data simply doesn't render; the chat still answers everything.
      })
    return () => {
      live = false
    }
  }, [load])
  return data
}

const loadProjects = () => (projectsRequest ??= fetchProjects().catch((e) => ((projectsRequest = null), Promise.reject(e))))
const loadAbout = () => (aboutRequest ??= fetchAbout().catch((e) => ((aboutRequest = null), Promise.reject(e))))

export const useProjects = () => useOnce(loadProjects)
export const useAbout = () => useOnce(loadAbout)

/** "AI Tradesman — Dexter AI Agent" → "AI Tradesman" */
export const shortTitle = (title: string) => title.split(' — ')[0]

export interface Score extends Metric {
  /** the project or company the number comes from */
  where: string
}

/** Measured numbers for the high-score board: the jobs' first, then featured projects'. Only
 *  values that start with a number count ("BM25 + dense + RRF" is a description, not a score). */
export function highScores(projects: Project[], experience: Job[], limit = 8): Score[] {
  const scores: Score[] = []
  for (const job of experience) {
    for (const m of job.metrics ?? []) scores.push({ ...m, where: job.company })
  }
  for (const p of projects) {
    if (!p.featured) continue
    for (const m of p.metrics ?? []) scores.push({ ...m, where: shortTitle(p.title) })
  }
  const seen = new Set<string>()
  return scores
    .filter((s) => /^[−+-]?\d/.test(s.value.trim()) && !seen.has(`${s.value}|${s.label}`) && seen.add(`${s.value}|${s.label}`))
    .slice(0, limit)
}
