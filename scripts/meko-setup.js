// One-time Meko setup: checks the connection, lists tools, creates (or finds) the datapack and uploads the knowledge base.
// Meko Cloud:  MEKO_API_KEY=mko_tkn_... node scripts/meko-setup.js
// Local Meko:  MEKO_LOCAL=1 node scripts/meko-setup.js   (reads the local token with `meko token`; or set MEKO_API_KEY to it)
import { MekoMcp } from "../src/stores/meko-mcp.js";
import { seedKnowledge, mekoConfigFromEnv } from "../src/app.js";
const name = process.env.MEKO_DATAPACK_NAME || "ledgermind-contextcon";
const cfg = mekoConfigFromEnv();
if (!cfg) { console.error("Set MEKO_API_KEY (Meko Cloud) or MEKO_LOCAL=1 / MEKO_MCP_URL=http://127.0.0.1:7777/mcp (local Meko)."); process.exit(1); }
const m = new MekoMcp(cfg);
const tools = await m.listTools(); console.log("Backend:", m.name, m.url, "\nMeko tools available:", (tools.tools || []).map(t => t.name).join(", "));
let dp = process.env.MEKO_DATAPACK_ID;
if (!dp && m.local) { dp = await m.ensureDatapack(name); console.log("using datapack", name, dp); }
else if (!dp) {
  const found = await m.callTool("datapack_search", { name, limit: 5 });
  dp = (found.datapacks || [])[0]?.datapack_id;
  if (!dp) { const c = await m.callTool("datapack_create", { name }); dp = c.datapack_id || c.data?.datapack_id; console.log("created datapack", name, dp); }
  else console.log("found datapack", name, dp);
}
m.datapackId = dp;
console.log("knowledge upload:", JSON.stringify(await seedKnowledge(m)).slice(0, 400));
console.log("\nAdd to your environment:\nMEKO_DATAPACK_ID=" + dp);
