import { createApp } from "./app";
import { lanAddresses } from "./lib/network";
import { readDeploymentConfig } from "./runtime-config";

const config = readDeploymentConfig();
const app = await createApp({
  allowedHosts: config.allowedHosts,
  allowedOrigins: config.allowedOrigins,
  secureCookies: config.secureCookies,
  trustProxy: config.trustProxy,
  apiDocs: config.apiDocs
});

await app.listen({ host: config.host, port: config.port });

for (const address of lanAddresses(config.port)) console.log(`MalamIn API: ${address}`);
console.log(`MalamIn API: http://127.0.0.1:${config.port}`);
