import "dotenv/config";
import { attachApiErrorHandlers, createBackendApp } from "./app.ts";

const app = createBackendApp();
attachApiErrorHandlers(app);

const PORT = Number(process.env.PORT || 8080);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`GIAO-AN-UPDATE-AI Backend running on port ${PORT}`);
});
