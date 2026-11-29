import { useEffect, useState, type CSSProperties } from 'react'

import { READ_API_BASE_URL } from '../config'
import { getBerlinTransitLineColor } from './berlinTransitColors'
import {
  DAILY_PUNCTUALITY_LIMIT,
  DAILY_PUNCTUALITY_MIN_SAMPLES,
  fetchDailyPunctuality,
  type DailyPunctualityEntry,
  type DailyPunctualityResponse,
} from '../api/dailyPunctuality'

const CATEGORY_LABELS = {
  u_bahn: 'U-Bahn',
  s_bahn: 'S-Bahn',
  bus: 'Ônibus',
  tram: 'Tram',
  regional: 'Regional',
  unknown: 'Sem categoria',
} as const

type PunctualityState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'ready'; data: DailyPunctualityResponse }>

export function LinePunctualityTable() {
  const [retryCount, setRetryCount] = useState(0)
  const [isOpen, setIsOpen] = useState(false)
  const [state, setState] = useState<PunctualityState>({ status: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setState({ status: 'loading' })
    void fetchDailyPunctuality(READ_API_BASE_URL, controller.signal).then(data => {
      if (!active) return
      setState(data === null ? { status: 'unavailable' } : { status: 'ready', data })
    })
    return () => {
      active = false
      controller.abort()
    }
  }, [retryCount])

  return (
    <section className="punctuality-region" aria-label="Pontualidade diária por linha">
      <details className="punctuality-panel hardware-panel" open={isOpen} onToggle={event => setIsOpen(event.currentTarget.open)}>
        <summary className="punctuality-summary">
          <span className="punctuality-summary-title">
            <span className="eyebrow">PONTUALIDADE · DADOS DIÁRIOS</span>
            <strong>Pontualidade por linha</strong>
          </span>
          <span className="punctuality-summary-status" data-status={state.status} role="status" aria-live="polite" aria-atomic="true">
            {state.status === 'loading' && 'Carregando…'}
            {state.status === 'unavailable' && 'API indisponível'}
            {state.status === 'ready' && <><time dateTime={state.data.date}>{formatServiceDate(state.data.date)}</time><b>{getRankingStatus(state.data)}</b></>}
          </span>
          <span className="punctuality-chevron" aria-hidden="true">⌄</span>
        </summary>
        {isOpen && (
          <div className="punctuality-content">
            <div className="punctuality-heading">
              <div>
                <p className="eyebrow">RANKING DIÁRIO / TRANSPORTE PÚBLICO</p>
                <h2>Linhas pontuais e não pontuais</h2>
              </div>
              {state.status === 'ready' && (
                <div className="punctuality-actions">
                  {state.data.totals.routes > 0 && state.data.totals.samples > 0 && (
                    <span className="punctuality-date">Dia de serviço · {formatServiceDate(state.data.date)}</span>
                  )}
                  <button
                    type="button"
                    aria-label="Atualizar pontualidade diária"
                    onClick={() => setRetryCount(count => count + 1)}
                  >
                    Atualizar
                  </button>
                </div>
              )}
            </div>
            <p className="punctuality-disclosure">
              Pontual = atraso ≤ 60 s; não pontual = atraso &gt; 60 s. Atraso nulo é excluído. Indicador amostrado, não é nota oficial BVG.
            </p>
            {state.status === 'loading' && <p className="punctuality-state" role="status">Carregando rankings diários…</p>}
            {state.status === 'unavailable' && (
              <p className="punctuality-state" role="alert">
                Não foi possível carregar a pontualidade diária. <button type="button" onClick={() => setRetryCount(count => count + 1)}>Tentar novamente</button>
              </p>
            )}
            {state.status === 'ready' && (
              state.data.totals.routes > 0 && state.data.totals.samples > 0
                ? <PunctualityRankings data={state.data} />
                : <PunctualityEmptyState date={state.data.date} />
            )}
          </div>
        )}
      </details>
    </section>
  )
}

function PunctualityEmptyState({ date }: { date: string }) {
  return (
    <div className="punctuality-empty-state" role="status">
      <strong>Sem dados consolidados</strong>
      <p>Sem rollups de pontualidade para esta data.</p>
      <time dateTime={date}>{formatServiceDate(date)}</time>
      <small>Os rankings aparecem quando houver amostras consolidadas.</small>
    </div>
  )
}

