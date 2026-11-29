import './App.css'

import { POSITIONS_WS_URL } from './config'
import { useEstimatedVehiclePositions } from './realtime/useEstimatedVehiclePositions'
import { OrbitalRadar } from './ui/OrbitalRadar'

function RealtimeRadarView() {
  const state = useEstimatedVehiclePositions(POSITIONS_WS_URL)
  return <OrbitalRadar {...state} />
}

export default function App() {
  return <RealtimeRadarView />
}
