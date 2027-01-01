import { useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'

import './App.css'
import { POSITIONS_WS_URL } from './config'
import { I18nProvider } from './i18n'
import { PlannerClient } from './planner/plannerClient'
import { PlanView } from './planner/PlanView'
import { useStations } from './planner/useStations'
import { useEstimatedVehiclePositions } from './realtime/useEstimatedVehiclePositions'
import { OrbitalRadar } from './ui/OrbitalRadar'
import { SiteHeader, type SiteArea } from './ui/SiteHeader'
import { createStopNames } from './ui/vehicleText'

// One client for the whole page: useStations reloads the list for a new one.
const plannerClient = new PlannerClient()

function RealtimeRadarView(props: {
  active: boolean
  stopName: (stopId: string) => string | null
  onPlan: () => void
}) {
  const state = useEstimatedVehiclePositions(POSITIONS_WS_URL)
  return <OrbitalRadar {...state} {...props} />
}

function Site() {
  const [area, setArea] = useState<SiteArea>('plan')
  // The live connection starts with the first visit to the radar and is then kept.
  const [radarOpened, setRadarOpened] = useState(false)
  /** A trip takes the whole screen while the planner is shown. */
  const [tripRunning, setTripRunning] = useState(false)
  const planner = useRef<HTMLElement>(null)
  const stations = useStations(plannerClient)
  // The radar names stops from the planner's list; without it the radar still works.
  const stopName = useMemo(() => createStopNames(stations.list?.stations ?? []), [stations.list])

  // Both areas change in one commit, where React removes the old map before it creates the new one.
  const openArea = (next: SiteArea) => {
    setArea(next)
    if (next === 'radar') setRadarOpened(true)
  }

  // The button that asks for this disappears with the radar, so the focus moves to the planner.
  const planInstead = () => {
    flushSync(() => openArea('plan'))
    planner.current?.focus()
  }

  return (
    <div className="site" data-area={area}>
      {tripRunning && area === 'plan'
        ? <h1 className="planner-sr-only">Berlin Pulse</h1>
        : <SiteHeader area={area} onAreaChange={openArea} />}
      <main className="site-main">
        <PlanView
          ref={planner}
          client={plannerClient}
          stations={stations}
          active={area === 'plan'}
          onTripChange={setTripRunning}
        />
        {radarOpened && <RealtimeRadarView active={area === 'radar'} stopName={stopName} onPlan={planInstead} />}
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
