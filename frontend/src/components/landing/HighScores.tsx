import { motion } from 'motion/react'
import { cn } from '@/lib/utils'
import { highScores, useAbout, useProjects } from './data'

const RANKS = ['1ST', '2ND', '3RD', '4TH', '5TH', '6TH', '7TH', '8TH', '9TH', '10TH']
const RANK_COLORS = ['text-[#ffd27a]', 'text-[#e8e1d6]', 'text-[#e39a62]']

/** An arcade high-score table of measured results (jobs' and featured projects' metrics). */
export function HighScores() {
  const projects = useProjects()
  const about = useAbout()
  if (!projects || !about) return null
  const scores = highScores(projects, about.experience)
  if (!scores.length) return null
  const ticker = scores.map((s) => `${s.value} ${s.label}`.toUpperCase())

  return (
    <section className="w-full overflow-hidden bg-[#0b0807] pb-16 text-[#f4e8d6] sm:pb-20 md:pb-24">
      <div className="overflow-hidden border-y-[3px] border-[#0a0705] bg-[#1a0f08] py-3 sm:py-3.5" aria-hidden="true">
        <div className="lp-ticker flex w-max">
          {[...ticker, ...ticker].map((t, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-4 pr-4 font-pixel text-base tracking-wide whitespace-nowrap text-[#ffb347] [text-shadow:0_0_6px_rgb(255_179_71/0.9),0_0_18px_rgb(255_120_40/0.5)] sm:text-lg md:text-[22px]"
            >
              <span className="text-[#4fb3bb] [text-shadow:0_0_8px_rgb(79_179_187/0.9)]">★</span>
              {t}
            </span>
          ))}
        </div>
      </div>

      <div className="mx-auto flex max-w-3xl flex-col items-center gap-7 px-4 pt-14 sm:gap-8 sm:pt-16">
        <div className="flex flex-col items-center gap-3 text-center">
          <div aria-hidden="true" className="flex gap-2.5">
            {Array.from({ length: 9 }, (_, i) => (
              <span key={i} className="lp-chase size-2.5 rounded-full bg-[#ffd27a] shadow-[0_0_10px_#ffb347]" style={{ animationDelay: `${i * 0.13}s` }} />
            ))}
          </div>
          <h2 className="font-pixel text-[2.6rem] leading-none font-bold text-[#ffd27a] [text-shadow:3px_3px_0_#a8602e,6px_6px_0_#0a0705,0_0_30px_rgb(255_179_71/0.45)] sm:text-5xl md:text-6xl lg:text-[4rem]">
            HIGH SCORES
          </h2>
          <p className="text-sm text-[#b3a08c] sm:text-base">Every number here was measured, at work and in my projects.</p>
        </div>

        <div className="w-full overflow-x-auto rounded-lg border-[3px] border-[#3e3026] bg-[#120d0a] shadow-[0_0_0_3px_#0a0705,0_10px_0_#0a0705]">
          <table className="w-full min-w-[520px] border-collapse font-pixel">
            <thead>
              <tr className="text-left text-xs tracking-[0.12em] text-[#4fb3bb] sm:text-sm">
                <th scope="col" className="px-4 py-3.5 font-medium sm:px-5">RANK</th>
                <th scope="col" className="px-2 py-3.5 font-medium">SCORE</th>
                <th scope="col" className="px-2 py-3.5 font-medium">ACHIEVEMENT</th>
                <th scope="col" className="px-4 py-3.5 text-right font-medium sm:px-5">LEVEL</th>
              </tr>
            </thead>
            <tbody>
              {scores.map((s, i) => (
                <motion.tr
                  key={`${s.value}-${s.label}`}
                  initial={{ opacity: 0, x: -24 }}
                  whileInView={{ opacity: 1, x: 0 }}
                  viewport={{ once: true, amount: 0.6 }}
                  transition={{ delay: 0.1 + i * 0.12, duration: 0.4 }}
                  className="border-t-2 border-dashed border-[#2c221b]"
                >
                  <td className={cn('px-4 py-3 text-base sm:px-5 sm:text-lg md:text-xl', RANK_COLORS[i] ?? 'text-[#b3a08c]')}>{RANKS[i]}</td>
                  <td className="px-2 py-3 text-xl font-bold whitespace-nowrap text-[#ffd27a] [text-shadow:0_0_10px_rgb(255_210_122/0.6)] sm:text-2xl md:text-[28px]">
                    {s.value}
                  </td>
                  <td className="px-2 py-3 font-sans text-[13px] text-[#f4e8d6] sm:text-sm md:text-[15px]">
                    {s.label}
                    {i === 0 && (
                      <span className="lp-blink mt-1 block w-fit rounded-sm border border-[#e39a62] px-1.5 py-0.5 font-pixel text-[10px] whitespace-nowrap text-[#e39a62] sm:text-[11px]">
                        NEW RECORD
                      </span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right text-[13px] whitespace-nowrap text-[#b3a08c] sm:px-5 sm:text-sm md:text-[15px]">{s.where}</td>
                </motion.tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  )
}
