// One-time Meko Cloud setup: checks the connection, lists tools, creates (or finds) the datapack and uploads the knowledge base.
// Usage: MEKO_API_KEY=mko_tkn_... node scripts/meko-setup.js
import { MekoMcp } from "../src/stores/meko-mcp.js";
import { seedKnowledge } from "../src/app.js";
const name = process.env.MEKO_DATAPACK_NAME || "ledgermind-contextcon";
const m = new MekoMcp({ apiKey: process.env.MEKO_API_KEY });
const tools = await m.listTools(); console.log("Meko tools available:", (tools.tools || []).map(t => t.name).join(", "));
let dp = process.env.MEKO_DATAPACK_ID;
if (!dp) {
  const found = await m.callTool("datapack_search", { name, limit: 5 });
  dp = (found.datapacks || [])[0]?.datapack_id;
  if (!dp) { const c = await m.callTool("datapack_create", { name }); dp = c.datapack_id || c.data?.datapack_id; console.log("created datapack", name, dp); }
  else console.log("found datapack", name, dp);
}
m.datapackId = dp;
console.log("knowledge upload:", JSON.stringify(await seedKnowledge(m)).slice(0, 400));
console.log("\nAdd to your environment:\nMEKO_DATAPACK_ID=" + dp);
