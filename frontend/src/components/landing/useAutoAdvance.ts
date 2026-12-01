import { useReducedMotion } from 'motion/react'
import { useEffect, useState } from 'react'

/**
 * An index that moves to the next of `count` items every `ms` while `active` (on screen).
 * Choosing an item by hand restarts the wait, and reduced motion never advances on its own.
 */
export function useAutoAdvance(count: number, active: boolean, ms = 4000) {
  const [index, setIndex] = useState(0)
  const [picks, setPicks] = useState(0)
  const reduced = useReducedMotion()

  useEffect(() => {
    if (!active || reduced || count < 2) return
    const t = setInterval(() => setIndex((i) => (i + 1) % count), ms)
    return () => clearInterval(t)
  }, [active, reduced, count, ms, picks])

  const choose = (i: number) => {
    setIndex(i)
    setPicks((p) => p + 1)
  }
  return [count ? index % count : 0, choose] as const
}
