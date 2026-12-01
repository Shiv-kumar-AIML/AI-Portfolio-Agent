import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Eyebrow + extruded pixel title + optional lead, shared by every section below the fold. */
export function SectionHeading({
  eyebrow,
  title,
  children,
  align = 'left',
  tone = 'page',
  className,
}: {
  eyebrow: string
  title: string
  children?: ReactNode
  align?: 'left' | 'center'
  /** 'night' for the always-dark sections (arcade, scoreboard) */
  tone?: 'page' | 'night'
  className?: string
}) {
  return (
    <div className={cn('flex flex-col gap-2.5', align === 'center' && 'items-center text-center', className)}>
      <p
        className={cn(
          'font-pixel text-xs tracking-[0.14em] uppercase sm:text-sm md:text-[15px]',
          // wood-dark itself is too faint for small text on the cream page (and on dark wood)
          tone === 'night' ? 'text-[#4fb3bb]' : 'text-[#94501f] dark:text-wood'
        )}
      >
        {eyebrow}
      </p>
      <h2
        className={cn(
          'vx-title text-[2rem] leading-[1.05] font-bold text-balance sm:text-4xl md:text-5xl lg:text-[3.25rem]',
          tone === 'night' && 'text-[#f4e8d6]'
        )}
      >
        {title}
      </h2>
      {children && (
        <div
          className={cn(
            'max-w-2xl text-sm leading-relaxed sm:text-base md:text-[17px]',
            tone === 'night' ? 'text-[#b3a08c]' : 'text-muted-foreground'
          )}
        >
          {children}
        </div>
      )}
    </div>
  )
}
