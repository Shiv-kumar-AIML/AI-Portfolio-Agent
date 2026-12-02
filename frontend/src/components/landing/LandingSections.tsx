import { CaseStudies } from './CaseStudies'
import { HighScores } from './HighScores'
import { LetsBuild } from './LetsBuild'
import { PlayerCard } from './PlayerCard'
import { ProjectArcade } from './ProjectArcade'
import { RagExplorer } from './RagExplorer'

/**
 * Everything below the quick questions, in scroll order. Each section reads the owner's data from
 * the api (profile.json) and renders nothing when its data is missing. Loaded as its own chunk.
 */
export default function LandingSections() {
  return (
    <div className="flex w-full flex-col">
      <RagExplorer />
      <CaseStudies />
      <ProjectArcade />
      <HighScores />
      <PlayerCard />
      <LetsBuild />
    </div>
  )
}
