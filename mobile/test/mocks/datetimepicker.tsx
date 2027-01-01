import React from 'react';
import { Pressable, Text } from 'react-native';

type Props = {
  value: Date;
  mode?: string;
  is24Hour?: boolean;
  onChange?: (event: { type: string }, date?: Date) => void;
};

/**
 * Jest stand-in for the native picker. Pressing it "sets" the time given by the
 * global `__mockPickedTime` ("HH:MM", device-local wall clock).
 */
export default function DateTimePicker({ value, mode, is24Hour, onChange }: Props) {
  return (
    <Pressable
      testID="mock-datetimepicker"
      accessibilityLabel={`mock picker ${mode} ${is24Hour ? '24h' : '12h'}`}
      onPress={() => {
        const picked = (globalThis as { __mockPickedTime?: string }).__mockPickedTime;
        const date = new Date(value);
        if (picked) {
          const [h, m] = picked.split(':').map(Number);
          date.setHours(h, m, 0, 0);
        }
        onChange?.({ type: 'set' }, date);
      }}
    >
      <Text>mock picker</Text>
    </Pressable>
  );
}
