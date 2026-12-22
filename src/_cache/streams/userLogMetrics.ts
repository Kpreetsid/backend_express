/** Process-local counters and worker state. These do not contain log payloads. */
export const userLogStreamMetrics = {
  consumerRunning: false,
  consumerReady: false,
  enqueued: 0,
  overflow: 0,
  enqueueFailures: 0,
  fallbackWrites: 0,
  fallbackFailures: 0,
  persisted: 0,
  duplicates: 0,
  claimed: 0,
  missingPendingEntries: 0,
  deadLettered: 0,
  persistenceFailures: 0,
  consumerErrors: 0,
  claimRecoveryFailures: 0,
  queueRejected: 0
};
