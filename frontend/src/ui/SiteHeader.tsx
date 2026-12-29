import { useI18n, type MessageKey } from '../i18n'
import { LanguageSelector } from './LanguageSelector'

export type SiteArea = 'plan' | 'radar'

const AREAS: { area: SiteArea; label: MessageKey }[] = [
  { area: 'plan', label: 'navPlan' },
  { area: 'radar', label: 'navRadar' },
]

export function SiteHeader({ area: current, onAreaChange }: {
  area: SiteArea
  onAreaChange: (area: SiteArea) => void
}) {
  const { t } = useI18n()

  return (
    <header className="site-header">
      <div className="site-brand">
        <span className="brand-emblem" aria-hidden="true">B/P</span>
        <h1>BERLIN <span>/</span> PULSE</h1>
      </div>
      <nav className="site-nav" aria-label={t('siteAreas')}>
        {AREAS.map(({ area, label }) => (
          <button
            key={area}
            type="button"
            aria-current={area === current ? 'page' : undefined}
            onClick={() => onAreaChange(area)}
          >
            {t(label)}
          </button>
        ))}
      </nav>
      <LanguageSelector />
    </header>
  )
}
