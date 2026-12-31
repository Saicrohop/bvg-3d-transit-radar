import React, { useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';

export type TimeButtonProps = {
  /** HH:MM, a wall-clock time. */
  value: string;
  onChange(time: string): void;
  /** What the time is for; read out before it. */
  label: string;
};

function pickerDate(time: string): Date {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m, 0, 0);
}

/** Shows a time and opens the native picker to change it. */
export function TimeButton({ value, onChange, label }: TimeButtonProps) {
  const [pickerOpen, setPickerOpen] = useState(false);
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`${label} ${value}`}
        onPress={() => setPickerOpen(true)}
        style={styles.timeButton}
      >
        <Text style={styles.timeText}>{value}</Text>
      </Pressable>
      {pickerOpen && (
        <DateTimePicker
          value={pickerDate(value)}
          mode="time"
          is24Hour
          onChange={(event, date) => {
            setPickerOpen(false);
            if (event.type === 'set' && date) {
              const pad = (n: number) => String(n).padStart(2, '0');
              onChange(`${pad(date.getHours())}:${pad(date.getMinutes())}`);
            }
          }}
        />
      )}
    </>
  );
}

const styles = StyleSheet.create({
  timeButton: {
    minHeight: 48,
    alignSelf: 'flex-start',
    paddingHorizontal: 20,
    borderRadius: 12,
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  timeText: { color: '#F2F7F8', fontSize: 22, fontWeight: '700' },
});
