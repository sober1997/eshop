import express from "express";
import cors from "cors";
import { errorMiddleware } from "../../../packages/error-hanlder/error-middleware"; // to import file in other project, we need to add it in include field in tsconfig.app.json
import cookieParser from "cookie-parser";
const host = process.env.HOST ?? "localhost";
const port = process.env.PORT ? Number(process.env.PORT) : 6001;

const app = express();

app.use(
  cors({
    origin: ["http://localhost:3000"],
    allowedHeaders: ["Authorization", "Content-Type"],
    credentials: true,
  }),
);

app.use(express.json());
app.use(cookieParser());

app.get("/", (req, res) => {
  res.send({ message: "Hello API" });
});

app.use(errorMiddleware);

const server = app.listen(port, () => {
  console.log(`Auth service is running at http://${host}:${port}/api`);
});

server.on("error", (err) => {
  console.log("Server Error:", err);
});
