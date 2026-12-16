import { randomUUID } from 'node:crypto';
import mongoose from 'mongoose';
import { redisConfig } from '@core/config/env.config';
import { cacheMetrics } from './cache-generation';

interface CacheState {
  _id: string;
  epoch: string;
  pending?: string[];
}

const timeoutMS = 3000;
const writeOptions = { timeoutMS, writeConcern: { w: 'majority' as const } };
const stateId = (accountId: string) => JSON.stringify([redisConfig.keyPrefix, process.env.NODE_ENV || 'development', accountId]);
function collection() {
  const db = mongoose.connection.db;
  if (!db) throw new Error('CMMS cache state database is unavailable');
  return db.collection<CacheState>('cmms_response_cache_state');
}

export const responseCacheState = {
  async read(accountId: string): Promise<string | null> {
    try {
      const state = await collection().findOne({ _id: stateId(accountId) }, {
        projection: { epoch: 1, pending: 1 },
        readPreference: 'primary',
        timeoutMS
      });
      if (state?.pending?.length) return null;
      return state?.epoch ?? 'initial';
    } catch {
      cacheMetrics.error++;
      return null;
    }
  },

  async begin(accountId: string): Promise<(() => Promise<void>) | undefined> {
    if (!redisConfig.enabled || !accountId) return undefined;
    const token = randomUUID();
    const filter = { _id: stateId(accountId) };
    const change = { $set: { epoch: token }, $addToSet: { pending: token } };
    try {
      await collection().updateOne(filter, change, { ...writeOptions, upsert: true });
    } catch (error: unknown) {
      // Two requests may be the first writer for the same account.
      if ((error as { code?: number })?.code !== 11000) throw error;
      const result = await collection().updateOne(filter, change, writeOptions);
      if (result.matchedCount !== 1) throw error;
    }

    const close = async () => {
      await collection().updateOne(filter, { $pull: { pending: token } }, writeOptions);
    };
    return async () => {
      try {
        await close();
      } catch {
        cacheMetrics.error++;
        // The write may already be committed. Never report it failed or let
        // another process serve old values. Retry just our own marker.
        const retry = (attempt: number) => {
          if (attempt > 5) {
            console.warn('CMMS response cache marker could not be released; account reads remain uncached');
            return;
          }
          setTimeout(() => { void close().catch(() => retry(attempt + 1)); }, 1000 * 2 ** (attempt - 1)).unref();
        };
        retry(1);
      }
    };
  }
};

export async function withResponseCacheWrite<T>(accountId: string, write: () => Promise<T>): Promise<T> {
  const release = await responseCacheState.begin(accountId);
  try {
    return await write();
  } finally {
    await release?.();
  }
}
