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
} as const

export type MessageKey = keyof typeof en
