import React, { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, ScrollView, StyleSheet, Text, View } from 'react-native';
import { HWEvent, useTVEventHandler } from '@amazon-devices/react-native-kepler';
import { KeplerCaptionsView, KeplerVideoSurfaceView } from '@amazon-devices/react-native-w3cmedia';
import { PlayRequest } from '../api/types';
import { AppButton, ProgressBar } from '../components/common';
import { strings } from '../i18n/strings';
import { useBackInterceptor, useRouter } from '../navigation/Router';
import { preferredTrack, TrackOption } from '../player/tracks';
import { Focusable } from '../components/Focusable';
import { catchupSeek } from '../services/catchup';
import { parentalControls } from '../services/parentalControls';
import { EpisodeRef, episodeRequest, nextEpisode } from '../player/episodes';
import { ProgressReporter } from '../player/progress';
import { VideoEngine } from '../player/VideoEngine';
import { NowNext } from '../services/epg';
import { getPreferences, updatePreferences } from '../services/preferences';
import { useApp, useSession } from '../state/AppContext';
import { colors, fontSize, s, spacing } from '../theme';
import { formatClock, formatDuration } from '../utils/text';

const OVERLAY_TIMEOUT_MS = 6000;
const LOAD_TIMEOUT_MS = 20000;
const PROGRESS_INTERVAL_MS = 10000;
const SEEK_STEP = 10;
const SKIP_STEP = 30;
const UP_NEXT_SECONDS = 10;
// Catch-up seeks by asking for the stream again, so presses are gathered first.
const CATCHUP_STEP = 60;
const CATCHUP_SKIP = 300;
const CATCHUP_SEEK_DELAY_MS = 800;