function PunctualityRankings({ data }: { data: DailyPunctualityResponse }) {
  const hasRollups = data.totals.routes > 0 && data.totals.samples > 0
  return (
    <>
      <div className="punctuality-totals" aria-label="Totais diários de pontualidade">
        <div><span>Linhas</span><strong>{formatCount(data.totals.routes)}</strong></div>
        <div><span>Amostras</span><strong>{formatCount(data.totals.samples)}</strong></div>
        <div><span>Pontuais</span><strong>{formatCount(data.totals.on_time)}</strong></div>
        <div><span>Não pontuais</span><strong>{formatCount(data.totals.late)}</strong></div>
      </div>
      {!hasRollups && <p className="punctuality-empty" role="status">Sem rollups de pontualidade para esta data.</p>}
      {hasRollups && data.most_punctual.length === 0 && data.least_punctual.length === 0 && (
        <p className="punctuality-empty" role="status">
          Nenhuma linha/categoria alcançou o mínimo de {DAILY_PUNCTUALITY_MIN_SAMPLES} amostras para o ranking.
        </p>
      )}
      <div className="punctuality-rankings">
        <PunctualityRankTable
          title="Linhas mais pontuais"
          entries={data.most_punctual}
          emptyLabel={hasRollups ? 'Sem linhas acima do mínimo de amostras.' : 'Sem dados para esta data.'}
        />
        <PunctualityRankTable
          title="Linhas menos pontuais"
          entries={data.least_punctual}
          emptyLabel={hasRollups ? 'Sem linhas acima do mínimo de amostras.' : 'Sem dados para esta data.'}
        />
      </div>
      <small className="punctuality-footnote">
        Cada linha representa uma combinação de rota e categoria; as listas podem se sobrepor. Exibindo até {DAILY_PUNCTUALITY_LIMIT} por ranking, com mínimo de {DAILY_PUNCTUALITY_MIN_SAMPLES} amostras.
      </small>
    </>
  )
}

function PunctualityRankTable({
  title,
  entries,
  emptyLabel,
}: {
  title: string
  entries: readonly DailyPunctualityEntry[]
  emptyLabel: string
}) {
  return (
    <div className="punctuality-rank">
      <h3>{title}</h3>
      <div className="punctuality-table-scroll">
        <table className="punctuality-table" aria-label={title}>
          <thead>
            <tr><th scope="col">#</th><th scope="col">Linha</th><th scope="col">Modo</th><th scope="col">Amostras</th><th scope="col">Pontuais</th><th scope="col">Atraso médio</th></tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr><td colSpan={6} className="punctuality-empty-cell">{emptyLabel}</td></tr>
            ) : entries.map(entry => (
              <tr key={`${entry.route_id}:${entry.vehicle_category}`}>
                <td>{entry.position}</td>
                <td>
                  <span
                    className="punctuality-route-name"
                    style={{ '--mode-color': getBerlinTransitLineColor(entry.route_short_name, entry.vehicle_category === 'unknown' ? null : entry.vehicle_category) } as CSSProperties}
                  >
                    {entry.route_short_name || entry.route_id}
                  </span>
                </td>
                <td>{CATEGORY_LABELS[entry.vehicle_category]}</td>
                <td>{formatCount(entry.samples)}</td>
                <td>{formatPercent(entry.on_time_ratio)}</td>
                <td>{formatDelay(entry.mean_delay_seconds)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function getRankingStatus(data: DailyPunctualityResponse): string {
  if (data.totals.routes === 0 || data.totals.samples === 0) return 'Sem dados'
  if (data.most_punctual.length === 0 && data.least_punctual.length === 0) return 'Amostra insuficiente'
  return `${formatCount(data.totals.samples)} amostras`
}

function formatServiceDate(value: string): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

function formatCount(value: number): string {
  return new Intl.NumberFormat('pt-BR').format(value)
}

function formatPercent(value: number): string {
  return new Intl.NumberFormat('pt-BR', { style: 'percent', maximumFractionDigits: 1 }).format(value)
}

function formatDelay(value: number): string {
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 1, signDisplay: 'always' }).format(value)} s`
}
