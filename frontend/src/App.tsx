import { useState } from 'react'

import './App.css'
import { POSITIONS_WS_URL } from './config'
import { I18nProvider } from './i18n'
import { PlannerClient } from './planner/plannerClient'
import { PlanView } from './planner/PlanView'
import { useStations } from './planner/useStations'
import { useEstimatedVehiclePositions } from './realtime/useEstimatedVehiclePositions'
import { OrbitalRadar } from './ui/OrbitalRadar'
import { SiteHeader, type SiteArea } from './ui/SiteHeader'

// One client for the whole page: useStations reloads the list for a new one.
const plannerClient = new PlannerClient()

function RealtimeRadarView({ active }: { active: boolean }) {
  const state = useEstimatedVehiclePositions(POSITIONS_WS_URL)
  return <OrbitalRadar {...state} active={active} />
}

function Site() {
  const [area, setArea] = useState<SiteArea>('plan')
  // The live connection starts with the first visit to the radar and is then kept.
  const [radarOpened, setRadarOpened] = useState(false)
  const stations = useStations(plannerClient)

  // Both areas change in one commit, where React removes the old map before it creates the new one.
  const openArea = (next: SiteArea) => {
    setArea(next)
    if (next === 'radar') setRadarOpened(true)
  }

  return (
    <div className="site" data-area={area}>
      <SiteHeader area={area} onAreaChange={openArea} />
      <main className="site-main">
        <PlanView client={plannerClient} stations={stations} active={area === 'plan'} />
        {radarOpened && <RealtimeRadarView active={area === 'radar'} />}
      </main>
    </div>
  )
}

export default function App() {
  return (
    <I18nProvider>
      <Site />
    </I18nProvider>
  )
}