export function PlayerScreen({ request }: { request: PlayRequest }) {
  const { client, catalog, epg } = useSession();
  const { reportProgress } = useApp();
  const { pop, replaceTop } = useRouter();
  const isLive = request.type === 'live';
  const { catchup } = request;
  const catchupLength = catchup ? catchup.end - catchup.start : 0;

  const engineRef = useRef<VideoEngine | null>(null);
  // The surface outlives engines (a retry builds a new one), so its handles
  // are kept here and handed to each engine as it starts.
  const surfaceHandle = useRef<string | null>(null);
  const captionHandle = useRef<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  const [position, setPosition] = useState(request.startPosition ?? 0);
  const [duration, setDuration] = useState(catchupLength || (request.length ?? 0));
  const [overlay, setOverlay] = useState(true);
  const [nowNext, setNowNext] = useState<NowNext | null>(null);
  const [attempt, setAttempt] = useState(0);
  // How far into the programme the current catch-up stream starts.
  const [catchupOffset, setCatchupOffset] = useState(0);
  const catchupTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tracks, setTracks] = useState<{ audio: TrackOption[]; subtitles: TrackOption[] }>({ audio: [], subtitles: [] });
  const [choosingTracks, setChoosingTracks] = useState(false);
  const [upNext, setUpNext] = useState<EpisodeRef | null>(null);
  const pausedRef = useRef(false);
  const sendProgress = useRef<() => void>(() => undefined);
  const overlayRef = useRef(overlay);
  overlayRef.current = overlay;
  const hideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const positionRef = useRef(position);
  // The stop sent for this player's last stream. A retry or a catch-up seek
  // asks for the same one again, which a late stop would end.
  const stopping = useRef<Promise<void>>(Promise.resolve());
  const durationRef = useRef(catchupLength || (request.length ?? 0));

  const clearHideTimer = useCallback(() => {
    if (hideTimer.current !== null) clearTimeout(hideTimer.current);
    hideTimer.current = null;
  }, []);

  const showOverlay = useCallback(() => {
    setOverlay(true);
    clearHideTimer();
    hideTimer.current = setTimeout(() => setOverlay(false), OVERLAY_TIMEOUT_MS);
  }, [clearHideTimer]);

  useEffect(() => {
    showOverlay();
    return clearHideTimer;
  }, [showOverlay, clearHideTimer]);

  const findNextEpisode = useCallback(async () => {
    if (request.type !== 'episode' || !request.seriesId || !getPreferences().autoplayNext) return null;
    try {
      return nextEpisode(await catalog.seriesInfo(request.seriesId), request.streamId);
    } catch {
      return null;
    }
  }, [catalog, request]);

  const playNext = useCallback(
    (next: EpisodeRef) =>
      replaceTop({
        name: 'player',
        request: episodeRequest(next, {
          id: request.seriesId as number,
          name: request.seriesName ?? '',
          cover: request.thumbnail,
        }),
      }),
    [replaceTop, request],
  );

  // Engine lifecycle: one VideoEngine per mounted player (and per retry).
  useEffect(() => {
    const engine = new VideoEngine();
    engineRef.current = engine;
    if (surfaceHandle.current) engine.attachSurface(surfaceHandle.current);
    if (captionHandle.current) engine.attachCaptions(captionHandle.current);
    let cancelled = false;
    let started = false;
    let tracksChosen = false;
    setLoading(true);
    setError(null);

    const loadTimer = setTimeout(() => {
      if (!cancelled && !started) {
        setLoading(false);
        setError(strings.playerTimeout);
      }
    }, LOAD_TIMEOUT_MS);

    engine.on('playing', () => {
      started = true;
      clearTimeout(loadTimer);
      setLoading(false);
      setError(null);
      pausedRef.current = false;
      setPaused(false);
      if (!tracksChosen) {
        tracksChosen = true;
        const { audioLanguage, subtitleLanguage } = getPreferences();
        const audio = preferredTrack(engine.audioTracks(), audioLanguage);
        if (audio) engine.selectAudio(audio.id);
        const subtitles = preferredTrack(engine.subtitles(), subtitleLanguage);
        if (subtitles) engine.selectSubtitles(subtitles.id);
      }
      setTracks({ audio: engine.audioTracks(), subtitles: engine.subtitles() });
    });
    engine.on('pause', () => {
      pausedRef.current = true;
      setPaused(true);
      sendProgress.current();
    });
    engine.on('waiting', () => setLoading(true));
    engine.on('loadedmetadata', () => {
      // A catch-up stream only knows its own length, not the programme's.
      if (catchup || engine.duration <= 0) return;
      durationRef.current = engine.duration;
      setDuration(engine.duration);
    });
    engine.on('timeupdate', () => {
      // A seek is waiting; the old position would undo it on screen.
      if (catchupTimer.current !== null) return;
      positionRef.current = catchupOffset + engine.currentTime;
      // A recording still being made has no length of its own, so the one it
      // was opened with stays until playback passes it.
      const length = engine.duration || Math.max(durationRef.current, engine.currentTime);
      if (!catchup && length !== durationRef.current) {
        durationRef.current = length;
        setDuration(length);
      }
      if (overlayRef.current) setPosition(positionRef.current);
    });
    engine.on('ended', () => {
      if (isLive || cancelled) return;
      sendProgress.current();
      findNextEpisode().then((next) => {
        if (cancelled) return;
        if (next) setUpNext(next);
        else pop();
      });
    });
    engine.on('error', () => {
      clearTimeout(loadTimer);
      setLoading(false);
      setError(engine.errorMessage ?? strings.playerError);
    });

    const url =
      request.type === 'recording'
        ? (request.url as string)
        : request.type === 'catchup'
        ? client.catchupUrl(request.streamId, catchup!.start + catchupOffset, catchup!.end)
        : client.urlFor(request.type, request.streamId, request.extension);
    const opening = stopping.current.then(() =>
      cancelled ? undefined : engine.open(url, isLive ? undefined : request.startPosition),
    );
    opening.catch((e: unknown) => {
      if (cancelled) return;
      clearTimeout(loadTimer);
      setLoading(false);
      setError(e instanceof Error && e.message ? e.message : strings.playerError);
    });

    return () => {
      cancelled = true;
      clearTimeout(loadTimer);
      engineRef.current = null;
      engine.destroy();
      stopping.current = client.stopStream(request.type, request.streamId);
    };
  }, [client, request, isLive, catchup, catchupOffset, pop, attempt, findNextEpisode]);

  useEffect(() => {
    parentalControls.setWatching(true);
    return () => {
      parentalControls.setWatching(false);
      if (catchupTimer.current !== null) clearTimeout(catchupTimer.current);
    };
  }, []);

  // Progress: every 10 s while playing, on pause, and on exit (VOD/episodes).
  useEffect(() => {
    if (isLive) return undefined;
    const reporter = new ProgressReporter(request, reportProgress);
    const send = () => reporter.report(positionRef.current, durationRef.current);
    sendProgress.current = send;
    const interval = setInterval(() => {
      if (!pausedRef.current) send();
    }, PROGRESS_INTERVAL_MS);
    return () => {
      clearInterval(interval);
      sendProgress.current = () => undefined;
      send();
    };
  }, [isLive, reportProgress, request]);

  // Live: show now/next and refresh it every 30 s.
  useEffect(() => {
    if (!isLive) return undefined;
    let cancelled = false;
    const update = () =>
      epg.refreshOne(request.streamId).then((value) => {
        if (!cancelled) setNowNext(value);
      });
    update();
    const interval = setInterval(update, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, [isLive, epg, request.streamId]);

  // Certification: release the decoder when the app leaves the foreground.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'background') pop();
    });
    return () => sub.remove();
  }, [pop]);

  const switchChannel = useCallback(
    (delta: number) => {
      const channels = request.channels;
      if (!channels || channels.length < 2) return;
      const index = channels.findIndex((c) => c.stream_id === request.streamId);
      const next = channels[(index + delta + channels.length) % channels.length];
      replaceTop({
        name: 'player',
        request: { ...request, streamId: next.stream_id, title: next.name, thumbnail: next.stream_icon },
      });
    },
    [request, replaceTop],
  );

  const seekBy = useCallback(
    (delta: number) => {
      const engine = engineRef.current;
      if (!engine || isLive) return;
      if (catchup) {
        const step = Math.sign(delta) * (Math.abs(delta) >= SKIP_STEP ? CATCHUP_SKIP : CATCHUP_STEP);
        const target = catchupSeek(positionRef.current, step, catchupLength);
        positionRef.current = target;
        setPosition(target);
        if (catchupTimer.current !== null) clearTimeout(catchupTimer.current);
        catchupTimer.current = setTimeout(() => {
          catchupTimer.current = null;
          setCatchupOffset(target);
        }, CATCHUP_SEEK_DELAY_MS);
        return;
      }
      const target = engine.currentTime + delta;
      engine.seekTo(target);
      positionRef.current = target;
      setPosition(Math.max(0, target));
    },
    [isLive, catchup, catchupLength],
  );

  const chooseTracks = useCallback(() => {
    const engine = engineRef.current;
    if (!engine) return;
    clearHideTimer();
    setTracks({ audio: engine.audioTracks(), subtitles: engine.subtitles() });
    setChoosingTracks(true);
  }, [clearHideTimer]);

  const closeTracks = useCallback(() => {
    setChoosingTracks(false);
    showOverlay();
  }, [showOverlay]);

  useTVEventHandler((event: HWEvent) => {
    // Up next and the track list have their own buttons.
    if (event.eventKeyAction !== 0 || upNext || choosingTracks) return;
    const engine = engineRef.current;
    switch (event.eventType) {
      case 'playpause':
      case 'pause':
        engine?.togglePlay();
        showOverlay();
        return;
      case 'skip_forward':
      case 'forward':
        seekBy(SKIP_STEP);
        showOverlay();
        return;
      case 'skip_backward':
      case 'rewind':
        seekBy(-SKIP_STEP);
        showOverlay();
        return;
      case 'channel_up':
        switchChannel(-1);
        return;
      case 'channel_down':
        switchChannel(1);
        return;
      case 'back':
        return;
      default:
        break;
    }
    if (overlayRef.current) {
      showOverlay();
      return;
    }
    // Overlay hidden: arrows act directly instead of moving focus.
    if (event.eventType === 'left') seekBy(-SEEK_STEP);
    else if (event.eventType === 'right') seekBy(SEEK_STEP);
    else if (event.eventType === 'up' && isLive) {
      switchChannel(-1);
      return;
    } else if (event.eventType === 'down' && isLive) {
      switchChannel(1);
      return;
    }
    showOverlay();
  });

  useBackInterceptor(() => {
    if (upNext) return false;
    if (choosingTracks) {
      closeTracks();
      return true;
    }
    if (overlayRef.current && !error) {
      clearHideTimer();
      setOverlay(false);
      return true;
    }
    return false;
  });

  const progress = duration > 0 ? position / duration : 0;

  return (
    <View style={styles.root}>
      <KeplerVideoSurfaceView
        style={styles.surface}
        onSurfaceViewCreated={(handle: string) => {
          surfaceHandle.current = handle;
          engineRef.current?.attachSurface(handle);
        }}
        onSurfaceViewDestroyed={(handle: string) => {
          surfaceHandle.current = null;
          engineRef.current?.detachSurface(handle);
        }}
      />
      <KeplerCaptionsView
        style={styles.captions}
        onCaptionViewCreated={(handle: string) => {
          captionHandle.current = handle;
          engineRef.current?.attachCaptions(handle);
        }}
      />

      {loading && !error ? (
        <View style={styles.center} pointerEvents="none">
          <ActivityIndicator size="large" color={colors.primary} />
          <Text style={styles.centerText}>{strings.playerLoading}</Text>
        </View>
      ) : null}

      {error ? (
        <View style={styles.errorBox}>
          <Text style={styles.errorTitle}>{strings.playerError}</Text>
          <Text style={styles.errorDetail}>{error}</Text>
          <View style={styles.buttonRow}>
            <AppButton label={strings.retry} variant="primary" hasTVPreferredFocus onPress={() => setAttempt((n) => n + 1)} />
            <AppButton label={strings.back} onPress={pop} />
          </View>
        </View>
      ) : null}

      {upNext ? <UpNext next={upNext} onPlay={playNext} onCancel={pop} /> : null}

      {choosingTracks ? (
        <TrackList
          audio={tracks.audio}
          subtitles={tracks.subtitles}
          onAudio={(track) => {
            engineRef.current?.selectAudio(track.id);
            updatePreferences({ audioLanguage: track.language || null });
            closeTracks();
          }}
          onSubtitles={(track) => {
            engineRef.current?.selectSubtitles(track?.id ?? null);
            updatePreferences({ subtitleLanguage: track?.language || null });
            closeTracks();
          }}
        />
      ) : null}

      {overlay && !error && !upNext && !choosingTracks ? (
        <View style={styles.overlay}>
          <View style={styles.topBar}>
            <Text style={styles.title} numberOfLines={1}>
              {request.title}
            </Text>
            {request.subtitle ? <Text style={styles.subtitle}>{request.subtitle}</Text> : null}
          </View>
          <View style={styles.bottomBar}>
            {isLive ? (
              <View style={styles.liveInfo}>
                <View style={styles.liveRow}>
                  <Text style={styles.liveBadge}>{strings.playerLive}</Text>
                  <Text style={styles.nowTitle} numberOfLines={1}>
                    {nowNext?.current.title ?? strings.noProgramInfo}
                  </Text>
                  {nowNext ? (
                    <Text style={styles.timeText}>
                      {formatClock(nowNext.current.start)} – {formatClock(nowNext.current.end)}
                    </Text>
                  ) : null}
                </View>
                {nowNext ? <ProgressBar value={nowNext.progress} /> : null}
                {nowNext?.next ? (
                  <Text style={styles.nextText} numberOfLines={1}>
                    {strings.next}: {nowNext.next.title} · {formatClock(nowNext.next.start)}
                  </Text>
                ) : null}
                {request.channels && request.channels.length > 1 ? (
                  <Text style={styles.hint}>{strings.playerChannelHint}</Text>
                ) : null}
              </View>
            ) : (
              <View style={styles.timeline}>
                <ProgressBar value={progress} height={s(8)} />
                <View style={styles.timeRow}>
                  <Text style={styles.timeText}>{formatDuration(position)}</Text>
                  <Text style={styles.timeText}>{duration > 0 ? formatDuration(duration) : ''}</Text>
                </View>
              </View>
            )}
            <View style={styles.buttonRow}>
              {!isLive ? (
                <AppButton label={catchup ? '−1 min' : `−${SEEK_STEP}s`} onPress={() => seekBy(-SEEK_STEP)} />
              ) : null}
              <AppButton
                label={paused ? strings.play : '❚❚'}
                variant="primary"
                hasTVPreferredFocus
                onPress={() => {
                  engineRef.current?.togglePlay();
                  showOverlay();
                }}
              />
              {!isLive ? (
                <AppButton label={catchup ? '+1 min' : `+${SEEK_STEP}s`} onPress={() => seekBy(SEEK_STEP)} />
              ) : null}
              {tracks.audio.length > 0 || tracks.subtitles.length > 0 ? (
                <AppButton label={strings.playerTracks} onPress={chooseTracks} />
              ) : null}
            </View>
          </View>
        </View>
      ) : null}
    </View>
  );
}

