// The last word when something escapes every handler. The process is in an
// unknown state, so it logs one structured line and exits 1; the container's
// restart policy starts a clean one.
export function installCrashHandlers(logger, proc = process) {
  const crash = (event) => (reason) => {
    const err = reason instanceof Error ? reason : new Error(`Non-Error thrown: ${String(reason)}`);
    try {
      logger.fatal({ err, event }, 'Unrecoverable error, exiting');
    } finally {
      proc.exit(1);
    }
  };
  proc.on('unhandledRejection', crash('unhandledRejection'));
  proc.on('uncaughtException', crash('uncaughtException'));
}
