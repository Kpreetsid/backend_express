import { userLogStreamMetrics } from '../../_cache/streams/userLogMetrics';
import { IUserLog } from '../../models/userLogs.model';
import { LogWriter } from './LogWriter';

export interface LogQueueOptions {
  batchSize: number;
  flushIntervalMs: number;
}

export class LogQueue {
  private readonly buffer: Partial<IUserLog>[] = [];
  private readonly batchSize: number;
  private readonly capacity: number;
  private readonly timer: NodeJS.Timeout;
  private flushing: Promise<void> | null = null;
  private closed = false;

  constructor(options: LogQueueOptions) {
    this.batchSize = Math.max(1, Math.floor(options.batchSize) || 1);
    this.capacity = this.batchSize * 10;
    this.timer = setInterval(() => void this.flush(), options.flushIntervalMs);
    this.timer.unref();
  }

  public push(log: Partial<IUserLog>): void {
    if (this.closed || this.buffer.length >= this.capacity) {
      userLogStreamMetrics.queueRejected += 1;
      return;
    }
    this.buffer.push(log);
    if (this.buffer.length >= this.batchSize) void this.flush();
  }

  public flush(): Promise<void> {
    this.flushing ??= this.drain().finally(() => { this.flushing = null; });
    return this.flushing;
  }

  public async shutdown(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    await this.flush();
    // A concurrent flush may have already taken its final batch before shutdown.
    if (this.buffer.length) await this.flush();
  }

  private async drain(): Promise<void> {
    while (this.buffer.length) {
      const batch = this.buffer.splice(0, this.batchSize);
      try {
        await LogWriter.writeBatch(batch);
      } catch {
        console.error('[LogQueue] Some user activity logs could not be persisted');
      }
    }
  }
}