interface TrackListProps {
  audio: TrackOption[];
  subtitles: TrackOption[];
  onAudio: (track: TrackOption) => void;
  onSubtitles: (track: TrackOption | null) => void;
}

function TrackList({ audio, subtitles, onAudio, onSubtitles }: TrackListProps) {
  const row = (key: string, label: string, selected: boolean, preferred: boolean, onPress: () => void) => (
    <Focusable
      key={key}
      onPress={onPress}
      hasTVPreferredFocus={preferred}
      style={(focused) => [styles.track, focused && styles.trackFocused]}
    >
      <Text style={styles.trackLabel} numberOfLines={1}>
        {selected ? '✓  ' : '    '}
        {label}
      </Text>
    </Focusable>
  );
  const off = !subtitles.some((t) => t.selected);
  return (
    <View style={styles.trackPanel}>
      {audio.length > 0 ? (
        <ScrollView style={styles.trackColumn}>
          <Text style={styles.trackHeading}>{strings.playerAudio}</Text>
          {audio.map((t) => row(t.id, t.label, t.selected, t.selected, () => onAudio(t)))}
        </ScrollView>
      ) : null}
      {subtitles.length > 0 ? (
        <ScrollView style={styles.trackColumn}>
          <Text style={styles.trackHeading}>{strings.playerSubtitles}</Text>
          {row('off', strings.playerSubtitlesOff, off, audio.length === 0 && off, () => onSubtitles(null))}
          {subtitles.map((t) =>
            row(t.id, t.label, t.selected, audio.length === 0 && t.selected, () => onSubtitles(t)),
          )}
        </ScrollView>
      ) : null}
    </View>
  );
}

