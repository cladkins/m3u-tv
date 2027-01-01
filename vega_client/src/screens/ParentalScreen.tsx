import React, { useState, useSyncExternalStore } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { AppButton } from '../components/common';
import { Focusable } from '../components/Focusable';
import { PinPad } from '../components/PinPad';
import { strings } from '../i18n/strings';
import { useRouter } from '../navigation/Router';
import { CatalogKind, looksLikeAdultCategory, parentalControls } from '../services/parentalControls';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';

const KINDS: Array<[CatalogKind, string]> = [
  ['live', strings.navLive],
  ['vod', strings.navMovies],
  ['series', strings.navSeries],
];

// Asks for the PIN until it is right.
function PinGate({ onAccepted }: { onAccepted: () => void }) {
  const [message, setMessage] = useState<string | null>(null);
  return (
    <PinPad
      title={strings.parentalEnter}
      message={message}
      onSubmit={(pin) => {
        const result = parentalControls.attemptPin(pin);
        if (result === 'accepted') onAccepted();
        else if (result === 'rejected') setMessage(strings.parentalWrong);
        else setMessage(strings.parentalLockedOut(Math.ceil(parentalControls.lockoutRemaining() / 60_000)));
      }}
    />
  );
}

export function UnlockScreen() {
  const { pop } = useRouter();
  return (
    <PinGate
      onAccepted={() => {
        parentalControls.unlock();
        pop();
      }}
    />
  );
}

function NewPin({ onDone }: { onDone: () => void }) {
  const [first, setFirst] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  return (
    <PinPad
      key={first === null ? 'first' : 'second'}
      title={first === null ? strings.parentalNew : strings.parentalRepeat}
      message={message}
      onSubmit={(pin) => {
        if (first === null) {
          setMessage(null);
          setFirst(pin);
        } else if (pin === first) {
          parentalControls.setPin(pin);
          onDone();
        } else {
          setMessage(strings.parentalMismatch);
          setFirst(null);
        }
      }}
    />
  );
}

export function ParentalScreen() {
  useSyncExternalStore(parentalControls.subscribe, parentalControls.getVersion);
  const { playlistId } = useSession();
  const { allCategories } = useApp();
  const [accepted, setAccepted] = useState(!parentalControls.hasPin);
  const [choosingPin, setChoosingPin] = useState(!parentalControls.hasPin);
  const [kind, setKind] = useState<CatalogKind>('live');

  if (!accepted) return <PinGate onAccepted={() => setAccepted(true)} />;
  if (choosingPin) {
    return (
      <NewPin
        onDone={() => {
          // Setting the first PIN is turning it on.
          if (!parentalControls.enabled) parentalControls.setEnabled(true);
          setChoosingPin(false);
        }}
      />
    );
  }

  const toggle = (label: string, value: boolean, onPress: () => void, preferred = false) => (
    <Focusable
      onPress={onPress}
      hasTVPreferredFocus={preferred}
      style={(focused) => [styles.row, focused && styles.rowFocused]}
    >
      <Text style={styles.rowText}>{label}</Text>
      <Text style={styles.rowValue}>{value ? strings.settingsOn : strings.settingsOff}</Text>
    </Focusable>
  );

  return (
    <View style={styles.root}>
      <Text style={styles.title}>{strings.settingsParental}</Text>
      <Text style={styles.explain}>{strings.parentalExplain}</Text>
      {toggle(
        strings.parentalEnabled,
        parentalControls.enabled,
        () => parentalControls.setEnabled(!parentalControls.enabled),
        true,
      )}
      {toggle(strings.parentalAdult, parentalControls.locksAdultCategories, () =>
        parentalControls.setLocksAdultCategories(!parentalControls.locksAdultCategories),
      )}
      <View style={styles.tabs}>
        {KINDS.map(([value, label]) => (
          <Focusable
            key={value}
            onPress={() => setKind(value)}
            style={(focused) => [styles.tab, value === kind && styles.tabActive, focused && styles.rowFocused]}
          >
            <Text style={styles.rowText}>{label}</Text>
          </Focusable>
        ))}
        <AppButton label={strings.parentalChangePin} onPress={() => setChoosingPin(true)} />
      </View>
      <FlatList
        data={allCategories[kind]}
        extraData={parentalControls.getVersion()}
        keyExtractor={(c) => `${kind}:${c.category_id}`}
        initialNumToRender={10}
        windowSize={5}
        renderItem={({ item }) => {
          const id = String(item.category_id);
          const byName = parentalControls.locksAdultCategories && looksLikeAdultCategory(item.category_name);
          const chosen = parentalControls.isManuallyLocked(playlistId, kind, id);
          return (
            <Focusable
              onPress={() => parentalControls.setCategoryLocked(playlistId, kind, id, !chosen)}
              style={(focused) => [styles.row, focused && styles.rowFocused]}
            >
              <Text style={styles.rowText} numberOfLines={1}>
                {item.category_name}
              </Text>
              <Text style={styles.rowValue}>
                {chosen ? strings.parentalLocked : byName ? strings.parentalAutomatic : ''}
              </Text>
            </Focusable>
          );
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingTop: spacing.safeVertical,
    gap: spacing.sm,
  },
  title: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800' },
  explain: { color: colors.textSecondary, fontSize: fontSize.sm, marginBottom: spacing.sm },
  tabs: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginVertical: spacing.sm },
  tab: {
    paddingHorizontal: s(28),
    paddingVertical: s(14),
    borderRadius: s(50),
    backgroundColor: colors.card,
    borderWidth: s(2),
    borderColor: 'transparent',
  },
  tabActive: { backgroundColor: colors.focusTint, borderColor: colors.primary },
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: spacing.lg,
    paddingHorizontal: spacing.md,
    paddingVertical: s(16),
    marginBottom: spacing.xs,
    borderRadius: s(12),
    backgroundColor: colors.card,
    borderWidth: s(2),
    borderColor: 'transparent',
  },
  rowFocused: { backgroundColor: colors.primary, borderColor: colors.primaryLight },
  rowText: { color: colors.text, fontSize: fontSize.sm, flexShrink: 1 },
  rowValue: { color: colors.textSecondary, fontSize: fontSize.sm },
});
