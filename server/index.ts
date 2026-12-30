import { createApp } from "./app.js";

const PORT = Number(process.env.PORT || 3001);
createApp().listen(PORT, "127.0.0.1", () => {
  console.log(`QuackLens API listening on http://localhost:${PORT}`);
});
