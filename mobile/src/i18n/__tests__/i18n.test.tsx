import React from 'react';
import { Text } from 'react-native';
import { render } from '@testing-library/react-native';
import { I18nProvider, createTranslator, resolveLocale, useI18n } from '../index';
import { en } from '../messages/en';
import { de } from '../messages/de';
import { pt } from '../messages/pt';

const NOTICES = {
  en: 'A departure is scheduled, but we cannot confirm the service is running.',
  de: 'Eine Abfahrt ist geplant, aber wir können nicht bestätigen, dass der Betrieb läuft.',
  pt: 'Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.',
} as const;

describe('resolveLocale', () => {
  it('maps device tags to supported locales', () => {
    expect(resolveLocale('de-DE')).toBe('de');
    expect(resolveLocale('pt-BR')).toBe('pt');
    expect(resolveLocale('pt')).toBe('pt');
    expect(resolveLocale('fr-FR')).toBe('en');
    expect(resolveLocale(undefined)).toBe('en');
  });
});

describe('createTranslator', () => {
  it('returns the approved schedule notice in every language', () => {
    expect(createTranslator('en')('scheduleNotice')).toBe(NOTICES.en);
    expect(createTranslator('de')('scheduleNotice')).toBe(NOTICES.de);
    expect(createTranslator('pt')('scheduleNotice')).toBe(NOTICES.pt);
  });

  it('interpolates {name} parameters', () => {
    expect(createTranslator('en')('inMinutes', { minutes: 5 })).toContain('5');
    expect(createTranslator('de')('departsInA11y', { minutes: 7 })).toContain('7');
  });

  it('falls back to English when a key is missing, never to the raw key', () => {
    const original = de.back;
    delete (de as Partial<typeof de>).back;
    try {
      expect(createTranslator('de')('back')).toBe(en.back);
      expect(createTranslator('de')('back')).not.toBe('back');
    } finally {
      (de as Partial<typeof de>).back = original;
    }
  });

  it('has a translation for every English key in de and pt', () => {
    for (const key of Object.keys(en)) {
      expect(de).toHaveProperty(key);
      expect(pt).toHaveProperty(key);
    }
  });

  it('keeps the same placeholders across languages', () => {
    const names = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',');
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(names(de[key] ?? en[key])).toBe(names(en[key]));
      expect(names(pt[key] ?? en[key])).toBe(names(en[key]));
    }
  });
});

describe('I18nProvider', () => {
  function Probe() {
    const { t, locale } = useI18n();
    return <Text>{`${locale}:${t('back')}`}</Text>;
  }

  it('uses the explicit locale', () => {
    const { getByText } = render(
      <I18nProvider locale="pt">
        <Probe />
      </I18nProvider>,
    );
    expect(getByText(`pt:${pt.back}`)).toBeTruthy();
  });

  it('defaults to the device locale resolved through Intl', () => {
    const { getByText } = render(
      <I18nProvider>
        <Probe />
      </I18nProvider>,
    );
    const expected = resolveLocale(Intl.DateTimeFormat().resolvedOptions().locale);
    expect(getByText(new RegExp(`^${expected}:`))).toBeTruthy();
  });
});
