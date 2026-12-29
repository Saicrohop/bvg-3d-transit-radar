import { useEffect, useState, type CSSProperties } from 'react'

import { READ_API_BASE_URL } from '../config'
import { countText, dateLocale, useI18n, type I18nValue, type Locale } from '../i18n'
import { getBerlinTransitLineColor } from './berlinTransitColors'
import { categoryLabel, routeLabel } from './transportPresentation'
import {
  DAILY_PUNCTUALITY_LIMIT,
  DAILY_PUNCTUALITY_MIN_SAMPLES,
  fetchDailyPunctuality,
  type DailyPunctualityEntry,
  type DailyPunctualityResponse,
} from '../api/dailyPunctuality'

const RANK_COLUMNS = ['columnLine', 'columnMode', 'columnMeasurements', 'columnOnTime', 'columnMeanDelay'] as const

type PunctualityState =
  | Readonly<{ status: 'loading' }>
  | Readonly<{ status: 'unavailable' }>
  | Readonly<{ status: 'ready'; data: DailyPunctualityResponse }>

export function LinePunctualityTable() {
  const i18n = useI18n()
  const { t, locale } = i18n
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
    <section className="punctuality-region" aria-label={t('punctualityRegion')}>
      <details className="punctuality-panel hardware-panel" open={isOpen} onToggle={event => setIsOpen(event.currentTarget.open)}>
        <summary className="punctuality-summary">
          <span className="punctuality-summary-title">
            <span className="eyebrow">{t('punctualityDaily')}</span>
            <strong>{t('punctualityTitle')}</strong>
          </span>
          <span className="punctuality-summary-status" data-status={state.status} role="status" aria-live="polite" aria-atomic="true">
            {state.status === 'loading' && t('punctualityLoading')}
            {state.status === 'unavailable' && t('punctualityUnavailable')}
            {state.status === 'ready' && <><time dateTime={state.data.date}>{formatServiceDate(state.data.date, locale)}</time><b>{getRankingStatus(state.data, i18n)}</b></>}
          </span>
          <span className="punctuality-chevron" aria-hidden="true">⌄</span>
        </summary>
        {isOpen && (
          <div className="punctuality-content">
            <div className="punctuality-heading">
              <h2>{t('punctualityHeading')}</h2>
              {state.status === 'ready' && (
                <div className="punctuality-actions">
                  {state.data.totals.routes > 0 && state.data.totals.samples > 0 && (
                    <span className="punctuality-date">{t('punctualityServiceDay', { date: formatServiceDate(state.data.date, locale) })}</span>
                  )}
                  <button
                    type="button"
                    aria-label={t('punctualityRefreshLabel')}
                    onClick={() => setRetryCount(count => count + 1)}
                  >
                    {t('punctualityRefresh')}
                  </button>
                </div>
              )}
            </div>
            <p className="punctuality-disclosure">
              {t('punctualityRule')}
            </p>
            {state.status === 'loading' && <p className="punctuality-state" role="status">{t('punctualityLoadingLong')}</p>}
            {state.status === 'unavailable' && (
              <p className="punctuality-state" role="alert">
                {t('punctualityFailed')} <button type="button" onClick={() => setRetryCount(count => count + 1)}>{t('retry')}</button>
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
  const { t, locale } = useI18n()
  return (
    <div className="punctuality-empty-state" role="status">
      <strong>{t('punctualityNoDataForDate')}</strong>
      <time dateTime={date}>{formatServiceDate(date, locale)}</time>
      <small>{t('punctualityNoDataHint')}</small>
    </div>
  )
}

/** Only for a day with measurements; without any, PunctualityEmptyState is shown instead. */
function PunctualityRankings({ data }: { data: DailyPunctualityResponse }) {
  const { t, locale } = useI18n()
  return (
    <>
      <div className="punctuality-totals" aria-label={t('punctualityTotals')}>
        <div><span>{t('columnLines')}</span><strong>{formatCount(data.totals.routes, locale)}</strong></div>
        <div><span>{t('columnMeasurements')}</span><strong>{formatCount(data.totals.samples, locale)}</strong></div>
        <div><span>{t('columnOnTime')}</span><strong>{formatCount(data.totals.on_time, locale)}</strong></div>
        <div><span>{t('columnLate')}</span><strong>{formatCount(data.totals.late, locale)}</strong></div>
      </div>
      {data.most_punctual.length === 0 && data.least_punctual.length === 0 && (
        <p className="punctuality-empty" role="status">
          {t('punctualityTooFewLong', { min: DAILY_PUNCTUALITY_MIN_SAMPLES })}
        </p>
      )}
      <div className="punctuality-rankings">
        <PunctualityRankTable title={t('punctualityMost')} entries={data.most_punctual} />
        <PunctualityRankTable title={t('punctualityLeast')} entries={data.least_punctual} />
      </div>
      <small className="punctuality-footnote">
        {t('punctualityFootnote', { limit: DAILY_PUNCTUALITY_LIMIT, min: DAILY_PUNCTUALITY_MIN_SAMPLES })}
      </small>
    </>
  )
}

function PunctualityRankTable({ title, entries }: {
  title: string
  entries: readonly DailyPunctualityEntry[]
}) {
  const { t, locale } = useI18n()
  return (
    <div className="punctuality-rank">
      <h3>{title}</h3>
      <div className="punctuality-table-scroll">
        <table className="punctuality-table" aria-label={title}>
          <thead>
            <tr><th scope="col">#</th>{RANK_COLUMNS.map(column => <th key={column} scope="col">{t(column)}</th>)}</tr>
          </thead>
          <tbody>
            {entries.length === 0 ? (
              <tr><td colSpan={6} className="punctuality-empty-cell">{t('punctualityRankEmpty')}</td></tr>
            ) : entries.map(entry => (
              <tr key={`${entry.route_id}:${entry.vehicle_category}`}>
                <td>{entry.position}</td>
                <td>
                  <span
                    className="punctuality-route-name"
                    style={{ '--mode-color': getBerlinTransitLineColor(entry.route_short_name, entry.vehicle_category === 'unknown' ? null : entry.vehicle_category) } as CSSProperties}
                  >
                    {routeLabel(entry, t)}
                  </span>
                  {!entry.route_short_name && (
                    <details className="technical-details" data-technical>
                      <summary>{t('technicalDetails')}</summary>
                      {t('detailRouteId')}: {entry.route_id}
                    </details>
                  )}
                </td>
                <td>{categoryLabel(entry.vehicle_category, t)}</td>
                <td>{formatCount(entry.samples, locale)}</td>
                <td>{formatPercent(entry.on_time_ratio, locale)}</td>
                <td>{formatDelay(entry.mean_delay_seconds, locale)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function getRankingStatus(data: DailyPunctualityResponse, { t, locale }: I18nValue): string {
  if (data.totals.routes === 0 || data.totals.samples === 0) return t('punctualityNoData')
  if (data.most_punctual.length === 0 && data.least_punctual.length === 0) return t('punctualityTooFew')
  return countText(t, locale, 'measurements', data.totals.samples)
}

function formatServiceDate(value: string, locale: Locale): string {
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat(dateLocale(locale), {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(year, month - 1, day)))
}

function formatCount(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale).format(value)
}

function formatPercent(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 1 }).format(value)
}

function formatDelay(value: number, locale: Locale): string {
  return new Intl.NumberFormat(locale, {
    style: 'unit', unit: 'second', unitDisplay: 'short', maximumFractionDigits: 1, signDisplay: 'always',
  }).format(value)
}
