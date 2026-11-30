import express from "express";
import cors from 'cors';
import helmet from 'helmet';
import APIHandler from "./routes/apihandler.route";
import apiLog from "./middleware/log";
import {errorHandler} from "./middleware/error";
import path from 'path';
import { rateLimit } from 'express-rate-limit';
import multer from "multer";

const app = express();

app.set('trust proxy', 1);

app.use(cors());
app.use(express.json());
app.use(apiLog);
app.use(express.urlencoded({ extended: true }));
app.use(helmet({
    contentSecurityPolicy: false,
}));

const limiter = rateLimit({
    windowMs: 15 * 60 * 1000, // 15 minutes
    limit: 100, // Limit each IP to 100 requests per window
    standardHeaders: 'draft-7', // Return rate limit info in the `RateLimit` header
    legacyHeaders: false, // Disable the `X-RateLimit-*` headers
    message: { error: 'Too many requests, please try again later.' },
});

const publicDirectory = path.join(__dirname, "public");

app.use(express.static(publicDirectory));

app.use("/api", limiter, APIHandler);

app.get("/", (req, res, next) => {
    res.sendFile(path.join(__dirname, "public/studly.html"));
});

// Add a not-found handler before the general error handler.
app.use((req, res) => {
    res.status(404).json({
        success: false,
        error: true,
        msg: "Route not found",
        code: 404,
        call: {
            method: req.method,
            endpoint: req.originalUrl,
        },
        time: new Date().toISOString(),
    });
});

app.use(errorHandler);

export default app;