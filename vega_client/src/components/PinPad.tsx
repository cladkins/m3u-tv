import React, { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { AppButton } from './common';
import { Focusable } from './Focusable';
import { strings } from '../i18n/strings';
import { isValidPin, MAX_PIN } from '../services/parentalControls';
import { colors, fontSize, s, spacing } from '../theme';

interface PinPadProps {
  title: string;
  message?: string | null;
  onSubmit: (pin: string) => void;
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '⌫', '0'];

// Digits to pick with the remote, so entering a PIN needs no keyboard.
export function PinPad({ title, message, onSubmit }: PinPadProps) {
  const [pin, setPin] = useState('');
  return (
    <View style={styles.root}>
      <Text style={styles.title}>{title}</Text>
      <Text style={styles.dots}>{'●'.repeat(pin.length) || ' '}</Text>
      <Text style={styles.message}>{message ?? ' '}</Text>
      <View style={styles.keys}>
        {KEYS.map((key) => (
          <Focusable
            key={key}
            hasTVPreferredFocus={key === '5'}
            onPress={() =>
              setPin((value) => (key === '⌫' ? value.slice(0, -1) : value.length < MAX_PIN ? value + key : value))
            }
            style={(focused) => [styles.key, focused && styles.keyFocused]}
          >
            <Text style={styles.keyText}>{key}</Text>
          </Focusable>
        ))}
      </View>
      <AppButton
        label={strings.parentalOk}
        variant="primary"
        disabled={!isValidPin(pin)}
        onPress={() => {
          setPin('');
          onSubmit(pin);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: spacing.md, backgroundColor: colors.background },
  title: { color: colors.text, fontSize: fontSize.xl, fontWeight: '700' },
  dots: { color: colors.primaryLight, fontSize: fontSize.xl, letterSpacing: s(12) },
  message: { color: colors.error, fontSize: fontSize.sm },
  keys: { flexDirection: 'row', flexWrap: 'wrap', width: s(420), gap: spacing.sm },
  key: {
    width: s(128),
    height: s(96),
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: s(16),
    backgroundColor: colors.card,
    borderWidth: s(3),
    borderColor: 'transparent',
  },
  keyFocused: { backgroundColor: colors.primary, borderColor: colors.primaryLight },
  keyText: { color: colors.text, fontSize: fontSize.lg, fontWeight: '600' },
});
