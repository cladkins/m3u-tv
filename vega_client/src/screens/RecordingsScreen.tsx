import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { FlatList, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { DvrRecording, SeriesRule } from '../api/dvr';
import { Progress } from '../api/types';
import { CategoryBar, CategoryOption } from '../components/CategoryBar';
import { AppButton, EmptyState, Loading } from '../components/common';
import { Focusable } from '../components/Focusable';
import { strings } from '../i18n/strings';
import { useRouter, useScreenActive } from '../navigation/Router';
import { DvrStore, formatBytes, recordingRequest } from '../services/dvr';
import { useStore } from '../services/useStore';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';
import { formatClock, formatDay, formatDuration } from '../utils/text';

const REFRESH_MS = 30_000;
const RESUME_MIN_SECONDS = 30;

const TABS: CategoryOption[] = [
  { id: 'ready', name: strings.recordingsReady },
  { id: 'planned', name: strings.recordingsPlanned },
  { id: 'rules', name: strings.recordingsRules },
];
const EMPTY: Record<string, string> = {
  ready: strings.recordingsNone,
  planned: strings.recordingsNonePlanned,
  rules: strings.recordingsNoRules,
};

function useDvr(): DvrStore {
  const { dvr } = useSession();
  if (!dvr) throw new Error('DVR is not offered');
  useStore(dvr);
  return dvr;
}

const isPlanned = (r: DvrRecording) => r.status === 'scheduled';

function describe(recording: DvrRecording): string {
  return [
    recording.season && recording.episode
      ? strings.detailsEpisodeShort(recording.season, recording.episode)
      : undefined,
    recording.channelName,
    recording.start ? `${formatDay(recording.start)} ${formatClock(recording.start)}` : undefined,
    recording.seconds ? formatDuration(recording.seconds) : undefined,
    recording.bytes ? formatBytes(recording.bytes) : undefined,
  ]
    .filter(Boolean)
    .join(' · ');
}

export function RecordingsScreen() {
  const dvr = useDvr();
  const { catalog, hidden } = useSession();
  const { push } = useRouter();
  const active = useScreenActive();
  const [tab, setTab] = useState('ready');

  useEffect(() => {
    if (!active) return undefined;
    dvr.refresh();
    const interval = setInterval(() => dvr.refresh(), REFRESH_MS);
    return () => clearInterval(interval);
  }, [dvr, active]);

  // Recordings from a locked category are as hidden as its channels. Until it
  // is known which those are, nothing is shown.
  const nothingHidden = hidden.live.size === 0;
  const [hiddenChannels, setHiddenChannels] = useState<Set<number> | null>(null);
  useEffect(() => {
    let cancelled = false;
    setHiddenChannels(null);
    if (!nothingHidden) {
      catalog
        .hiddenChannelIds()
        .then((ids) => {
          if (!cancelled) setHiddenChannels(ids);
        })
        .catch(() => undefined);
    }
    return () => {
      cancelled = true;
    };
  }, [catalog, nothingHidden]);

  const recordings = useMemo(() => {
    if (!nothingHidden && !hiddenChannels) return [];
    const visible = dvr.recordings.filter((r) => nothingHidden || !r.channelId || !hiddenChannels?.has(r.channelId));
    const planned = visible.filter(isPlanned).sort((a, b) => (a.start ?? 0) - (b.start ?? 0));
    const ready = visible.filter((r) => !isPlanned(r)).sort((a, b) => (b.start ?? 0) - (a.start ?? 0));
    return tab === 'planned' ? planned : ready;
  }, [dvr.recordings, nothingHidden, hiddenChannels, tab]);

  const rows: Array<DvrRecording | SeriesRule> = tab === 'rules' ? dvr.rules : recordings;

  const renderItem = useCallback(
    ({ item, index }: { item: DvrRecording | SeriesRule; index: number }) => {
      const isRule = !('uuid' in item);
      const status = isRule ? '' : strings.recordingStatus[item.status];
      return (
        <Focusable
          hasTVPreferredFocus={index === 0}
          onPress={() => push(isRule ? { name: 'rule', rule: item } : { name: 'recording', recording: item })}
          style={(focused) => [styles.row, focused && styles.rowFocused]}
        >
          {isRule ? null : (
            <View style={styles.imageBox}>
              {item.image ? <Image source={{ uri: item.image }} style={styles.image} resizeMode="contain" /> : null}
            </View>
          )}
          <View style={styles.text}>
            <Text style={styles.name} numberOfLines={1}>
              {isRule || !item.subtitle ? item.title : `${item.title}: ${item.subtitle}`}
            </Text>
            <Text style={styles.detail} numberOfLines={1}>
              {isRule
                ? `${item.channelName ?? strings.recordingsAnyChannel} · ${strings.recordingsRuleCount(item.recordings)}`
                : describe(item)}
            </Text>
          </View>
          {status ? <Text style={styles.status}>{status}</Text> : null}
        </Focusable>
      );
    },
    [push],
  );

  const { storage } = dvr;
  return (
    <View style={styles.root}>
      <CategoryBar options={TABS} selectedId={tab} onSelect={setTab} />
      {storage ? (
        <Text style={styles.storage}>
          {strings.recordingsStorage(
            formatBytes(storage.usedBytes),
            storage.quotaBytes ? formatBytes(storage.quotaBytes) : undefined,
          )}
        </Text>
      ) : null}
      {!dvr.loaded ? (
        dvr.error ? (
          <EmptyState message={dvr.error} onRetry={() => dvr.refresh()} />
        ) : (
          <Loading />
        )
      ) : rows.length === 0 ? (
        <EmptyState message={EMPTY[tab]} />
      ) : (
        <FlatList
          key={tab}
          data={rows}
          keyExtractor={(item) => ('uuid' in item ? item.uuid : String(item.id))}
          renderItem={renderItem}
          initialNumToRender={8}
          windowSize={5}
          contentContainerStyle={styles.list}
          showsVerticalScrollIndicator={false}
        />
      )}
    </View>
  );
}

export function RecordingScreen({ recording: opened }: { recording: DvrRecording }) {
  const dvr = useDvr();
  const { client } = useSession();
  const { activeViewer, progressSaved } = useApp();
  const { push, pop } = useRouter();
  const active = useScreenActive();
  const recording = dvr.recordings.find((r) => r.uuid === opened.uuid) ?? opened;
  const [progress, setProgress] = useState<Progress | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!active || !activeViewer || !recording.id) return undefined;
    const { id } = recording;
    let cancelled = false;
    progressSaved()
      .then(() => client.getProgress(activeViewer.ulid, 'dvr_recording', id))
      .then((value) => {
        if (!cancelled) setProgress(value);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [active, activeViewer, client, progressSaved, recording.id]);

  const run = async (action: () => Promise<void>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(e instanceof Error ? e.message : strings.errorGeneric);
    } finally {
      setBusy(false);
    }
  };

  // Looked up again first: since the list was loaded, a recording may have
  // grown, or become a file at another address.
  const play = (from: number) =>
    run(async () => {
      const latest = (await client.getRecording(recording.uuid).catch(() => null)) ?? recording;
      const request = recordingRequest(latest, from);
      if (request) push({ name: 'player', request });
    });

  const resumeAt =
    progress && !progress.completed && progress.position_seconds > RESUME_MIN_SECONDS ? progress.position_seconds : 0;
  const playable = !!recording.url;
  const running = recording.status === 'recording';

  if (confirming) {
    return (
      <Confirm
        question={strings.recordingDeleteConfirm}
        action={strings.recordingDelete}
        error={error}
        onCancel={() => setConfirming(false)}
        onConfirm={() =>
          run(async () => {
            await dvr.remove(recording);
            pop();
          })
        }
      />
    );
  }
  return (
    <ScrollView contentContainerStyle={styles.page}>
      <Text style={styles.title}>{recording.title}</Text>
      {recording.subtitle ? <Text style={styles.subtitle}>{recording.subtitle}</Text> : null}
      <Text style={styles.detail}>{describe(recording)}</Text>
      {strings.recordingStatus[recording.status] ? (
        <Text style={styles.status}>{strings.recordingStatus[recording.status]}</Text>
      ) : null}
      <View style={styles.buttons}>
        {playable && resumeAt > 0 ? (
          <AppButton label={strings.resume} variant="primary" hasTVPreferredFocus onPress={() => play(resumeAt)} />
        ) : null}
        {playable ? (
          <AppButton
            key="start"
            label={resumeAt > 0 || running ? strings.recordingFromStart : strings.play}
            variant={resumeAt > 0 ? 'tonal' : 'primary'}
            hasTVPreferredFocus={resumeAt === 0}
            onPress={() => play(0)}
          />
        ) : null}
        {running || recording.status === 'scheduled' ? (
          <AppButton
            label={running ? strings.programmeStop : strings.programmeCancel}
            hasTVPreferredFocus={!playable}
            onPress={() =>
              run(async () => {
                await dvr.cancel(recording);
                pop();
              })
            }
          />
        ) : (
          <AppButton
            label={strings.recordingDelete}
            hasTVPreferredFocus={!playable}
            onPress={() => setConfirming(true)}
          />
        )}
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </ScrollView>
  );
}

