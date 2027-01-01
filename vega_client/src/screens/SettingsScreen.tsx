import React, { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppButton, SectionTitle } from '../components/common';
import { Focusable } from '../components/Focusable';
import { strings } from '../i18n/strings';
import { useRouter } from '../navigation/Router';
import { parentalControls } from '../services/parentalControls';
import { playlistName } from '../services/playlists';
import { Preferences, updatePreferences, usePreferences } from '../services/preferences';
import { isPersistent, storageError } from '../services/storage';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';

const APP_VERSION: string = require('../../package.json').version;

function formatExpiry(value: unknown): string | undefined {
  const n = Number(value);
  if (!value || !Number.isFinite(n) || n <= 0) return undefined;
  return new Date(n * 1000).toLocaleDateString();
}

export function SettingsScreen() {
  const { client, auth } = useSession();
  const {
    viewers,
    activeViewer,
    selectViewer,
    refreshCatalog,
    playlists,
    activePlaylistId,
    switchPlaylist,
    removePlaylist,
  } = useApp();
  const { push } = useRouter();
  const [switching, setSwitching] = useState(false);
  const preferences = usePreferences();
  const [message, setMessage] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const rows: Array<[string, string | undefined]> = [
    [strings.settingsServer, client.credentials.server],
    [strings.settingsUser, client.credentials.username],
    [strings.settingsVersion, auth.m3u_editor?.version],
    [strings.settingsExpires, formatExpiry(auth.user_info?.exp_date)],
  ];

  return (
    <ScrollView contentContainerStyle={styles.content}>
      <Text style={styles.heading}>{strings.navSettings}</Text>

      <View style={styles.section}>
        <SectionTitle title={strings.settingsConnection} />
        {rows
          .filter(([, value]) => !!value)
          .map(([label, value]) => (
            <View key={label} style={styles.row}>
              <Text style={styles.label}>{label}</Text>
              <Text style={styles.value}>{value}</Text>
            </View>
          ))}
        <View style={styles.buttons}>
          <AppButton
            label={strings.settingsRefresh}
            hasTVPreferredFocus
            disabled={refreshing}
            onPress={async () => {
              setRefreshing(true);
              try {
                await refreshCatalog();
                setMessage(strings.settingsRefreshed);
              } catch (e) {
                setMessage(e instanceof Error ? e.message : strings.errorGeneric);
              } finally {
                setRefreshing(false);
              }
            }}
          />
          <AppButton
            label={playlists.length > 1 ? strings.settingsPlaylistRemove : strings.settingsSignOut}
            onPress={() => activePlaylistId && removePlaylist(activePlaylistId)}
          />
        </View>
        {message ? <Text style={styles.message}>{message}</Text> : null}
      </View>

      <View style={styles.section}>
        <SectionTitle title={strings.settingsPlaylists} />
        <View style={styles.viewers}>
          {playlists.map((playlist) => {
            const active = playlist.id === activePlaylistId;
            return (
              <Focusable
                key={playlist.id}
                disabled={switching}
                onPress={async () => {
                  if (active) return;
                  setSwitching(true);
                  setMessage(strings.settingsPlaylistConnecting);
                  try {
                    await switchPlaylist(playlist.id);
                  } catch (e) {
                    setMessage(e instanceof Error ? e.message : strings.errorGeneric);
                    setSwitching(false);
                  }
                }}
                style={(focused) => [styles.viewer, active && styles.viewerActive, focused && styles.viewerFocused]}
              >
                <Text style={styles.viewerName}>{playlistName(playlist, playlists)}</Text>
              </Focusable>
            );
          })}
          <AppButton label={strings.settingsPlaylistAdd} onPress={() => push({ name: 'addPlaylist' })} />
        </View>
      </View>

      <View style={styles.section}>
        <SectionTitle title={strings.settingsParental} />
        <View style={styles.viewers}>
          <AppButton
            label={parentalControls.hasPin ? strings.settingsParentalManage : strings.settingsParentalSetUp}
            onPress={() => push({ name: 'parental' })}
          />
          {parentalControls.enabled ? (
            parentalControls.isLocked ? (
              <AppButton label={strings.settingsParentalUnlock} onPress={() => push({ name: 'unlock' })} />
            ) : (
              <AppButton label={strings.settingsParentalLock} onPress={() => parentalControls.lock()} />
            )
          ) : null}
        </View>
      </View>

      {viewers.length > 1 ? (
        <View style={styles.section}>
          <SectionTitle title={strings.settingsViewer} />
          <Text style={styles.label}>{strings.settingsViewerHint}</Text>
          <View style={styles.viewers}>
            {viewers.map((viewer) => {
              const active = viewer.ulid === activeViewer?.ulid;
              return (
                <Focusable
                  key={viewer.ulid}
                  onPress={() => selectViewer(viewer)}
                  style={(focused) => [styles.viewer, active && styles.viewerActive, focused && styles.viewerFocused]}
                >
                  <Text style={styles.viewerName}>{viewer.name}</Text>
                </Focusable>
              );
            })}
          </View>
        </View>
      ) : null}

      <View style={styles.section}>
        <SectionTitle title={strings.settingsAppearance} />
        <Choice
          label={strings.settingsBrowseLayout}
          value={preferences.browseLayout}
          options={[
            ['list', strings.settingsBrowseLayoutList],
            ['rows', strings.settingsBrowseLayoutRows],
          ]}
          onSelect={(browseLayout) => updatePreferences({ browseLayout })}
        />
        <Choice
          label={strings.settingsPosterSize}
          value={preferences.posterSize}
          options={[
            ['large', strings.settingsPosterSizeLarge],
            ['normal', strings.settingsPosterSizeNormal],
            ['compact', strings.settingsPosterSizeCompact],
          ]}
          onSelect={(posterSize) => updatePreferences({ posterSize })}
        />
      </View>

      <View style={styles.section}>
        <SectionTitle title={strings.settingsPlayback} />
        <Choice
          label={strings.settingsAutoplayNext}
          value={preferences.autoplayNext}
          options={[
            [true, strings.settingsOn],
            [false, strings.settingsOff],
          ]}
          onSelect={(autoplayNext) => updatePreferences({ autoplayNext })}
        />
      </View>

      <View style={styles.section}>
        <SectionTitle title={strings.settingsAbout} />
        <View style={styles.row}>
          <Text style={styles.label}>{strings.settingsAppVersion}</Text>
          <Text style={styles.value}>{APP_VERSION}</Text>
        </View>
        <View style={styles.row}>
          <Text style={styles.label}>{strings.settingsStorage}</Text>
          <Text style={styles.value}>{isPersistent() ? strings.settingsStorageOn : strings.settingsStorageOff}</Text>
        </View>
        {storageError() ? (
          <View style={styles.row}>
            <Text style={styles.label} />
            <Text style={styles.value}>{storageError()}</Text>
          </View>
        ) : null}
      </View>
    </ScrollView>
  );
}

