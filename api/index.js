// Vercel serverless entry. Uses the offline sandbox in /tmp unless MEKO_API_KEY is set.
import { createApp } from "../src/app.js";
const app = createApp();
export default function handler(req, res) { return app.handle(req, res); }
