import React from 'react';
import { render, screen } from '@testing-library/react-native';
import App from '../App.tsx';

describe('Expo application entry', () => {
  it('opens the manual planning shell without making an automatic network request', () => {
    const fetchSpy = jest.spyOn(globalThis, 'fetch');
    render(<App />);

    expect(screen.getByText('BERLIN PULSE')).toBeTruthy();
    expect(screen.getByText('Plan your journey')).toBeTruthy();
    expect(fetchSpy).not.toHaveBeenCalled();

    fetchSpy.mockRestore();
  });
});
