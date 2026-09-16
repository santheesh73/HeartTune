import { useInView } from 'react-intersection-observer'
import type { HomeFeedConfig } from '../services/recommendationService'
import SectionSlider from './SectionSlider'
import { useHomeSection } from '../hooks/useHomeSection'
import { useDeduplicatedSection } from '../context/HomeDeduplicationContext'

interface LazySectionProps {
  config: HomeFeedConfig
  index?: number
  eager?: boolean
}

export default function LazySection({ config, index = 0, eager = false }: LazySectionProps) {
  const { ref, inView } = useInView({
    triggerOnce: true,
    rootMargin: '200px 0px', // Load before it comes into view
  })

  // We only enable the background query if the section is eager OR has come into view.
  // Note: if there is offline cache, initialData will synchronously populate `data`, 
  // ensuring the section renders instantly without a skeleton, while the network request
  // waits until `enabled` is true to revalidate.
  const { data: rawSection, isLoading } = useHomeSection(config, eager || inView)
  const section = useDeduplicatedSection(index, rawSection ?? null)

  // Only show skeleton if we have NO data AND it's still loading the initial fetch.
  // Avoid showing intrusive collapsing skeletons for optional contextual sections (like continue_listening or search_based)
  // that do not have initial/cached data for new users.
  const isContextualSection = config.id === 'continue_listening' || config.id === 'search_based'
  if (isLoading && !section && !isContextualSection) {
    return (
      <div ref={ref} className="space-y-4 px-4 sm:px-6 mt-8 mb-4">
        <div className="h-8 w-48 bg-white/10 rounded animate-pulse mb-2"></div>
        <div className="flex gap-5 sm:gap-6 overflow-hidden">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-48 w-[110px] sm:w-[140px] md:w-[160px] shrink-0 bg-white/5 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    )
  }

  if (!section || section.items.length === 0) return <div ref={ref} /> // Empty div so intersection observer still has a target if data is null or empty

  return (
    <div ref={ref}>
      <SectionSlider section={section} eager={eager} />
    </div>
  )
}

