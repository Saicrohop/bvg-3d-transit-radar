import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { ScheduleNotice } from '../ScheduleNotice';
import { I18nProvider, type Locale } from '../../i18n';

const snapshot = { schedule_hash: '1328a752deadbeefcafe', downloaded_at: '2026-10-18T10:00:00Z' };

function setup(locale: Locale, compact: boolean) {
  render(
    <I18nProvider locale={locale}>
      <ScheduleNotice snapshot={snapshot} compact={compact} />
    </I18nProvider>,
  );
}

describe('ScheduleNotice', () => {
  it.each([
    ['en', 'A departure is scheduled, but we cannot confirm the service is running.'],
    ['de', 'Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.'],
    ['pt', 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.'],
  ] as const)('always shows the notice in %s', (locale, text) => {
    setup(locale, true);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('compact shows 8 hash characters and the date', () => {
    setup('en', true);
    expect(screen.getByText('Schedule snapshot 1328a752 · October 18, 2026')).toBeTruthy();
  });

  it.each([
    ['de', 'Fahrplanstand 1328a752 · 18. Oktober 2026'],
    ['pt', 'Horários de 18 de outubro de 2026 · versão 1328a752'],
  ] as const)('formats the snapshot date for %s', (locale, text) => {
    setup(locale, true);
    expect(screen.getByText(text)).toBeTruthy();
  });

  it('uses the Berlin date of the download time', () => {
    render(
      <I18nProvider locale="en">
        <ScheduleNotice snapshot={{ schedule_hash: 'abc', downloaded_at: '2026-10-18T23:30:00Z' }} compact />
      </I18nProvider>,
    );
    expect(screen.getByText('Schedule snapshot abc · October 19, 2026')).toBeTruthy();
  });

  it('full shows the whole hash', () => {
    setup('en', false);
    expect(screen.getByText(/1328a752deadbeefcafe/)).toBeTruthy();
  });
});
