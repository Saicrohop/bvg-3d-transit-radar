import React, { useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import DateTimePicker from '@react-native-community/datetimepicker';
import { useI18n } from '../i18n';
import { addDays, berlinNow } from '../time/berlinTime';

export type DepartureChoice = { kind: 'now' } | { kind: 'at'; serviceDate: string; time: string };

export type DepartureChooserProps = {
  coverage: { min: string; max: string };
  value: DepartureChoice;
  onChange(value: DepartureChoice): void;
  now: Date;
};

const MAX_DAYS = 400;

type Day = { date: string; disabled: boolean };

/** Days from max(today, min) through max, plus one disabled day after max. */
function buildDays(today: string, coverage: { min: string; max: string }): Day[] {
  const start = today > coverage.min ? today : coverage.min;
  const days: Day[] = [];
  let date = start;
  for (let i = 0; i < MAX_DAYS; i += 1) {
    days.push({ date, disabled: date > coverage.max || date < coverage.min });
    if (date > coverage.max) break;
    date = addDays(date, 1);
  }
  return days;
}

/** Current Berlin time rounded up to the next multiple of 5 minutes, capped at 23:59. */
function roundedNow(now: Date): { serviceDate: string; time: string } {
  const { serviceDate, time } = berlinNow(now);
  const [h, m] = time.split(':').map(Number);
  const total = Math.ceil((h * 60 + m) / 5) * 5;
  if (total >= 24 * 60) return { serviceDate, time: '23:59' };
  const pad = (n: number) => String(n).padStart(2, '0');
  return { serviceDate, time: `${pad(Math.floor(total / 60))}:${pad(total % 60)}` };
}

function pickerDate(time: string): Date {
  const [h, m] = time.split(':').map(Number);
  return new Date(2000, 0, 1, h, m, 0, 0);
}

export function DepartureChooser({ coverage, value, onChange, now }: DepartureChooserProps) {
  const { t, locale } = useI18n();
  const [pickerOpen, setPickerOpen] = useState(false);
  const today = berlinNow(now).serviceDate;
  const tomorrow = addDays(today, 1);
  const days = useMemo(() => buildDays(today, coverage), [today, coverage]);

  const dayFormatter = useMemo(
    () => new Intl.DateTimeFormat(locale, { timeZone: 'Europe/Berlin', weekday: 'short', day: 'numeric', month: 'numeric' }),
    [locale],
  );
  const dayLabel = (date: string): string => {
    if (date === today) return t('today');
    if (date === tomorrow) return t('tomorrow');
    const [y, m, d] = date.split('-').map(Number);
    return dayFormatter.format(new Date(Date.UTC(y, m - 1, d, 12)));
  };

  const isNow = value.kind === 'now';

  const selectOtherTime = () => {
    if (!isNow) return;
    const rounded = roundedNow(now);
    const serviceDate = rounded.serviceDate < coverage.min ? coverage.min : rounded.serviceDate;
    onChange({ kind: 'at', serviceDate, time: rounded.time });
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.modes}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('now')}
          accessibilityState={{ selected: isNow }}
          onPress={() => onChange({ kind: 'now' })}
          style={[styles.pill, isNow && styles.pillActive]}
        >
          <Text style={[styles.pillText, isNow && styles.pillTextActive]}>{t('now')}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t('otherTime')}
          accessibilityState={{ selected: !isNow }}
          onPress={selectOtherTime}
          style={[styles.pill, !isNow && styles.pillActive]}
        >
          <Text style={[styles.pillText, !isNow && styles.pillTextActive]}>{t('otherTime')}</Text>
        </Pressable>
      </View>
      {value.kind === 'at' && (
        <>
          <FlatList
            horizontal
            data={days}
            extraData={value.serviceDate}
            keyExtractor={(day) => day.date}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.days}
            renderItem={({ item }) => {
              const selected = item.date === value.serviceDate;
              const label = dayLabel(item.date);
              return (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={label}
                  accessibilityState={{ selected, disabled: item.disabled }}
                  disabled={item.disabled}
                  onPress={() => onChange({ kind: 'at', serviceDate: item.date, time: value.time })}
                  style={[styles.day, selected && styles.pillActive, item.disabled && styles.dayDisabled]}
                >
                  <Text style={[styles.pillText, selected && styles.pillTextActive, item.disabled && styles.textDisabled]}>
                    {label}
                  </Text>
                </Pressable>
              );
            }}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${t('otherTime')} ${value.time}`}
            onPress={() => setPickerOpen(true)}
            style={styles.timeButton}
          >
            <Text style={styles.timeText}>{value.time}</Text>
          </Pressable>
          {pickerOpen && (
            <DateTimePicker
              value={pickerDate(value.time)}
              mode="time"
              is24Hour
              onChange={(event, date) => {
                setPickerOpen(false);
                if (event.type === 'set' && date) {
                  const pad = (n: number) => String(n).padStart(2, '0');
                  onChange({
                    kind: 'at',
                    serviceDate: value.serviceDate,
                    time: `${pad(date.getHours())}:${pad(date.getMinutes())}`,
                  });
                }
              }}
            />
          )}
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: 10 },
  modes: { flexDirection: 'row', gap: 8 },
  pill: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 16,
    borderRadius: 24,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  pillActive: { backgroundColor: '#6CB4FF' },
  pillText: { color: '#E6EDEE', fontSize: 15, fontWeight: '600' },
  pillTextActive: { color: '#071316' },
  days: { gap: 8 },
  day: {
    minHeight: 48,
    minWidth: 64,
    paddingHorizontal: 14,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  dayDisabled: { opacity: 0.4 },
  textDisabled: { color: '#8FA3A8' },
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
