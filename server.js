import express from "express";
import dotenv from "dotenv";
import connectDB from "./config/db.js";
import router from "./routes/mainRoute.js";
import cors from "cors";
import dns from "node:dns";

// Fix MongoDB Atlas SRV DNS resolution
dns.setServers(["8.8.8.8", "1.1.1.1"]);

dotenv.config();

connectDB();
const app = express();
// --- Allowed Frontends ---
const allowedOrigins = [
  "https://testpro-exams.vercel.app", // live frontend
  "http://localhost:3000", // local dev
  "http://localhost:3001", // local dev
];

app.use(
  cors({
    origin: allowedOrigins,
  }),
);
app.use(express.json());
app.use("/api", router);

const PORT = process.env.PORT || 5000;
app.listen(PORT, () => console.log(`Server running on port ${PORT}`));
