import mongoose from "mongoose";
import { database } from "../configDB";
import { idStandardizationPlugin } from "./mongoosePlugins";

mongoose.plugin(idStandardizationPlugin);

export class MongoConnection {
  private static instance: typeof mongoose | null = null;
  private static listenersRegistered = false;

  static async connect(): Promise<typeof mongoose> {
    if (this.instance) {
      console.log("⚡ MongoDB already connected (pooled)");
      return this.instance;
    }
    try {
      const hasCredentials = !!database.userName && !!database.password;
      const credentials = hasCredentials
        ? `${encodeURIComponent(database.userName!)}:${encodeURIComponent(database.password!)}@`
        : "";
      const query = new URLSearchParams({ retryWrites: "false" });

      if (hasCredentials && database.authSource) {
        query.set("authSource", database.authSource);
      }
      const host = database.host.includes(':') ? database.host : `${database.host}:${database.port}`;
      const mongoUri = `mongodb://${credentials}${host}/${database.databaseName}?${query.toString()}`;
      await mongoose.connect(mongoUri, {
        autoCreate: true,
        maxPoolSize: database.maxPoolSize,
        minPoolSize: database.minPoolSize
      });
      console.log("✅ MongoDB connected (pooled connection)");
      this.instance = mongoose;
      // The default Mongoose connection survives disconnect/reconnect cycles.
      // Register its lifecycle handlers once rather than accumulating listeners.
      if (!this.listenersRegistered) {
        mongoose.connection.on("connected", () => console.log("📡 Mongoose connected"));
        mongoose.connection.on("error", (err) => console.error("❗ Mongoose error:", err));
        mongoose.connection.on("disconnected", () => console.log("🔌 Mongoose disconnected"));
        this.listenersRegistered = true;
      }
      return mongoose;
    } catch (error) {
      console.error('❌ MongoDB connection error:', error);
      process.exit(1);
    }
  }

  static async disconnect(): Promise<void> {
    if (this.instance) {
      await mongoose.disconnect();
      this.instance = null;
      console.log('✅ MongoDB disconnected');
    }
  }
}
