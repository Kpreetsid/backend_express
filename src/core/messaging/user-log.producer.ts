import type { IUserLog } from '@modules/users/models/userLogs.model';

// Kept only for draining the queue created by older deployments.
export const USER_LOGS_STREAM_KEY = 'cmms:user:logs:stream';
export const USER_LOGS_CONSUMER_GROUP = 'cmms:user:logs:group';

export const auditWriteMetrics = { persisted: 0, errors: 0 };
const pendingWrites = new Set<Promise<void>>();

export class UserLogProducer {
  // Redis is not an acknowledgement or a durability boundary for new audit records.
  static pushLog(logDocument: IUserLog): Promise<void> {
    const persist = async () => {
      try {
        await logDocument.save({ w: 'majority', j: true });
        auditWriteMetrics.persisted++;
      } catch (error: unknown) {
        auditWriteMetrics.errors++;
        console.error('[Audit] Mongo write failed:', error instanceof Error ? error.name : 'UnknownError');
      }
    };
    const pending = persist().finally(() => pendingWrites.delete(pending));
    pendingWrites.add(pending);
    return pending;
  }

  static async drain(): Promise<void> {
    while (pendingWrites.size) await Promise.allSettled([...pendingWrites]);
  }
}
