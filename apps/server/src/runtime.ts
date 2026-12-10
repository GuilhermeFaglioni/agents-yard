type Worker = {
  stop(reason?: string): Promise<void>;
  kill(reason?: string): Promise<void>;
};

export async function startServerRuntime({
  concurrency,
  migrations,
  startWorker,
  recoverStaleRuns,
  expirePending = async () => {},
  sweepScreens,
  serve,
  closeBrowser,
  closeDatabase = async () => {},
  setInterval = globalThis.setInterval,
  clearInterval = globalThis.clearInterval,
}: {
  concurrency: number;
  migrations: () => Promise<void>;
  startWorker: (concurrency: number) => Promise<Worker>;
  recoverStaleRuns: (staleAfterMs: number) => Promise<unknown>;
  expirePending?: () => Promise<unknown>;
  /** Varredura de sessões de tela e ajudas vencidas, a cada 30 s (passo 10). */
  sweepScreens?: () => Promise<unknown>;
  serve: () => {
    stop(closeActiveConnections?: boolean): unknown;
    port?: number | undefined;
  };
  closeBrowser: () => Promise<void>;
  closeDatabase?: () => Promise<void>;
  setInterval?: (
    callback: () => void,
    milliseconds: number,
  ) => ReturnType<typeof globalThis.setInterval>;
  clearInterval?: (timer: ReturnType<typeof globalThis.setInterval>) => void;
}) {
  await migrations();
  const worker = await startWorker(concurrency);
  let recovery: Promise<unknown> | undefined;
  let expiration: Promise<unknown> | undefined;
  const recoveryTimer = setInterval(() => {
    if (!recovery)
      recovery = recoverStaleRuns(5 * 60_000)
        .catch((error) => console.error('Stale run recovery failed', error))
        .finally(() => {
          recovery = undefined;
        });
    if (!expiration)
      expiration = expirePending()
        .catch((error) =>
          console.error('Pending gateway expiration failed', error),
        )
        .finally(() => {
          expiration = undefined;
        });
  }, 60_000);
  let sweeping: Promise<unknown> | undefined;
  const sweepTimer = sweepScreens
    ? setInterval(() => {
        if (!sweeping)
          sweeping = sweepScreens()
            .catch((error) => console.error('Screen sweep failed', error))
            .finally(() => {
              sweeping = undefined;
            });
      }, 30_000)
    : undefined;
  const server = serve();
  let shutdown: Promise<void> | undefined;
  return {
    server,
    worker,
    shutdown() {
      shutdown ??= (async () => {
        clearInterval(recoveryTimer);
        if (sweepTimer) clearInterval(sweepTimer);
        let timeoutHandle: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<false>((resolve) => {
          timeoutHandle = setTimeout(() => resolve(false), 30_000);
          timeoutHandle.unref();
        });
        const stopped = worker.stop('SIGTERM').then(() => true);
        let graceful = false;
        try {
          graceful = await Promise.race([stopped, timeout]);
        } catch {
          /* Cleanup continues even if Graphile rejects its stop request. */
        } finally {
          if (timeoutHandle) clearTimeout(timeoutHandle);
        }
        try {
          if (!graceful) {
            void stopped.catch(() => {});
            await worker.kill('shutdown timeout');
          }
        } finally {
          await recovery;
          await expiration;
          await sweeping;
          await closeBrowser();
          server.stop(true);
          await closeDatabase();
        }
      })();
      return shutdown;
    },
  };
}
