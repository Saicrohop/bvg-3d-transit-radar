import React from 'react';
import { render, screen } from '@testing-library/react-native';
import { JourneyResultsScreen } from '../JourneyResultsScreen';
import { directJourneyFixture } from './fixtures/journeyFixtures';
import { twoLegSuggestionFixture } from './fixtures/transferJourneyFixture';

describe('JourneyResultsScreen', () => {
  it('renders origin and destination platforms from the direct journey fixture', () => {
    render(<JourneyResultsScreen response={directJourneyFixture} />);

    expect(screen.getByText(
      'U Nollendorfplatz (Berlin) · Platform 4 → S+U Alexanderplatz Bhf (Berlin) · Platform 2',
    )).toBeTruthy();
  });

  it('omits null direct platform codes while rendering the supplied endpoint code', () => {
    const journeyWithNullPlatform = {
      ...directJourneyFixture.direct_journeys[0],
      origin_platform_code: null,
      destination_platform_code: '2',
    };
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, direct_journeys: [journeyWithNullPlatform] }}
      />,
    );

    expect(screen.getByText(
      'U Nollendorfplatz (Berlin) → S+U Alexanderplatz Bhf (Berlin) · Platform 2',
    )).toBeTruthy();
    expect(screen.queryByText(/Platform null/)).toBeNull();
  });

  it('omits null transfer-leg platform codes while rendering the supplied endpoint code', () => {
    const suggestionWithNullPlatform = {
      ...twoLegSuggestionFixture,
      legs: [
        {
          ...twoLegSuggestionFixture.legs[0],
          from_platform_code: null,
          to_platform_code: '3 (U2)',
        },
        twoLegSuggestionFixture.legs[1],
      ],
    };
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, transfer_suggestion: suggestionWithNullPlatform }}
      />,
    );

    expect(screen.getByText(
      'U Nollendorfplatz → S+U Potsdamer Platz · Platform 3 (U2)',
    )).toBeTruthy();
    expect(screen.queryByText(/Platform null/)).toBeNull();
  });

  it('renders platform codes from the transfer-leg fixture', () => {
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, transfer_suggestion: twoLegSuggestionFixture }}
      />,
    );

    expect(screen.getByText(
      'U Nollendorfplatz · Platform 2 (U2) → S+U Potsdamer Platz · Platform 3 (U2)',
    )).toBeTruthy();
    expect(screen.getByText('S Potsdamer Platz → S+U Alexanderplatz')).toBeTruthy();
  });

  it('labels a direct journey as scheduled and shows the exact uncertainty and snapshot', () => {
    render(<JourneyResultsScreen response={directJourneyFixture} />);

    expect(screen.getByText('Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.')).toBeTruthy();
    expect(screen.getByText('Schedule hash · 7c93c04b')).toBeTruthy();
    expect(screen.getByText('Downloaded · 2026-10-18T18:07:48Z')).toBeTruthy();
    expect(screen.getByText('Direct scheduled journeys')).toBeTruthy();
    expect(screen.getByText('Service date · 2026-11-03')).toBeTruthy();
    expect(screen.getByText('U2')).toBeTruthy();
    expect(screen.queryByText(/stale|cancelled|operating normally/i)).toBeNull();
  });

  it('does not display an API message that could claim confirmed operation', () => {
    const response = {
      ...directJourneyFixture,
      operation_message: 'This service is confirmed operating.',
    };
    render(<JourneyResultsScreen response={response} />);

    expect(screen.getByText('Há previsão de passagem, mas não conseguimos confirmar se o serviço está operando.')).toBeTruthy();
    expect(screen.queryByText('This service is confirmed operating.')).toBeNull();
  });

  it('orders direct journeys by scheduled departure time', () => {
    const baseJourney = directJourneyFixture.direct_journeys[0];
    const laterJourney = {
      ...baseJourney,
      trip_id: 'later',
      trip_headsign: 'Later journey',
      departure_time: '10:00:00',
    };
    const earlierJourney = {
      ...baseJourney,
      trip_id: 'earlier',
      trip_headsign: 'Earlier journey',
      departure_time: '09:30:00',
    };
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, direct_journeys: [laterJourney, earlierJourney] }}
      />,
    );

    expect(screen.getAllByText(/journey$/).map((item) => item.props.children)).toEqual([
      'Earlier journey',
      'Later journey',
    ]);
  });

  it('keeps GTFS times above midnight and labels their service-day offset', () => {
    const overnight = {
      ...directJourneyFixture.direct_journeys[0],
      departure_time: '26:10:00',
      arrival_time: '27:02:00',
    };
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, direct_journeys: [overnight] }}
      />,
    );

    expect(screen.getByText('26:10 (+1 day) → 27:02 (+1 day)')).toBeTruthy();
  });

  it('formats ordinary GTFS times without changing their service date', () => {
    render(<JourneyResultsScreen response={directJourneyFixture} />);

    expect(screen.getByText('08:02 → 08:18')).toBeTruthy();
  });

  it('shows at most one multi-leg suggestion without calling it complete or best', () => {
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, transfer_suggestion: twoLegSuggestionFixture }}
      />,
    );

    expect(screen.getByText('One scheduled suggestion with transfers')).toBeTruthy();
    expect(screen.getByText('One non-exhaustive suggestion. This is not a complete list.')).toBeTruthy();
    expect(screen.getAllByText('Service date · 2026-11-03')).toHaveLength(2);
    expect(screen.getByText('S1')).toBeTruthy();
    expect(screen.getByText('Transfer at S+U Potsdamer Platz → S Potsdamer Platz')).toBeTruthy();
    expect(screen.queryByText(/best route|all transfer options/i)).toBeNull();
  });

  it('does not duplicate a one-leg earliest journey as a transfer suggestion', () => {
    const directJourney = {
      ...directJourneyFixture.direct_journeys[0],
      trip_id: 'u2-1',
    };
    const oneLegSuggestion = {
      ...twoLegSuggestionFixture,
      legs: [twoLegSuggestionFixture.legs[0]],
      transfers: [],
    };
    render(
      <JourneyResultsScreen
        response={{
          ...directJourneyFixture,
          direct_journeys: [directJourney],
          transfer_suggestion: oneLegSuggestion,
        }}
      />,
    );

    expect(screen.queryByText('One scheduled suggestion with transfers')).toBeNull();
    expect(screen.getAllByText('U2')).toHaveLength(1);
  });

  it('describes an empty result as no scheduled journeys, not cancellation', () => {
    render(
      <JourneyResultsScreen
        response={{ ...directJourneyFixture, direct_journeys: [], transfer_suggestion: null }}
      />,
    );

    expect(screen.getByText('No scheduled journeys found for this date.')).toBeTruthy();
    expect(screen.getByText(directJourneyFixture.operation_message)).toBeTruthy();
    expect(screen.getByText('Schedule hash · 7c93c04b')).toBeTruthy();
    expect(screen.queryByText(/cancelled|service normal/i)).toBeNull();
  });
});
