import { serve } from "@hono/node-server";

import { createApp } from "./app.js";
import { loadServiceConfig } from "./env.js";

const config = loadServiceConfig(process.env);
if (!config.ok) {
  console.error(config.error.message);
  process.exit(1);
}

const { defaultMode, production, bank, port } = config.value;
serve({ fetch: createApp({ defaultMode, production, bank }).fetch, port }, () => {
  console.log("Haunted Bank *919# is listening.");
});
