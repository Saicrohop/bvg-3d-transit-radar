import React, { useRef, useState } from 'react';
import { KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { lineLabel } from '../components/JourneyList';
import { TimeButton } from '../components/TimeButton';
import { useI18n } from '../i18n';
import { APP_BACKGROUND } from '../theme/modes';
import { NAME_LIMIT, type JourneyDraft } from './favorites';
import { NotSaved } from './NotSaved';
import { WEEKDAYS, weekdayName } from './weekdays';

export type JourneyFormProps = {
  /** Title and accessible name of the form. */
  label: string;
  draft: JourneyDraft;
  allowReturn: boolean;
  /** Stores the journey; false when it could not be saved, and then the form stays. */
  onSave(draft: JourneyDraft, withReturn: boolean): Promise<boolean>;
  onCancel(): void;
};

/** Saves a new journey or edits a saved one, on a screen of its own; storing it is up to the caller. */
export function JourneyForm({ label, draft, allowReturn, onSave, onCancel }: JourneyFormProps) {
  const { t, locale } = useI18n();
  const [name, setName] = useState(() => draft.name.slice(0, NAME_LIMIT));
  const [time, setTime] = useState(draft.time);
  const [days, setDays] = useState(draft.days);
  const [saving, setSaving] = useState(false);
  const [failures, setFailures] = useState(0);
  /** Set at once, so that a second tap before the next render does not save again. */
  const busy = useRef(false);

  const save = async (withReturn: boolean) => {
    if (busy.current || days.length === 0) return;
    busy.current = true;
    setSaving(true);
    // An empty name would make the saved journey unreadable.
    const kept = (name.trim() || draft.name).slice(0, NAME_LIMIT).trim();
    try {
      if (!(await onSave({ ...draft, name: kept, time, days }, withReturn))) setFailures((count) => count + 1);
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };

  const toggle = (day: number) =>
    setDays(days.includes(day) ? days.filter((other) => other !== day) : [...days, day].sort((a, b) => a - b));

  const action = (text: string, onPress: () => void, disabled: boolean, primary = false) => (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={text}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.action, primary && styles.primary, disabled && styles.disabled]}
    >
      <Text style={[styles.actionText, primary && styles.primaryText]}>{text}</Text>
    </Pressable>
  );

  return (
    <Modal
      animationType="slide"
      // The Android back button: it waits for a save that is running, so that a failure is seen.
      onRequestClose={() => {
        if (!busy.current) onCancel();
      }}
    >
      <KeyboardAvoidingView behavior="padding" style={styles.screen}>
        <ScrollView
          accessibilityLabel={label}
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          <Text accessibilityRole="header" style={styles.title}>{label}</Text>
          <Text style={styles.route}>{`${draft.origin.name} → ${draft.destination.name}`}</Text>
          <View>
            {draft.lines.map((line, index) => {
              const text = lineLabel(line.shortName, line.mode, t);
              return (
                <Text key={index} style={styles.line}>
                  {line.headsign ? `${text} → ${line.headsign}` : text}
                </Text>
              );
            })}
          </View>

          <Text style={styles.label}>{t('journeyName')}</Text>
          <TextInput
            accessibilityLabel={t('journeyName')}
            value={name}
            onChangeText={setName}
            maxLength={NAME_LIMIT}
            autoFocus
            autoCorrect={false}
            style={styles.input}
          />

          <Text style={styles.label}>{t('leaveAt')}</Text>
          <TimeButton label={t('leaveAt')} value={time} onChange={setTime} />

          <Text style={styles.label}>{t('travelDays')}</Text>
          <View style={styles.days}>
            {WEEKDAYS.map((day) => {
              const selected = days.includes(day);
              return (
                <Pressable
                  key={day}
                  accessibilityRole="button"
                  accessibilityLabel={weekdayName(day, 'long', locale)}
                  accessibilityState={{ selected }}
                  onPress={() => toggle(day)}
                  style={[styles.day, selected && styles.daySelected]}
                >
                  <Text style={[styles.actionText, selected && styles.primaryText]}>
                    {weekdayName(day, 'short', locale)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
          {days.length === 0 ? (
            <Text accessibilityLiveRegion="polite" style={styles.line}>{t('chooseDay')}</Text>
          ) : null}

          <NotSaved attempt={failures} />
          {action(t('save'), () => save(false), saving || days.length === 0, true)}
          {allowReturn ? action(t('saveWithReturn'), () => save(true), saving || days.length === 0) : null}
          {action(t('cancel'), onCancel, saving)}
        </ScrollView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: APP_BACKGROUND },
  content: { gap: 12, paddingHorizontal: 16, paddingTop: 24, paddingBottom: 24 },
  title: { color: '#F2F7F8', fontSize: 20, fontWeight: '700' },
  route: { color: '#F2F7F8', fontSize: 16, fontWeight: '600' },
  line: { color: '#C8D3D5', fontSize: 14, lineHeight: 20 },
  label: { color: '#A9B7BA', fontSize: 12 },
  input: {
    minHeight: 48,
    color: '#F2F7F8',
    fontSize: 17,
    paddingHorizontal: 12,
    borderRadius: 12,
    backgroundColor: '#0F2327',
  },
  days: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  day: {
    minHeight: 48,
    minWidth: 48,
    paddingHorizontal: 8,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#0F2327',
  },
  daySelected: { backgroundColor: '#6CB4FF' },
  action: {
    minHeight: 48,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 14,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#24383D',
  },
  primary: { backgroundColor: '#b8ff52' },
  actionText: { color: '#F2F7F8', fontSize: 15, fontWeight: '600', textAlign: 'center' },
  primaryText: { color: '#071316' },
  disabled: { opacity: 0.45 },
});
