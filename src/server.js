import http from "node:http";
import { createApp } from "./app.js";
const app = createApp();
const port = +(process.env.PORT || 3000);
http.createServer(app.handle).listen(port, () => console.log("LedgerMind on http://localhost:" + port + " (backend: " + app.ctx.name + ")"));
