import { createApp } from "./app.js";
import { createDb } from "./db/schema.js";
import { DB_PATH, PORT } from "./config.js";

const db = createDb(DB_PATH);
const app = createApp(db);

app.listen(PORT, () => {
  console.log(`shortlink listening on http://localhost:${PORT}`);
});
