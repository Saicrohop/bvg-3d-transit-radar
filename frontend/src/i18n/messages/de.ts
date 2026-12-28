import type { MessageKey } from './en'

export const de: Record<MessageKey, string> = {
  // Schedule notice and data range
  scheduleNotice: 'Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.',
  snapshotLine: 'Fahrplan vom {date}',
  outOfCoverage:
    'Der verfügbare Fahrplan reicht bis {date}. Er muss aktualisiert werden, bevor du dieses Datum abfragen kannst.',
  nowOutOfCoverage: 'Die aktuelle Zeit liegt außerhalb des verfügbaren Fahrplans, der bis {date} reicht.',
  scheduleUnavailable: 'Es ist kein Fahrplan verfügbar. Er muss aktualisiert werden, bevor du suchen kannst.',

  // Search form
  from: 'Von',
  to: 'Nach',
  swap: 'Start und Ziel tauschen',
  now: 'Jetzt',
  otherTime: 'Andere Zeit',
  today: 'Heute',
  tomorrow: 'Morgen',
  day: 'Tag',
  hour: 'Stunde',
  minute: 'Minute',
  findJourneys: 'Verbindungen suchen',
  sameStation: 'Wähle zwei verschiedene Haltestellen.',

  // Station picker
  searchStation: 'Haltestelle suchen',
  loadingStations: 'Haltestellen werden geladen…',
  noStationMatch: 'Keine Haltestelle passt zu deiner Suche.',
  stationsUnavailable: 'Die Haltestellenliste ist gerade nicht verfügbar.',

  // Search progress and errors
  searching: 'Suche läuft…',
  slowSearch: 'Die Suche läuft noch. Bei abgelegenen Haltestellen kann sie länger als eine Minute dauern.',
  cancel: 'Abbrechen',
  retry: 'Erneut versuchen',
  plannerUnavailable:
    'Die Verbindungssuche läuft nicht. Starte sie auf diesem Computer; nach etwa einer Minute ist sie bereit.',
  searchFailed: 'Die Verbindungssuche konnte diese Anfrage nicht beantworten. Versuche es erneut.',
  unsupportedService: 'Dieses Angebot hat keinen festen Fahrplan und kann hier nicht geplant werden.',

  // Journey list
  scheduledTimes: 'Fahrplanzeiten',
  inMinutes: 'in {minutes} Min.',
  departingNow: 'jetzt',
  departed: 'abgefahren (laut Fahrplan)',
  departsInA11y: 'Abfahrt in {minutes} Minuten, laut Fahrplan',
  directJourneys: 'Direkte Verbindungen',
  transferSuggestion: 'Ein Vorschlag mit Umstieg, keine vollständige Liste',
  noDirectButTransfer: 'Keine direkte Verbindung. Ein Vorschlag mit Umstieg:',
  noJourneys:
    'Keine direkte Verbindung nach {time} und kein Vorschlag mit Umstieg, der innerhalb von 4 Stunden ankommt. Das heißt nicht, dass es keine Verbindung gibt oder eine Fahrt ausfällt.',

  // Journey detail
  chooseJourney: 'Wähle eine Verbindung, um die Haltestellen und die Karte zu sehen.',
  platform: 'Gleis {platform}',
  platformStop: 'Steig {platform}',
  pathwayWalk: 'Fußweg etwa {minutes} Min. (Fahrplandaten)',
  transferAt: 'Umstieg in {station}',
  scheduledGap: 'geplante Wartezeit {minutes} Min.',
  durationMinutes: '{minutes} Min.',

  // Transport modes
  mode_u_bahn: 'U-Bahn',
  mode_s_bahn: 'S-Bahn',
  mode_tram: 'Tram',
  mode_bus: 'Bus',
  mode_regional: 'Regionalzug',
  mode_ferry: 'Fähre',
  mode_other: 'Sonstiges',

  // Journey map
  journeyDetailRegion: 'Details zur Fahrt',
  journeyMapLabel: 'Karte der Fahrt',
  showMap: 'Karte anzeigen',
  hideMap: 'Karte ausblenden',
  mapFailed: 'Die Karte konnte nicht geladen werden. Die Haltestellen werden weiterhin aufgelistet.',
  mapAttribution: '© OpenStreetMap contributors © CARTO',

  // Site navigation
  siteAreas: 'Bereiche der Website',
  navPlan: 'Verbindung planen',
  navRadar: 'Live-Radar',
  language: 'Sprache',

  // Live radar: vehicle search
  vehicleSearch: 'Linie, Ziel oder Fahrt suchen',
  vehicleSearchExample: 'z. B. S41, 100 oder Pankow',
  vehicleSearchHint: 'Eine genaue Linie oder Fahrtnummer hat Vorrang. Sonst siehst du Linien, die so beginnen, oder Ziele, die den Text enthalten. Wähle eine Richtung und suche erneut, um Linien zu kombinieren.',
  noVehicleMatch: 'Keine Fahrt passt zur Suche und zu den Filtern.',

  // Live radar: trip inspector
  tripPanel: 'Details zur Fahrt',
  inspectorEmptyTitle: 'Erkunde das Netz.',
  inspectorEmptyPrompt: 'Wähle eine Linie oder ein Fahrzeug auf der Karte.',
  inspectorEmptyNote: 'Positionen sind Schätzungen, kein GPS.',
  estimatedPosition: 'Geschätzte Position',
  estimateExplanation: 'Aus Fahrtmeldungen berechnet, kein GPS.',
  destination: 'Ziel',
  destinationUnavailable: 'Ziel nicht verfügbar',
  estimatedSpeed: 'Geschätzte Geschwindigkeit',
  delay: 'Verspätung',
  noLiveDelay: 'keine Live-Daten zur Verspätung',
  onTime: 'pünktlich',
  minutesLate: 'etwa {minutes} Min. verspätet',
  minutesEarly: 'etwa {minutes} Min. zu früh',
  previousStop: 'Vorherige Haltestelle',
  nextStop: 'Nächste Haltestelle',
  stopNameUnavailable: 'Haltestellenname nicht verfügbar',
  nextArrivalEstimate: 'Geschätzte Ankunft an der nächsten Haltestelle',
  lastArrivalEstimate: 'Letzte Schätzung für die nächste Haltestelle',
  timePassed: '{time} (Zeitpunkt bereits vorbei)',
  showOnMap: 'Auf der Karte zeigen',

  // Live radar: technical details
  technicalDetails: 'Technische Details',
  detailTripId: 'Fahrt-ID',
  detailRouteId: 'Linien-ID',
  detailEntityId: 'ID des Live-Eintrags',
  detailShapeId: 'Streckenverlauf-ID',
  detailPreviousStopId: 'ID der vorherigen Haltestelle',
  detailNextStopId: 'ID der nächsten Haltestelle',
  detailCoordinates: 'Breite / Länge',
  detailHeading: 'Geschätzte Fahrtrichtung (nicht das Ziel)',
  detailDirectionCode: 'Richtungscode',
  directionCodeValue: '{code} (bedeutet nicht Nord oder Süd)',
  detailEvidence: 'Grundlage der Zeitschätzung',
  timingScheduleOnly: 'Nur Fahrplan',
  timingRealtimeDelay: 'Live-Verspätung auf den Fahrplan angewendet',
  timingRealtimeTime: 'Live-Zeit für die Haltestelle gemeldet',
  detailServiceDate: 'Betriebstag',
  detailArrivalSource: 'Geschätzte Ankunft (Quellwert)',
  detailObservedAt: 'Schätzung berechnet am',
  detailFeedTime: 'Zeitstempel der Live-Daten',
  detailUpdateTime: 'Zeitstempel der Fahrtmeldung',
}
