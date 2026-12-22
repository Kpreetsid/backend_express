/**
 * Compatibility wrapper for existing multi-step write callers.
 * Runs once without a MongoDB session, transaction, or automatic retry.
 * Earlier successful writes remain persisted if a later step fails.
 * The legacy session argument is ignored, including for nested calls.
 */
export const withTransaction = async <T>(
  fn: (session: undefined) => Promise<T>,
  _existingSession?: unknown
): Promise<T> => fn(undefined);
