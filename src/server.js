// src/server.js
import "dotenv/config";
import express from "express";
import cors from "cors";

import webhookRoutes from "./routes/webhook.js";
import validateRoutes from "./routes/validate.js";

const app = express();

app.use(cors());
app.use(express.json({limit: "10mb" }));

//healthcheck simples
app.get("/health", (req, res) => res.json({success: true}));

app.use(webhookRoutes);
app.use(validateRoutes);

const port = Number(process.env.PORT || 3000);

app.listen(port, () => {
    console.log(`API rodando na porta ${port}`);
})