import { createApp } from "./app";
import { lanAddresses } from "./lib/network";
import { readDeploymentConfig } from "./runtime-config";

const config = readDeploymentConfig();
const app = await createApp({
  logger: true,
  allowedHosts: config.allowedHosts,
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.secureCookies,
  trustProxy: config.trustProxy,
  apiDocs: config.apiDocs
});

await app.listen({ host: config.host, port: config.port });

for (const address of lanAddresses(config.port)) console.log(`MalamIn API: ${address}`);
console.log(`MalamIn API: http://127.0.0.1:${config.port}`);

let closing = false;
async function shutdown(): Promise<void> {
  if (closing) return;
  closing = true;
  try {
    await app.close();
    process.exit(0);
  } catch (error) {
    console.error("Gagal menutup server dengan bersih.", error);
    process.exit(1);
  }
}

process.once("SIGTERM", () => void shutdown());
process.once("SIGINT", () => void shutdown());