// Shown when an episode ends: plays the next one after a countdown.
function UpNext({
  next,
  onPlay,
  onCancel,
}: {
  next: EpisodeRef;
  onPlay: (next: EpisodeRef) => void;
  onCancel: () => void;
}) {
  const [seconds, setSeconds] = useState(UP_NEXT_SECONDS);
  useEffect(() => {
    if (seconds <= 0) {
      onPlay(next);
      return undefined;
    }
    const timer = setTimeout(() => setSeconds((n) => n - 1), 1000);
    return () => clearTimeout(timer);
  }, [seconds, next, onPlay]);
  const number = Number(next.episode.episode_num);
  return (
    <View style={styles.errorBox}>
      <Text style={styles.subtitle}>{strings.playerUpNext}</Text>
      <Text style={styles.errorTitle}>{next.episode.title || strings.detailsEpisode(number)}</Text>
      <Text style={styles.errorDetail}>{strings.detailsEpisodeShort(next.season, number)}</Text>
      <Text style={styles.errorDetail}>{strings.playerUpNextIn(Math.max(0, seconds))}</Text>
      <View style={styles.buttonRow}>
        <AppButton label={strings.playerPlayNow} variant="primary" hasTVPreferredFocus onPress={() => onPlay(next)} />
        <AppButton label={strings.playerCancel} onPress={onCancel} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, backgroundColor: '#000' },
  surface: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, zIndex: 0 },
  captions: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'transparent',
    zIndex: 2,
  },
  center: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    zIndex: 3,
  },
  centerText: { color: colors.textSecondary, fontSize: fontSize.md },
  errorBox: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.md,
    backgroundColor: colors.scrimDark,
    zIndex: 4,
    padding: spacing.xl,
  },
  errorTitle: { color: colors.text, fontSize: fontSize.xl, fontWeight: '700' },
  errorDetail: { color: colors.textSecondary, fontSize: fontSize.md, textAlign: 'center' },
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    justifyContent: 'space-between',
    zIndex: 5,
  },
  topBar: {
    paddingHorizontal: spacing.safeHorizontal,
    paddingTop: spacing.safeVertical,
    paddingBottom: spacing.lg,
    backgroundColor: colors.scrim,
  },
  title: { color: colors.text, fontSize: fontSize.xl, fontWeight: '700' },
  subtitle: { color: colors.textSecondary, fontSize: fontSize.md, marginTop: spacing.xs },
  bottomBar: {
    paddingHorizontal: spacing.safeHorizontal,
    paddingBottom: spacing.safeVertical,
    paddingTop: spacing.lg,
    gap: spacing.md,
    backgroundColor: colors.scrimDark,
  },
  trackPanel: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'row',
    gap: spacing.xl,
    backgroundColor: colors.scrimDark,
    paddingHorizontal: spacing.safeHorizontal,
    paddingVertical: spacing.safeVertical,
    zIndex: 6,
  },
  trackColumn: { flex: 1 },
  trackHeading: { color: colors.text, fontSize: fontSize.lg, fontWeight: '700', marginBottom: spacing.md },
  track: {
    paddingHorizontal: spacing.md,
    paddingVertical: s(14),
    borderRadius: s(12),
    marginBottom: spacing.xs,
  },
  trackFocused: { backgroundColor: colors.primary },
  trackLabel: { color: colors.text, fontSize: fontSize.md },
  liveInfo: { gap: spacing.sm },
  liveRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  liveBadge: {
    color: colors.text,
    backgroundColor: colors.primary,
    fontSize: fontSize.xs,
    fontWeight: '700',
    paddingHorizontal: s(12),
    paddingVertical: s(4),
    borderRadius: s(6),
  },
  nowTitle: { color: colors.text, fontSize: fontSize.lg, fontWeight: '600', flex: 1 },
  nextText: { color: colors.textSecondary, fontSize: fontSize.sm },
  hint: { color: colors.textTertiary, fontSize: fontSize.xs },
  timeline: { gap: spacing.xs },
  timeRow: { flexDirection: 'row', justifyContent: 'space-between' },
  timeText: { color: colors.textSecondary, fontSize: fontSize.sm },
  buttonRow: { flexDirection: 'row', justifyContent: 'center', gap: spacing.md },
});
