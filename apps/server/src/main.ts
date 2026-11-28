import { createApp } from "./app";
import { lanAddresses } from "./lib/network";

const port = Number(process.env.PORT ?? 3040);
const app = await createApp();

await app.listen({ host: "0.0.0.0", port });

for (const address of lanAddresses(port)) console.log(`MalamIn API: ${address}`);
console.log(`MalamIn API: http://127.0.0.1:${port}`);
