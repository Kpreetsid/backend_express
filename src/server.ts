import mongoose from "mongoose";
import { idStandardizationPlugin } from "./_db/mongoosePlugins";
mongoose.plugin(idStandardizationPlugin);

import app from "./app";
import { server as hostDetails } from './configDB';
import { connectDB, disconnectDB } from "./_db";
import { initJobScheduler } from "./cron";
import { initSocket } from "./_config/socket";
import { connectRedis, disconnectRedis } from "./_config/redis";
import { UserLogConsumer } from "./_cache/streams/userLogConsumer";
import { UserLogProducer } from "./_cache/streams/userLogProducer";

let startup: Promise<void> | undefined;
let shuttingDown = false;
let socketServer: ReturnType<typeof initSocket> | undefined;

const server = app.listen(hostDetails.port, () => {
  startup = startServices();
});

async function startServices(): Promise<void> {
  await connectDB();
  if (shuttingDown) return;
  await connectRedis();
  if (shuttingDown) return;
  socketServer = initSocket(server);
  await initJobScheduler();
  if (shuttingDown) return;
  await UserLogConsumer.initialize();
  console.log(`Server running on port http://${hostDetails.host}:${hostDetails.port}`);
}

const shutdown = async () => {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log("\nGracefully shutting down...");
  const requestsDrained = new Promise<void>(resolve => server.close(() => resolve()));
  socketServer?.disconnectSockets(true);
  await requestsDrained;
  await startup;
  await Promise.all([UserLogConsumer.stop(), UserLogProducer.drain()]);
  await disconnectRedis();
  await disconnectDB();
  console.log("Server closed");
  process.exit(0);
};

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
