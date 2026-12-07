import mongoose, { Document, Schema } from "mongoose";
import { ObjectId } from 'mongodb';
export const SETTINGS_COLLECTION_NAME = 'app_settings';

export interface ISettingsMaster extends Document {
    account_id: ObjectId;
    name: string;
    description: string;
    visible: boolean;
    createdBy: ObjectId;
    updatedBy?: ObjectId;
}

const SettingsSchema = new Schema<ISettingsMaster>(
    {
        account_id: { type: Schema.Types.ObjectId, ref: 'AccountModel', required: true },
        name: { type: String, trim: true, required: true },
        description: { type: String, trim: true },
        visible: { type: Boolean, default: true },
        createdBy: { type: Schema.Types.ObjectId, ref: 'UserModel', required: true },
        updatedBy: { type: Schema.Types.ObjectId, ref: 'UserModel' }
    },
    {
        collection: SETTINGS_COLLECTION_NAME,
        timestamps: true,
        versionKey: false
    }
);

// Ignore fields from older releases on hydration without changing stored records.
SettingsSchema.pre('init', function (data: Record<string, unknown>) {
  delete data.redis_status;
});

export const SettingsModel = mongoose.model<ISettingsMaster>("Schema_Settings", SettingsSchema);