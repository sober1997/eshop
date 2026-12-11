import express from "express";
import cors from "cors";
import proxy from "express-http-proxy";
import morgan from "morgan";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import cookieParser from "cookie-parser";
import { z } from "zod";
import { httpEnv, loadEnv, mongoEnv } from "@packages/libs/config";
import initializeSiteConfig from "./libs/initializeSiteConfig";

const config = loadEnv({
  ...httpEnv,
  ...mongoEnv,
  PORT: z.coerce.number().int().default(8080),
  AUTH_SERVICE_URL: z.string().url().default("http://localhost:6001"),
  PRODUCT_SERVICE_URL: z.string().url().default("http://localhost:6003"),
  RATE_LIMIT_MAX: z.coerce.number().int().positive().default(1000),
});

const app = express();
app.use(
  cors({
    origin: config.CORS_ORIGINS,
    allowedHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);

app.use(morgan("dev"));
// No body parsers here: the gateway forwards request bodies untouched, and
// each service enforces its own size limit.
app.use(cookieParser());
app.set("trust proxy", 1);

const limiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: config.RATE_LIMIT_MAX,
  message: { error: "Too many requests, please try again later!" },
  standardHeaders: true,
  legacyHeaders: true,
  keyGenerator: (req: any) => ipKeyGenerator(req.ip),
});

app.use(limiter);

// app.use("/assets", express.static(path.join(__dirname, "assets")));

app.get("/gateway-health", (req, res) => {
  res.send({ message: "Welcome to api-gateway!" });
});

app.use("/product", proxy(config.PRODUCT_SERVICE_URL));
app.use("/", proxy(config.AUTH_SERVICE_URL));

const port = config.PORT;
const server = app.listen(port, async () => {
  console.log(`Listening at http://localhost:${port}/api`);
  try {
    await initializeSiteConfig();
    console.log("Site configuration initialized successfully.");
  } catch (error) {
    console.error("Error starting server:", error);
  }
});
server.on("error", console.error);
