import React from 'react';
import { PlannerClient } from './src/api/plannerClient';
import { PlanJourneyScreen } from './src/screens/PlanJourneyScreen';

const plannerClient = new PlannerClient();

export default function App() {
  return <PlanJourneyScreen client={plannerClient} />;
}
