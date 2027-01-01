import React, { useCallback, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { LiveStream, Programme } from '../api/types';
import { AppButton } from '../components/common';
import { strings } from '../i18n/strings';
import { useRouter } from '../navigation/Router';
import { canReplay, catchupRequest } from '../services/catchup';
import { useStore } from '../services/useStore';
import { useSession } from '../state/AppContext';
import { colors, fontSize, spacing } from '../theme';
import { formatClock, formatDay } from '../utils/text';

interface ProgrammeScreenProps {
  channel: LiveStream;
  programme: Programme;
  channels: LiveStream[];
}

// One programme in the guide: watch it, or record it.
export function ProgrammeScreen({ channel, programme, channels }: ProgrammeScreenProps) {
  const { dvr } = useSession();
  useStore(dvr);
  const { push } = useRouter();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(async (action: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : strings.errorGeneric);
    } finally {
      setBusy(false);
    }
  }, []);

  const channelId = Number(channel.stream_id);
  const now = Date.now() / 1000;
  const isOn = programme.start <= now && programme.end > now;
  const replayable = canReplay(channel, programme, now);
  const recording = dvr?.find(channelId, programme);
  const planned = !!dvr?.isPlanned(channelId, programme);
  const status = !planned
    ? null
    : recording?.status === 'recording'
      ? strings.programmeRecording
      : strings.programmePlanned;

  return (
    <ScrollView contentContainerStyle={styles.root}>
      <Text style={styles.meta}>{channel.name}</Text>
      <Text style={styles.title}>{programme.title}</Text>
      <Text style={styles.meta}>
        {formatDay(programme.start)} · {formatClock(programme.start)} – {formatClock(programme.end)}
      </Text>
      {programme.description ? <Text style={styles.description}>{programme.description}</Text> : null}
      {status ? <Text style={styles.status}>● {status}</Text> : null}
      <View style={styles.buttons}>
        {replayable ? (
          <AppButton
            label={strings.programmeReplay}
            variant="primary"
            hasTVPreferredFocus
            onPress={() => push({ name: 'player', request: catchupRequest(channel, programme) })}
          />
        ) : (
          <AppButton
            label={strings.channelWatch}
            variant={isOn ? 'primary' : 'tonal'}
            hasTVPreferredFocus
            onPress={() =>
              push({
                name: 'player',
                request: {
                  type: 'live',
                  streamId: channelId,
                  title: channel.name,
                  thumbnail: channel.stream_icon,
                  channels,
                },
              })
            }
          />
        )}
        {/* One button through every state, so it never loses the focus. */}
        {dvr && programme.end > now ? (
          <AppButton
            label={
              !planned
                ? strings.programmeRecord
                : recording?.status === 'recording'
                  ? strings.programmeStop
                  : strings.programmeCancel
            }
            onPress={() => {
              // Until the server lists it, there is nothing to cancel yet.
              if (busy || (planned && !recording)) return run(() => dvr.refresh());
              return run(() => (recording ? dvr.cancel(recording) : dvr.record(channelId, programme)));
            }}
          />
        ) : null}
        {dvr ? (
          <AppButton
            label={dvr.hasRuleFor(programme.title) ? strings.programmeSeriesSet : strings.programmeRecordSeries}
            onPress={() => {
              if (!busy && !dvr.hasRuleFor(programme.title)) run(() => dvr.recordSeries(programme.title));
            }}
          />
        ) : null}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  root: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingVertical: spacing.safeVertical,
  },
  title: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800' },
  meta: { color: colors.textSecondary, fontSize: fontSize.md },
  description: { color: colors.text, fontSize: fontSize.md, lineHeight: fontSize.md * 1.4 },
  status: { color: colors.error, fontSize: fontSize.md, fontWeight: '600' },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  error: { color: colors.error, fontSize: fontSize.sm },
});
