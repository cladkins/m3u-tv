import { PlayRequest, ProgressUpdate } from '../src/api/types';
import { buildProgress, ProgressReporter } from '../src/player/progress';

const movie: PlayRequest = { type: 'vod', title: 'Movie', streamId: 5 };

describe('watch progress', () => {
  it('marks a title finished near its end, never without a duration', () => {
    expect(buildProgress(movie, 95, 100)?.completed).toBe(true);
    expect(buildProgress(movie, 50, 100)?.completed).toBe(false);
    expect(buildProgress(movie, 95, 0)).toMatchObject({ completed: false, duration_seconds: undefined });
  });

  it('has nothing to report for live or an unstarted title', () => {
    expect(buildProgress({ ...movie, type: 'live' }, 50, 0)).toBeNull();
    expect(buildProgress(movie, 0.4, 100)).toBeNull();
  });

  it('stays quiet while the position stands still', () => {
    const sent: ProgressUpdate[] = [];
    const reporter = new ProgressReporter(movie, (update) => sent.push(update));
    reporter.report(10, 100);
    reporter.report(10.6, 100);
    reporter.report(20, 100);
    expect(sent.map((u) => u.position_seconds)).toEqual([10, 20]);
  });

  it('does not report a resumed title that never played', () => {
    const sent: ProgressUpdate[] = [];
    const reporter = new ProgressReporter({ ...movie, startPosition: 600 }, (update) => sent.push(update));
    reporter.report(600, 0);
    expect(sent).toHaveLength(0);
    reporter.report(605, 1000);
    expect(sent).toHaveLength(1);
  });
});