interface ChoiceProps<T extends Preferences[keyof Preferences]> {
  label: string;
  value: T;
  options: Array<[T, string]>;
  onSelect: (value: T) => void;
}

function Choice<T extends Preferences[keyof Preferences]>({ label, value, options, onSelect }: ChoiceProps<T>) {
  return (
    <View style={styles.choice}>
      <Text style={styles.label}>{label}</Text>
      <View style={styles.choices}>
        {options.map(([option, name]) => (
          <Focusable
            key={String(option)}
            onPress={() => onSelect(option)}
            style={(focused) => [styles.viewer, option === value && styles.viewerActive, focused && styles.viewerFocused]}
          >
            <Text style={styles.viewerName}>{name}</Text>
          </Focusable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, paddingTop: spacing.safeVertical, paddingBottom: s(80) },
  heading: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800', marginBottom: spacing.lg },
  section: {
    backgroundColor: colors.backgroundElevated,
    borderRadius: s(18),
    padding: spacing.lg,
    marginBottom: spacing.lg,
    gap: spacing.sm,
  },
  row: { flexDirection: 'row', gap: spacing.lg },
  label: { color: colors.textSecondary, fontSize: fontSize.sm, minWidth: s(320) },
  value: { color: colors.text, fontSize: fontSize.sm, flex: 1 },
  buttons: { flexDirection: 'row', gap: spacing.md, marginTop: spacing.md },
  message: { color: colors.textSecondary, fontSize: fontSize.sm },
  choice: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  choices: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, flex: 1 },
  viewers: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.sm },
  viewer: {
    paddingHorizontal: s(28),
    paddingVertical: s(14),
    borderRadius: s(50),
    backgroundColor: colors.card,
    borderWidth: s(2),
    borderColor: 'transparent',
  },
  viewerActive: { backgroundColor: colors.focusTint, borderColor: colors.primary },
  viewerFocused: { backgroundColor: colors.primary, borderColor: colors.primaryLight },
  viewerName: { color: colors.text, fontSize: fontSize.sm },
});
