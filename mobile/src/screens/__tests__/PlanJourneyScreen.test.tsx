import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import { PlanJourneyScreen } from '../PlanJourneyScreen';
import { PlannerApiError } from '../../api/plannerClient';
import { directJourneyFixture } from './fixtures/journeyFixtures';
import type { StopMatch } from '../../types/planner';

const plannerClient = {
  searchStops: jest.fn().mockResolvedValue({ snapshot: directJourneyFixture.snapshot, matches: [] }),
  planJourneys: jest.fn().mockResolvedValue(directJourneyFixture),
};

async function fillValidJourneyForm() {
  const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
  const originAlternative: StopMatch = {
    stop_id: 'alternate-origin',
    stop_name: 'Potsdamer Platz',
    location_type: 0,
  };
  const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
  const destinationAlternative: StopMatch = {
    stop_id: 'alternate-destination',
    stop_name: 'Zoologischer Garten',
    location_type: 0,
  };
  plannerClient.searchStops
    .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin, originAlternative] })
    .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination, destinationAlternative] });

  fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
  fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
  fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
  fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
  fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
  fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
  fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
  fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
}

async function planAndWaitForResults() {
  await fillValidJourneyForm();
  fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));
  await screen.findByText('Direct scheduled journeys');
}

describe('PlanJourneyScreen', () => {
  beforeEach(() => {
    plannerClient.searchStops.mockClear();
    plannerClient.planJourneys.mockClear();
  });

  it('exposes the main title as an accessibility header', () => {
    render(<PlanJourneyScreen client={plannerClient} />);

    expect(screen.getByRole('header', { name: 'Plan your journey' })).toBeTruthy();
  });

  it.each([
    ['origin stop name', 'Origin stop name', 'Potsdamer Platz'],
    ['destination stop name', 'Destination stop name', 'Zoologischer Garten'],
    ['service date', 'Service date (YYYY-MM-DD)', '2026-11-04'],
    ['departure time', 'Departure time (Europe/Berlin)', '09:00'],
  ])('clears existing results when the %s input changes', async (_field, label, value) => {
    render(<PlanJourneyScreen client={plannerClient} />);
    await planAndWaitForResults();

    fireEvent.changeText(screen.getByLabelText(label), value);

    expect(screen.queryByText('Direct scheduled journeys')).toBeNull();
  });

  it.each([
    ['Origin', 'alternate-origin'],
    ['Destination', 'alternate-destination'],
  ])('clears existing results when a different %s stop is selected', async (label, stopId) => {
    render(<PlanJourneyScreen client={plannerClient} />);
    await planAndWaitForResults();

    fireEvent.press(screen.getByRole('button', { name: new RegExp(`stop ID ${stopId}`) }));

    expect(screen.queryByText('Direct scheduled journeys')).toBeNull();
  });

  it('clears existing results as soon as a new search starts', async () => {
    render(<PlanJourneyScreen client={plannerClient} />);
    await planAndWaitForResults();
    plannerClient.planJourneys.mockReturnValueOnce(new Promise(() => {}));

    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(screen.queryByText('Direct scheduled journeys')).toBeNull();
  });

  it('does not show a pending result after an input edit invalidates its request', async () => {
    let resolveJourney!: (response: typeof directJourneyFixture) => void;
    plannerClient.planJourneys.mockReturnValueOnce(new Promise((resolve) => { resolveJourney = resolve; }));
    render(<PlanJourneyScreen client={plannerClient} />);
    await fillValidJourneyForm();
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));
    await screen.findByRole('button', { name: 'Searching schedules…' });

    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-04');
    await act(async () => {
      resolveJourney(directJourneyFixture);
      await Promise.resolve();
    });

    expect(screen.queryByText('Direct scheduled journeys')).toBeNull();
  });

  it('starts with manually entered stops and service date/time fields only', () => {
    render(<PlanJourneyScreen client={plannerClient} />);

    expect(screen.getByText('BERLIN PULSE')).toBeTruthy();
    expect(screen.getByText('Plan your journey')).toBeTruthy();
    expect(screen.getByLabelText('Origin stop name')).toBeTruthy();
    expect(screen.getByLabelText('Destination stop name')).toBeTruthy();
    expect(screen.getByLabelText('Service date (YYYY-MM-DD)')).toBeTruthy();
    expect(screen.getByLabelText('Departure time (Europe/Berlin)')).toBeTruthy();
    expect(screen.getByText('Choose stops by name. Device location is not used.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: /use my location|current location/i })).toBeNull();
  });

  it('stores manually selected origin and destination platforms by stop ID', async () => {
    const origin: StopMatch = {
      stop_id: 'origin-platform-4',
      stop_name: 'U Nollendorfplatz',
      location_type: 0,
      platform_code: '2 (U2)',
    };
    const destination: StopMatch = {
      stop_id: 'destination-platform-2',
      stop_name: 'S+U Alexanderplatz',
      location_type: 0,
      platform_code: '1 (S)',
    };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', {
      name: 'U Nollendorfplatz, platform 2 (U2), stop ID origin-platform-4',
    }));

    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', {
      name: 'S+U Alexanderplatz, platform 1 (S), stop ID destination-platform-2',
    }));

    expect(screen.getByText('Platform 2 (U2) · Stop ID origin-platform-4')).toBeTruthy();
    expect(screen.queryByRole('button', {
      name: 'U Nollendorfplatz, platform 2 (U2), stop ID origin-platform-4',
    })).toBeNull();
    expect(screen.getByText('Platform 1 (S) · Stop ID destination-platform-2')).toBeTruthy();
    expect(plannerClient.searchStops).toHaveBeenNthCalledWith(1, 'Nollendorfplatz');
    expect(plannerClient.searchStops).toHaveBeenNthCalledWith(2, 'Alexanderplatz');
  });

  it('submits selected stop IDs and manual date/time to journey planning', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    await waitFor(() => expect(plannerClient.planJourneys).toHaveBeenCalledWith({
      origin_stop_id: 'origin-4',
      destination_stop_id: 'destination-2',
      service_date: '2026-11-03',
      departure_after: '08:00:00',
      direct_limit: 5,
    }));
  });

  it('shows a disabled loading action while the planner responds', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    let resolveJourney!: (response: typeof directJourneyFixture) => void;
    plannerClient.planJourneys.mockReturnValueOnce(new Promise((resolve) => { resolveJourney = resolve; }));
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    const loadingButton = await screen.findByRole('button', { name: 'Searching schedules…' });
    expect(loadingButton.props.accessibilityState.disabled).toBe(true);
    resolveJourney(directJourneyFixture);
    expect(await screen.findByText('Direct scheduled journeys')).toBeTruthy();
  });

  it('requires both selected stops before sending a journey request', async () => {
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('Choose an origin and destination stop from the search results.')).toBeTruthy();
    expect(plannerClient.planJourneys).not.toHaveBeenCalled();
  });

  it('rejects a calendar-impossible service date before planning', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-02-30');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('Enter a real service date as YYYY-MM-DD.')).toBeTruthy();
    expect(plannerClient.planJourneys).not.toHaveBeenCalled();
  });

  it('rejects departure times outside GTFS clock bounds', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:60');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('Enter a valid departure time such as 08:00 or 26:10.')).toBeTruthy();
    expect(plannerClient.planJourneys).not.toHaveBeenCalled();
  });

  it('shows snapshot coverage errors distinctly from empty results', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    plannerClient.planJourneys.mockRejectedValueOnce(
      new PlannerApiError('service_date_out_of_coverage', 'Service date outside coverage.', 422),
    );
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-12-31');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('This date is outside the available schedule coverage.')).toBeTruthy();
    expect(screen.queryByText('No scheduled journeys found for this date.')).toBeNull();
    expect(screen.queryByText(/cancelled|service normal/i)).toBeNull();
  });

  it('shows an explicit unsupported-service state for frequency-based schedules', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    plannerClient.planJourneys.mockRejectedValueOnce(
      new PlannerApiError('unsupported_frequency_service', 'Unsupported service.', 422),
    );
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('This scheduled service type is not supported.')).toBeTruthy();
    expect(screen.queryByText('No scheduled journeys found for this date.')).toBeNull();
  });

  it('shows a missing-snapshot state separately from planner connectivity errors', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    plannerClient.planJourneys.mockRejectedValueOnce(
      new PlannerApiError('snapshot_unavailable', 'Snapshot unavailable.', 503),
    );
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('Schedule data is unavailable.')).toBeTruthy();
    expect(screen.queryByText('No scheduled journeys found for this date.')).toBeNull();
  });

  it('shows an unavailable state when journey planning cannot be reached', async () => {
    const origin: StopMatch = { stop_id: 'origin-4', stop_name: 'Nollendorfplatz', location_type: 0 };
    const destination: StopMatch = { stop_id: 'destination-2', stop_name: 'Alexanderplatz', location_type: 0 };
    plannerClient.searchStops
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [origin] })
      .mockResolvedValueOnce({ snapshot: directJourneyFixture.snapshot, matches: [destination] });
    plannerClient.planJourneys.mockRejectedValueOnce(new Error('connection refused'));
    render(<PlanJourneyScreen client={plannerClient} />);

    fireEvent.changeText(screen.getByLabelText('Origin stop name'), 'Nollendorfplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search origin stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID origin-4/ }));
    fireEvent.changeText(screen.getByLabelText('Destination stop name'), 'Alexanderplatz');
    fireEvent.press(screen.getByRole('button', { name: 'Search destination stops' }));
    fireEvent.press(await screen.findByRole('button', { name: /stop ID destination-2/ }));
    fireEvent.changeText(screen.getByLabelText('Service date (YYYY-MM-DD)'), '2026-11-03');
    fireEvent.changeText(screen.getByLabelText('Departure time (Europe/Berlin)'), '08:00');
    fireEvent.press(screen.getByRole('button', { name: 'Find scheduled journeys' }));

    expect(await screen.findByText('Journey search is unavailable. Try again.')).toBeTruthy();
    expect(screen.queryByText('No scheduled journeys found for this date.')).toBeNull();
  });
});
