import mongoose, { Schema, Document, Types } from 'mongoose';

export const MAP_USER_LOCATION_COLLECTION_NAME = 'location_user_mapping';

export interface INotificationLevel {
  alert: boolean;
  danger: boolean;
  critical: boolean;
};

const notificationLevelSchema = new Schema<INotificationLevel>(
  {
    alert: { type: Boolean, default: false },
    danger: { type: Boolean, default: false },
    critical: { type: Boolean, default: false },
  },
  { _id: false }
);

const defaultNotificationLevel = (): INotificationLevel => ({
  alert: false,
  danger: false,
  critical: false,
});

export interface IMapUserLocation extends Document {
  account_id?: Types.ObjectId;
  userId: Types.ObjectId;
  locationId?: Types.ObjectId;
  assetId?: Types.ObjectId;
  notifications: {
    email: INotificationLevel;
    push: INotificationLevel;
    sms: INotificationLevel;
    whatsapp: INotificationLevel;
  };
  createdAt?: Date;
  updatedAt?: Date;
}

const MapUserLocationSchema = new Schema<IMapUserLocation>(
  {
    account_id: { type: Schema.Types.ObjectId, ref: 'AccountModel' },
    userId: { type: Schema.Types.ObjectId, ref: 'UserModel', required: true },
    locationId: { type: Schema.Types.ObjectId, ref: 'LocationModel' },
    assetId: { type: Schema.Types.ObjectId, ref: 'AssetModel' },
    notifications: {
      type: {
        email: { type: notificationLevelSchema, default: defaultNotificationLevel },
        push: { type: notificationLevelSchema, default: defaultNotificationLevel },
        sms: { type: notificationLevelSchema, default: defaultNotificationLevel },
        whatsapp: { type: notificationLevelSchema, default: defaultNotificationLevel },
      },
      default: () => ({
        email: defaultNotificationLevel(),
        push: defaultNotificationLevel(),
        sms: defaultNotificationLevel(),
        whatsapp: defaultNotificationLevel(),
      }),
    },
  },
  {
    collection: MAP_USER_LOCATION_COLLECTION_NAME,
    timestamps: true,
    versionKey: false,
  }
);

MapUserLocationSchema.index({ userId: 1 });
MapUserLocationSchema.index({ assetId: 1 });
MapUserLocationSchema.index({ locationId: 1 });
MapUserLocationSchema.index({ account_id: 1 });
MapUserLocationSchema.index({ userId: 1, assetId: 1 });

export const MapUserAssetLocationModel = mongoose.model<IMapUserLocation>('Schema_MapUserLocation', MapUserLocationSchema);
