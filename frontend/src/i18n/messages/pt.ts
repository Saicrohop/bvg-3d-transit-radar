import type { MessageKey } from './en'

export const pt: Record<MessageKey, string> = {
  // Schedule notice and data range
  scheduleNotice: 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.',
  snapshotLine: 'Horários de {date}',
  outOfCoverage: 'Os horários disponíveis vão até {date}. É preciso atualizá-los antes de buscar nesta data.',
  nowOutOfCoverage: 'O horário atual está fora do período disponível, que vai até {date}.',
  scheduleUnavailable: 'Não há horários disponíveis. É preciso atualizá-los antes de buscar.',

  // Search form
  from: 'De',
  to: 'Para',
  swap: 'Trocar origem e destino',
  now: 'Agora',
  otherTime: 'Outro horário',
  today: 'Hoje',
  tomorrow: 'Amanhã',
  day: 'Dia',
  hour: 'Hora',
  minute: 'Minuto',
  findJourneys: 'Buscar viagens',
  sameStation: 'Escolha duas estações diferentes.',

  // Station picker
  searchStation: 'Buscar estação',
  loadingStations: 'Carregando estações…',
  noStationMatch: 'Nenhuma estação corresponde à busca.',
  stationsUnavailable: 'A lista de estações não está disponível agora.',

  // Search progress and errors
  searching: 'Buscando…',
  slowSearch: 'Ainda buscando. Paradas afastadas podem levar mais de um minuto.',
  cancel: 'Cancelar',
  retry: 'Tentar de novo',
  plannerUnavailable:
    'O planejador de viagens não está ligado. Inicie-o neste computador; ele leva cerca de um minuto para ficar pronto.',
  searchFailed: 'O planejador não conseguiu responder a esta busca. Tente de novo.',
  unsupportedService: 'Este serviço não tem horário fixo e não pode ser planejado aqui.',

  // Journey list
  scheduledTimes: 'Horários programados',
  inMinutes: 'em {minutes} min',
  departingNow: 'agora',
  departed: 'partiu (programado)',
  departsInA11y: 'parte em {minutes} minutos, horário programado',
  directJourneys: 'Viagens diretas',
  transferSuggestion: 'Uma sugestão com troca, não uma lista completa',
  noDirectButTransfer: 'Sem viagem direta. Uma sugestão com troca:',
  noJourneys:
    'Nenhuma viagem direta após {time} e nenhuma sugestão com troca chegando em até 4 horas. Isso não significa que não exista rota nem que haja cancelamento.',

  // Journey detail
  chooseJourney: 'Escolha uma viagem para ver as paradas e o mapa.',
  platform: 'Plataforma {platform}',
  platformStop: 'Plataforma {platform}',
  pathwayWalk: 'caminhada de cerca de {minutes} min (segundo os horários)',
  transferAt: 'Troca em {station}',
  scheduledGap: 'espera programada de {minutes} min',
  durationMinutes: '{minutes} min',

  // Transport modes
  mode_u_bahn: 'U-Bahn',
  mode_s_bahn: 'S-Bahn',
  mode_tram: 'Bonde',
  mode_bus: 'Ônibus',
  mode_regional: 'Trem regional',
  mode_ferry: 'Balsa',
  mode_other: 'Outro',

  // Journey map
  journeyDetailRegion: 'Detalhes da viagem',
  journeyMapLabel: 'Mapa da viagem',
  showMap: 'Mostrar mapa',
  hideMap: 'Ocultar mapa',
  mapFailed: 'Não foi possível carregar o mapa. As paradas continuam listadas.',
  mapAttribution: '© OpenStreetMap contributors © CARTO',

  // Site navigation
  siteAreas: 'Áreas do site',
  navPlan: 'Planejar viagem',
  navRadar: 'Radar ao vivo',
  language: 'Idioma',
}
