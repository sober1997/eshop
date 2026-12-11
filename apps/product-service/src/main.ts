import express from "express";
import cors from "cors";
import { errorMiddleware } from "@packages/error-handler/error-middleware"; // to import file in other project, we need to add it in include field in tsconfig.app.json
import cookieParser from "cookie-parser";
import { z } from "zod";
import {
  httpEnv,
  jwtEnv,
  loadEnv,
  mongoEnv,
  } from "@packages/libs/config";
import router from "./routes/product.routes";
import "./jobs/product-crone.job"; // Import the cron job to start it when the server starts

import swaggerUi from "swagger-ui-express";
const swaggerDocument = require("./swagger-output.json");
const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  ...jwtEnv,
  PORT: z.coerce.number().int().default(6003),
});
const host = config.HOST;
const port = config.PORT;

const app = express();

app.use(
  cors({
    origin: config.CORS_ORIGINS,
    allowedHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);

app.use(express.json({ limit: "100mb" }));
app.use(express.urlencoded({ limit: "100mb", extended: true }));
app.use(cookieParser());

app.get("/", (req, res) => {
  res.send({ message: "Hello Product API" });
});

//  Routes

app.use("/docs", swaggerUi.serve, swaggerUi.setup(swaggerDocument));
app.get("/docs-json", (req, res) => {
  res.json(swaggerDocument);
});

app.use("/api", router);

app.use(errorMiddleware);

const server = app.listen(port, () => {
  console.log(`Product service is running at http://${host}:${port}/api`);
  console.log(`Swagger Docs available at http://${host}:${port}/docs`);
});

server.on("error", (err) => {
  console.log("Server Error:", err);
});
