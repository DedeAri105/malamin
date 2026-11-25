import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { buildOpenApiDocument } from "./openapi";

const outputPath = fileURLToPath(new URL("../openapi.json", import.meta.url));
mkdirSync(dirname(outputPath), { recursive: true });
writeFileSync(outputPath, `${JSON.stringify(buildOpenApiDocument(), null, 2)}\n`, "utf8");

console.log(`OpenAPI ditulis ke ${outputPath}`);
