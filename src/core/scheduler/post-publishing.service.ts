import { PostModel } from '../../modules/communications/models/post.model';
import { controllerCache } from '@core/cache/controller-cache.service';

class PostPublishingService {
  private readonly batchSize = 500;

  async publishDuePosts(now: Date = new Date()): Promise<number> {
    const candidates = await PostModel.find({
      visible: true,
      status: 'Scheduled',
      scheduledAt: { $ne: null, $lte: now }
    })
      .sort({ scheduledAt: 1, _id: 1 })
      .limit(this.batchSize)
      .select('_id createdBy account_id')
      .lean();
    if (!candidates.length) return 0;

    try {
      const result = await PostModel.bulkWrite(candidates.map(post => ({
        updateOne: {
          filter: {
            _id: post._id,
            account_id: post.account_id,
            visible: true,
            status: 'Scheduled',
            scheduledAt: { $ne: null, $lte: now }
          },
          update: {
            $set: {
              status: 'Published',
              publishedAt: now,
              updatedBy: post.createdBy
            },
            $push: {
              reviewHistory: {
                $each: [{ status: 'Published', reviewedBy: post.createdBy, reviewedAt: now }],
                $slice: -100
              }
            }
          }
        }
      })), { ordered: false });
      return Number(result.modifiedCount || 0);
    } finally {
      // An unordered write may commit some posts before returning an error.
      const accounts = new Set(candidates.filter(post => post.account_id).map(post => String(post.account_id)));
      await Promise.all([...accounts].map(account => controllerCache.invalidateForAccount(account, ['posts'])));
    }
  }
}

export const postPublishingService = new PostPublishingService();
