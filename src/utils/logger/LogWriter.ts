import { USER_LOGS_STREAM_KEY, UserLogProducer } from '../../_cache/streams/userLogProducer';
import { IUserLog, UserLogModel } from '../../models/userLogs.model';

export { USER_LOGS_STREAM_KEY };

export class LogWriter {
  static async writeBatch(logs: Partial<IUserLog>[]): Promise<void> {
    // Assign a stable _id before a write can reach either store.
    const outcomes = await Promise.allSettled(logs.map(async log => {
      await UserLogProducer.pushLog(new UserLogModel(log));
    }));
    const failures = outcomes.filter(outcome => outcome.status === 'rejected').length;
    if (failures) throw new Error(`Unable to persist ${failures} user activity logs`);
  }
}
