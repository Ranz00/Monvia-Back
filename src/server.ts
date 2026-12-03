import express, { Request, Response } from "express";
import cors from "cors";
import dotenv from "dotenv";
import registerRoutes from "./routes/register.routes.js";
import { pool } from "./db.js";

dotenv.config();

const app = express();
const port = Number(process.env.PORT) || 3000;

app.use(express.json());
app.use(cors());

app.get("/health", async (_req: Request, res: Response) => {
  try {
    await pool.query("SELECT 1");
    return res.status(200).json({ status: "ok", database: "connected" });
  } catch (error) {
    console.error("Error en /health:", error);
    return res.status(500).json({ status: "error", database: "disconnected" });
  }
});

app.use("/api", registerRoutes);

app.listen(port, () => {
  console.log(`Servidor MonVia escuchando en http://localhost:${port}`);
});