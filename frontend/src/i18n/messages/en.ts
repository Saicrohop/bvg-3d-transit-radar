// English is the source of MessageKey: de.ts and pt.ts must define the same keys.
export const en = {
  // Schedule notice and data range
  scheduleNotice: 'A departure is scheduled, but we cannot confirm the service is running.',
  snapshotLine: 'Schedule from {date}',
  outOfCoverage: 'The schedule available runs until {date}. It needs an update before you can search this date.',
  nowOutOfCoverage: 'The current time is outside the available schedule, which runs until {date}.',
  scheduleUnavailable: 'No schedule is available. It needs an update before you can search.',

  // Search form
  from: 'From',
  to: 'To',
  swap: 'Swap origin and destination',
  now: 'Now',
  otherTime: 'Other time',
  today: 'Today',
  tomorrow: 'Tomorrow',
  day: 'Day',
  hour: 'Hour',
  minute: 'Minute',
  findJourneys: 'Find journeys',
  sameStation: 'Choose two different stations.',

  // Station picker
  searchStation: 'Search for a station',
  loadingStations: 'Loading stations…',
  noStationMatch: 'No station matches your search.',
  stationsUnavailable: 'The station list is not available right now.',

  // Search progress and errors
  searching: 'Searching…',
  slowSearch: 'Still searching. Remote stops can take more than a minute.',
  cancel: 'Cancel',
  retry: 'Try again',
  plannerUnavailable:
    'The journey planner is not running. Start it on this computer; it takes about a minute to get ready.',
  searchFailed: 'The planner could not answer this search. Try again.',
  unsupportedService: 'This service has no fixed timetable and cannot be planned here.',

  // Journey list
  scheduledTimes: 'Scheduled times',
  inMinutes: 'in {minutes} min',
  departingNow: 'now',
  departed: 'departed (scheduled)',
  departsInA11y: 'departs in {minutes} minutes, scheduled time',
  directJourneys: 'Direct journeys',
  transferSuggestion: 'One suggestion with a transfer, not a complete list',
  noDirectButTransfer: 'No direct journey. One suggestion with a transfer:',
  noJourneys:
    'No direct journey after {time}, and no transfer suggestion arriving within 4 hours. This does not mean there is no route or that a service is cancelled.',

  // Journey detail
  chooseJourney: 'Choose a journey to see its stops and map.',
  platform: 'Platform {platform}',
  platformStop: 'Platform {platform}',
  pathwayWalk: 'walk about {minutes} min (timetable data)',
  transferAt: 'Transfer at {station}',
  scheduledGap: 'scheduled gap {minutes} min',
  durationMinutes: '{minutes} min',

  // Transport modes
  mode_u_bahn: 'U-Bahn',
  mode_s_bahn: 'S-Bahn',
  mode_tram: 'Tram',
  mode_bus: 'Bus',
  mode_regional: 'Regional train',
  mode_ferry: 'Ferry',
  mode_other: 'Other',

  // Journey map
  journeyDetailRegion: 'Journey details',
  journeyMapLabel: 'Map of the journey',
  showMap: 'Show map',
  hideMap: 'Hide map',
  mapFailed: 'The map could not be loaded. The stops are still listed.',
  mapAttribution: '© OpenStreetMap contributors © CARTO',

  // Site navigation
  siteAreas: 'Site areas',
  navPlan: 'Plan a journey',
  navRadar: 'Live radar',
  language: 'Language',

  // Live radar: vehicle search
  vehicleSearch: 'Search line, destination or trip',
  vehicleSearchExample: 'e.g. S41, 100 or Pankow',
  vehicleSearchHint: 'An exact line or trip number comes first. Without one, you see lines that start with your text or destinations that contain it. Select a direction, then search again to combine lines.',
  noVehicleMatch: 'No trip matches the search and filters.',

  // Live radar: trip inspector
  tripPanel: 'Trip details',
  inspectorEmptyTitle: 'Explore the network.',
  inspectorEmptyPrompt: 'Select a line or a vehicle on the map.',
  inspectorEmptyNote: 'Positions are estimates, not GPS.',
  estimatedPosition: 'Estimated position',
  estimateExplanation: 'Calculated from trip updates, not GPS.',
  destination: 'Destination',
  destinationUnavailable: 'Destination not available',
  estimatedSpeed: 'Estimated speed',
  delay: 'Delay',
  noLiveDelay: 'no live delay data',
  onTime: 'on time',
  minutesLate: 'about {minutes} min late',
  minutesEarly: 'about {minutes} min early',
  previousStop: 'Previous stop',
  nextStop: 'Next stop',
  stopNameUnavailable: 'Stop name unavailable',
  nextArrivalEstimate: 'Estimated arrival at next stop',
  lastArrivalEstimate: 'Last estimate for next stop',
  timePassed: '{time} (time already passed)',
  showOnMap: 'Show on map',

  // Live radar: technical details
  technicalDetails: 'Technical details',
  detailTripId: 'Trip ID',
  detailRouteId: 'Route ID',
  detailEntityId: 'Live data entry ID',
  detailShapeId: 'Route shape ID',
  detailPreviousStopId: 'Previous stop ID',
  detailNextStopId: 'Next stop ID',
  detailCoordinates: 'Latitude / longitude',
  detailHeading: 'Estimated heading (not the destination)',
  detailDirectionCode: 'Direction code',
  directionCodeValue: '{code} (does not indicate north or south)',
  detailEvidence: 'Basis of the time estimate',
  timingScheduleOnly: 'Timetable only',
  timingRealtimeDelay: 'Live delay applied to the timetable',
  timingRealtimeTime: 'Live time reported for the stop',
  detailServiceDate: 'Service date',
  detailArrivalSource: 'Estimated arrival (source value)',
  detailObservedAt: 'Estimate calculated at',
  detailFeedTime: 'Live data time',
  detailUpdateTime: 'Trip update time',
} as const

export type MessageKey = keyof typeof en
