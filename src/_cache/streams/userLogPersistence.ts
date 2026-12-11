import { IUserLog } from '../../models/userLogs.model';

/** A retry after an uncertain write can find the same document already persisted. */
export async function persistUserLog(document: IUserLog): Promise<'inserted' | 'duplicate'> {
  try {
    await document.save();
    return 'inserted';
  } catch (error) {
    const mongoError = error as {
      code?: number;
      keyPattern?: Record<string, unknown>;
      keyValue?: Record<string, unknown>;
    } | null;
    if (mongoError?.code === 11000 && mongoError.keyPattern?._id === 1 &&
        Object.keys(mongoError.keyPattern).length === 1 &&
        String(mongoError.keyValue?._id) === String(document._id)) {
      return 'duplicate';
    }
    throw error;
  }
}
