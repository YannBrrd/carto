// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { createHiddenJobs, HiddenJobSink, IpcLike } from './hiddenJobs';

function setup() {
  const handlers = new Map<string, (event: { sender: { id: number } }, ...args: unknown[]) => unknown>();
  const ipc: IpcLike = {
    handle: (channel, listener) => { handlers.set(channel, listener); },
    on: (channel, listener) => { handlers.set(channel, listener); },
  };
  const windows: { id: number; gone?: (reason: string) => void; closed?: () => void; close: ReturnType<typeof vi.fn<() => void>> }[] = [];
  const jobs = createHiddenJobs(ipc, () => {
    const window = {
      id: windows.length + 1,
      close: vi.fn<() => void>(),
      onGone(listener: (reason: string) => void) { window.gone = listener; },
      onClosed(listener: () => void) { window.closed = listener; },
    } as (typeof windows)[number] & { onGone: (l: (r: string) => void) => void; onClosed: (l: () => void) => void };
    windows.push(window);
    return window;
  });
  const from = (id: number) => ({ sender: { id } });
  const send = (channel: string, id: number, ...args: unknown[]) => handlers.get(channel)!(from(id), ...args);
  const sink = (): HiddenJobSink & { lines: string[] } => {
    const lines: string[] = [];
    return { lines, log: (line, isError) => lines.push(`${isError ? '!' : ''}${line}`), progress: vi.fn(), done: vi.fn() };
  };
  return { jobs, windows, send, sink };
}

describe('createHiddenJobs', () => {
  it('gives each window its own job and routes its messages to its sink', () => {
    const { jobs, send, sink } = setup();
    const [first, second] = [sink(), sink()];
    jobs.run({ name: 'a' }, first);
    jobs.run({ name: 'b' }, second);

    expect(send('batch-cli-job', 2)).toEqual({ name: 'b' });
    expect(send('batch-cli-job', 9)).toBeNull();
    send('batch-cli-log', 1, 'ligne', false);
    send('batch-cli-log', 2, 'problème', true);
    send('batch-cli-progress', 2, { index: 1 });
    expect(first.lines).toEqual(['ligne']);
    expect(second.lines).toEqual(['!problème']);
    expect(second.progress).toHaveBeenCalledWith({ index: 1 });
  });

  it('finishes once with the exit code and closes the window', () => {
    const { jobs, windows, send, sink } = setup();
    const out = sink();
    jobs.run({}, out);
    send('batch-cli-done', 1, 1);
    windows[0].closed!();
    send('batch-cli-done', 1, 0);
    expect(out.done).toHaveBeenCalledOnce();
    expect(out.done).toHaveBeenCalledWith(1);
    expect(windows[0].close).toHaveBeenCalled();
    expect(send('batch-cli-job', 1)).toBeNull();
  });

  it('ends with code 2 when the window closes, its renderer is gone or the job is cancelled', () => {
    const { jobs, windows, sink } = setup();
    const [closed, gone, cancelled] = [sink(), sink(), sink()];
    jobs.run({}, closed);
    const goneRun = jobs.run({}, gone);
    const cancelledRun = jobs.run({}, cancelled);
    windows[0].closed!();
    windows[1].gone!('crashed');
    cancelledRun.cancel();
    goneRun.cancel();

    for (const out of [closed, gone, cancelled]) expect(out.done).toHaveBeenCalledExactlyOnceWith(2);
    expect(gone.lines.join()).toContain('crashed');
    expect(cancelled.lines).toEqual(['!Export annulé.']);
    expect(windows[2].close).toHaveBeenCalled();
  });
});
