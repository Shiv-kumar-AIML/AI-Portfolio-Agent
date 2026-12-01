import { describe, expect, it } from 'vitest'
import type { Job, Project } from '@/types'
import { highScores, shortTitle } from './data'

const project = (over: Partial<Project>): Project => ({ slug: 'p', title: 'P', tagline: '', tags: [], stack: [], ...over })

describe('highScores', () => {
  it('lists job results first, then featured projects, keeping only measured values', () => {
    const jobs: Job[] = [{ company: 'Acme', role: 'Dev', start: '2025-01', end: null, metrics: [{ label: 'faster', value: '83%' }] }]
    const projects = [
      project({ title: 'Dexter — Agent', featured: true, metrics: [{ label: 'tools', value: '63' }, { label: 'retrieval', value: 'BM25 + RRF' }] }),
      project({ title: 'Side', featured: false, metrics: [{ label: 'stars', value: '5' }] }),
    ]
    expect(highScores(projects, jobs)).toEqual([
      { label: 'faster', value: '83%', where: 'Acme' },
      { label: 'tools', value: '63', where: 'Dexter' },
    ])
  })

  it('drops duplicates and respects the limit', () => {
    const m = { label: 'tools', value: '63' }
    const projects = [project({ featured: true, metrics: [m, m, { label: 'a', value: '1' }, { label: 'b', value: '2' }] })]
    expect(highScores(projects, [], 2)).toHaveLength(2)
    expect(highScores(projects, []).filter((s) => s.label === 'tools')).toHaveLength(1)
  })
})

it('shortTitle keeps the part before the dash', () => {
  expect(shortTitle('AI Tradesman — Dexter AI Agent')).toBe('AI Tradesman')
  expect(shortTitle('DAST-Agent')).toBe('DAST-Agent')
})
