import { FileText, Mail } from 'lucide-react'
import { motion } from 'motion/react'
import { socialLinks } from '@/components/BrandIcons'
import { useChatActions } from '@/components/chat/ChatActions'
import { ExternalLink } from '@/components/ExternalLink'

const YEAR = new Date().getFullYear()

/** The closing call to action and the page footer, in dark wood (both themes). */
export function LetsBuild() {
  const { profile, openContact } = useChatActions()
  if (!profile) return null
  const links = socialLinks(profile.socials)
  const place = profile.location?.split(',').slice(0, 2).join(',')

  return (
    <footer className="w-full bg-[#2b1d15] px-4 pt-16 pb-8 text-[#f4e8d6] sm:pt-20 md:pt-24">
      <div className="mx-auto flex max-w-5xl flex-col gap-14 sm:gap-16">
        <motion.div
          initial={{ opacity: 0, y: 24 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.4 }}
          transition={{ duration: 0.6 }}
          className="flex flex-col items-center gap-5 text-center"
        >
          {profile.availability && (
            <p className="inline-flex items-center gap-2 rounded-md border-2 border-[#0a0705] bg-[#221a15] px-3 py-1.5 text-xs sm:text-sm">
              <span className="relative flex size-2">
                <span className="absolute inset-0 animate-ping rounded-full bg-[#7cc35c] opacity-60 motion-reduce:animate-none" />
                <span className="relative size-2 rounded-full bg-[#7cc35c]" />
              </span>
              {profile.availability}
            </p>
          )}
          <h2 className="font-pixel text-[2.4rem] leading-[1.05] font-bold text-balance [text-shadow:1px_1px_0_#e39a62,2px_2px_0_#e39a62,3px_3px_0_#a8602e,4px_4px_0_#a8602e,5px_5px_0_#0a0705] sm:text-5xl md:text-6xl lg:text-[4rem]">
            Let&apos;s build something
          </h2>
          <p className="max-w-xl text-sm leading-relaxed text-[#b3a08c] sm:text-base md:text-[17px]">{profile.tagline}</p>
          <div className="mt-1 flex flex-wrap justify-center gap-3">
            <button
              type="button"
              onClick={openContact}
              className="inline-flex h-12 items-center gap-2 rounded-md border-2 border-[#0a0705] bg-[#e39a62] px-5 font-pixel text-base font-semibold text-[#2b1d15] shadow-[0_4px_0_#0a0705] transition-transform hover:-translate-y-0.5 active:translate-y-1 sm:text-[17px]"
            >
              <Mail className="size-4" /> Say hello
            </button>
            {profile.resumeUrl && (
              <a
                href={profile.resumeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex h-12 items-center gap-2 rounded-md border-2 border-[#0a0705] bg-[#221a15] px-5 font-pixel text-base shadow-[0_4px_0_#0a0705] transition-transform hover:-translate-y-0.5 active:translate-y-1 sm:text-[17px]"
              >
                <FileText className="size-4" /> Resume
              </a>
            )}
          </div>
        </motion.div>

        <div className="flex flex-col items-center justify-between gap-4 border-t-2 border-dashed border-[#3e3026] pt-6 sm:flex-row">
          <p className="text-xs text-[#b3a08c] sm:text-sm">
            © {YEAR} {profile.name}
            {place && ` · ${place}`}
          </p>
          {links.length > 0 && (
            <nav aria-label="Elsewhere" className="flex gap-2.5">
              {links.map(({ key, label, href, Icon }) => (
                <ExternalLink
                  key={key}
                  href={href}
                  aria-label={label}
                  className="grid size-11 place-items-center rounded-md border-2 border-[#0a0705] bg-[#221a15] transition-colors hover:text-[#e39a62]"
                >
                  <Icon className="size-[18px]" />
                </ExternalLink>
              ))}
            </nav>
          )}
          <p className="text-xs text-[#b3a08c] sm:text-sm">Ask the agent above anything I haven&apos;t covered.</p>
        </div>
      </div>
    </footer>
  )
}