export function RuleScreen({ rule }: { rule: SeriesRule }) {
  const dvr = useDvr();
  const { pop } = useRouter();
  const [error, setError] = useState<string | null>(null);
  return (
    <Confirm
      title={rule.title}
      question={strings.ruleDeleteConfirm(rule.recordings)}
      action={strings.ruleDelete}
      error={error}
      onCancel={pop}
      onConfirm={async () => {
        try {
          await dvr.removeRule(rule);
          pop();
        } catch (e) {
          setError(e instanceof Error ? e.message : strings.errorGeneric);
        }
      }}
    />
  );
}

interface ConfirmProps {
  title?: string;
  question: string;
  action: string;
  error: string | null;
  onConfirm: () => void;
  onCancel: () => void;
}

// Starts on the safe answer.
function Confirm({ title, question, action, error, onConfirm, onCancel }: ConfirmProps) {
  return (
    <View style={styles.page}>
      {title ? <Text style={styles.title}>{title}</Text> : null}
      <Text style={styles.subtitle}>{question}</Text>
      <View style={styles.buttons}>
        <AppButton label={strings.recordingKeep} hasTVPreferredFocus onPress={onCancel} />
        <AppButton label={action} onPress={onConfirm} />
      </View>
      {error ? <Text style={styles.error}>{error}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, paddingTop: spacing.md },
  storage: { color: colors.textTertiary, fontSize: fontSize.xs, paddingHorizontal: spacing.lg, marginBottom: spacing.sm },
  list: { paddingHorizontal: spacing.lg, paddingBottom: s(80) },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    minHeight: s(104),
    paddingHorizontal: spacing.md,
    paddingVertical: s(10),
    marginBottom: s(10),
    backgroundColor: colors.card,
    borderRadius: s(14),
    borderWidth: s(3),
    borderColor: 'transparent',
  },
  rowFocused: { borderColor: colors.primary, backgroundColor: colors.cardElevated },
  imageBox: { width: s(110), height: s(80), borderRadius: s(8), overflow: 'hidden', backgroundColor: colors.backgroundElevated },
  image: { width: '100%', height: '100%' },
  text: { flex: 1, gap: s(4) },
  name: { color: colors.text, fontSize: fontSize.md, fontWeight: '600' },
  detail: { color: colors.textSecondary, fontSize: fontSize.sm },
  status: { color: colors.primaryLight, fontSize: fontSize.sm, fontWeight: '600' },
  page: {
    flexGrow: 1,
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.safeHorizontal,
    paddingVertical: spacing.safeVertical,
  },
  title: { color: colors.text, fontSize: fontSize.xxl, fontWeight: '800' },
  subtitle: { color: colors.text, fontSize: fontSize.lg },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.md },
  error: { color: colors.error, fontSize: fontSize.sm },
});
