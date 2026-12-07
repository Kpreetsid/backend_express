import { UserLogModel, type IUserLog } from '@modules/users/models/userLogs.model';
import { auditWriteMetrics } from '../messaging/user-log.producer';

export class LogWriter {
  static async writeBatch(logs: Partial<IUserLog>[]): Promise<void> {
    if (!logs.length) return;
    try {
      const result = await UserLogModel.bulkWrite(logs.map(document => ({ insertOne: { document } })),
        { ordered: false, writeConcern: { w: 'majority', journal: true } });
      auditWriteMetrics.persisted += result.insertedCount;
    } catch (error: unknown) {
      auditWriteMetrics.errors++;
      console.error('[Audit] Mongo batch write failed:', error instanceof Error ? error.name : 'UnknownError');
    }
  }
}
