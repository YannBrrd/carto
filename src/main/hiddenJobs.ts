/**
 * Batch jobs run in hidden windows (mode=batch-cli): the command line and the AI clients give
 * a job, the window asks for it, logs, reports its progress and gives an exit code. Several
 * windows may run at once: each message goes to the job of its window.
 */

export interface HiddenJobSink {
  log(line: string, isError: boolean): void;
  progress(progress: unknown): void;
  /** Once: 0 all exported, 1 a rejection or an error, 2 the job could not run or was stopped */
  done(code: number): void;
}

/** What the jobs need of a window: its web contents id, its end, and closing it */
export interface HiddenWindow {
  id: number;
  onGone(listener: (reason: string) => void): void;
  onClosed(listener: () => void): void;
  close(): void;
}

interface IpcEvent { sender: { id: number } }

export interface IpcLike {
  handle(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => unknown): void;
  on(channel: string, listener: (event: IpcEvent, ...args: unknown[]) => void): void;
}

export interface HiddenJobRun {
  /** Closes the window; the sink gets code 2 */
  cancel(): void;
}

export interface HiddenJobs {
  run(job: unknown, sink: HiddenJobSink): HiddenJobRun;
}

export function createHiddenJobs(ipc: IpcLike, openWindow: () => HiddenWindow): HiddenJobs {
  const running = new Map<number, { job: unknown; finish: (code: number, message?: string) => void; sink: HiddenJobSink }>();

  ipc.handle('batch-cli-job', event => running.get(event.sender.id)?.job ?? null);
  ipc.on('batch-cli-log', (event, line, isError) => running.get(event.sender.id)?.sink.log(String(line), isError === true));
  ipc.on('batch-cli-progress', (event, progress) => running.get(event.sender.id)?.sink.progress(progress));
  ipc.on('batch-cli-done', (event, code) => running.get(event.sender.id)?.finish(typeof code === 'number' ? code : 2));

  return {
    run(job, sink) {
      const window = openWindow();
      const finish = (code: number, message?: string) => {
        if (!running.has(window.id)) return;
        running.delete(window.id);
        if (message) sink.log(message, true);
        sink.done(code);
        window.close();
      };
      running.set(window.id, { job, sink, finish });
      window.onGone(reason => finish(2, `Erreur : le rendu s'est arrêté (${reason}).`));
      window.onClosed(() => finish(2, 'Erreur : la fenêtre de l\'export s\'est fermée.'));
      return { cancel: () => finish(2, 'Export annulé.') };
    },
  };
}
