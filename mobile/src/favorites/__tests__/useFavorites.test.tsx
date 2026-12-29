import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, renderHook, waitFor } from '@testing-library/react-native';
import { addJourney, EMPTY_FAVORITES, FAVORITES_KEY, type Favorites, type JourneyDraft } from '../favorites';
import { useFavorites } from '../useFavorites';

const draft: JourneyDraft = {
  name: 'Casa → Trabalho',
  origin: { stationId: 'a', name: 'A' },
  destination: { stationId: 'b', name: 'B' },
  lines: [{ agencyId: null, mode: 'u_bahn', shortName: 'U2', directionId: null, headsign: null }],
  time: '08:00',
  days: [1],
};

const getItem = jest.mocked(AsyncStorage.getItem);
const setItem = jest.mocked(AsyncStorage.setItem);

const add = (name: string) => (current: Favorites) => addJourney(current, { ...draft, name });
const names = (favorites: Favorites | null) => favorites?.journeys.map((j) => j.name);
const stored = async () => JSON.parse((await AsyncStorage.getItem(FAVORITES_KEY)) ?? 'null') as Favorites | null;
const store = (text: string) => AsyncStorage.setItem(FAVORITES_KEY, text);

async function loaded() {
  const hook = renderHook(() => useFavorites());
  await waitFor(() => expect(hook.result.current.favorites).not.toBeNull());
  return hook;
}

beforeEach(async () => {
  await AsyncStorage.clear();
  jest.clearAllMocks();
});

describe('useFavorites', () => {
  it('is null while loading, then what is stored', async () => {
    await store(JSON.stringify(add('Stored')(EMPTY_FAVORITES)));
    const { result } = renderHook(() => useFavorites());
    expect(result.current.favorites).toBeNull();
    expect(result.current.failed).toBe(false);
    await waitFor(() => expect(names(result.current.favorites)).toEqual(['Stored']));
    expect(result.current.failed).toBe(false);
  });

  it('keeps the good items of damaged text', async () => {
    await store('{"version":1,"journeys":[7],"stations":["a",2]}');
    const { result } = await loaded();
    expect(result.current.favorites).toEqual({ ...EMPTY_FAVORITES, stations: ['a'] });
  });

  it('saves a change and keeps the same update function', async () => {
    const { result } = await loaded();
    const { update } = result.current;
    let saved = false;
    await act(async () => {
      saved = await update(add('New'));
    });
    expect(saved).toBe(true);
    expect(names(result.current.favorites)).toEqual(['New']);
    expect(await stored()).toEqual(result.current.favorites);
    expect(result.current.update).toBe(update);
  });

  it('writes nothing before the list is loaded, so the old list survives', async () => {
    const old = JSON.stringify(add('Old')(EMPTY_FAVORITES));
    await store(old);
    setItem.mockClear();
    let read!: (text: string) => void;
    getItem.mockReturnValueOnce(new Promise((resolve) => (read = resolve)));
    const { result } = renderHook(() => useFavorites());

    let early!: Promise<boolean>;
    await act(async () => {
      early = result.current.update(add('Early'));
      read(old);
    });

    expect(await early).toBe(false);
    expect(setItem).not.toHaveBeenCalled();
    expect(names(result.current.favorites)).toEqual(['Old']);
  });

  it('stays null and never writes when storage cannot be read', async () => {
    getItem.mockRejectedValueOnce(new Error('blocked'));
    const { result } = renderHook(() => useFavorites());
    // Let the failed read settle, so that update is not just called during loading.
    await act(async () => {});
    let saved = true;
    await act(async () => {
      saved = await result.current.update(add('New'));
    });
    expect(saved).toBe(false);
    expect(result.current.favorites).toBeNull();
    expect(result.current.failed).toBe(true);
    expect(setItem).not.toHaveBeenCalled();
  });

  it('keeps both of two changes made without waiting, written one after the other', async () => {
    const { result } = await loaded();
    let finishFirst!: () => void;
    setItem.mockImplementationOnce(() => new Promise<void>((resolve) => (finishFirst = resolve)));

    let both!: Promise<boolean[]>;
    await act(async () => {
      both = Promise.all([result.current.update(add('First')), result.current.update(add('Second'))]);
    });
    // The second write waits for the first, and the screen for the write.
    expect(setItem).toHaveBeenCalledTimes(1);
    expect(names(result.current.favorites)).toEqual([]);

    await act(async () => {
      finishFirst();
      expect(await both).toEqual([true, true]);
    });
    expect(names(result.current.favorites)).toEqual(['First', 'Second']);
    expect(names(await stored())).toEqual(['First', 'Second']);
  });

  it('reports a failed write, and the next change starts from what was really stored', async () => {
    const { result } = await loaded();
    await act(async () => {
      await result.current.update(add('Kept'));
    });
    const before = result.current.favorites;
    setItem.mockRejectedValueOnce(new Error('full'));

    let saved = true;
    await act(async () => {
      saved = await result.current.update(add('Lost'));
    });
    expect(saved).toBe(false);
    expect(result.current.favorites).toBe(before);

    await act(async () => {
      await result.current.update(add('Next'));
    });
    expect(names(result.current.favorites)).toEqual(['Kept', 'Next']);
    expect(names(await stored())).toEqual(['Kept', 'Next']);
  });

  it('lets an error of the change function through, and goes on saving', async () => {
    const { result } = await loaded();
    const broken = () => {
      throw new TypeError('bug in the change');
    };

    await act(async () => {
      const failed = result.current.update(broken);
      const next = result.current.update(add('After'));
      await expect(failed).rejects.toThrow('bug in the change');
      expect(await next).toBe(true);
    });
    expect(names(result.current.favorites)).toEqual(['After']);
    expect(setItem).toHaveBeenCalledTimes(1);
  });

  it('still stores a change that was waiting when the screen closed', async () => {
    const { result, unmount } = await loaded();
    const { update } = result.current;
    const saved = update(add('Late'));
    unmount();
    expect(await saved).toBe(true);
    expect(names(await stored())).toEqual(['Late']);
  });
});
