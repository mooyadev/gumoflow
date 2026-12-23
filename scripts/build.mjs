#!/usr/bin/env node
// `npm run build` entrega o Worker pronto em .open-next/, que é o que os comandos da
// Cloudflare publicam (`wrangler deploy` na main, `wrangler versions upload` nos branches).
// O OpenNext chama este mesmo script por dentro, com NEXT_PRIVATE_STANDALONE; ali basta o Next.
import { spawnSync } from "node:child_process";

const insideOpenNext = process.env.NEXT_PRIVATE_STANDALONE === "true";
const args = insideOpenNext ? ["next", "build"] : ["opennextjs-cloudflare", "build"];
const { status } = spawnSync("npx", args, { stdio: "inherit" });
process.exit(status ?? 1);
