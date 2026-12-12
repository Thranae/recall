import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import path from 'path';

// Load environment variables before initializing db
dotenv.config();

import fs from 'fs';
import { initDatabase } from './db';
import { startPersistentBackgroundWorker } from './services/processingQueue';
import { startAutopayWorker } from './services/autopayService';
import authRoutes from './routes/authRoutes';
import screenshotRoutes from './routes/screenshotRoutes';
import searchRoutes from './routes/searchRoutes';
import testDataRoutes from './routes/testDataRoutes';
import subscriptionRoutes from './routes/subscriptionRoutes';
import { securityHeaders, isOriginAllowed, createRateLimiter } from './config/security';

const app = express();
const PORT = process.env.PORT || 5000;
app.set('trust proxy', 1);
app.disable('x-powered-by');

// Initialize Database & Tables
initDatabase();

// Global Security & Middleware
app.use(securityHeaders);
app.use(cors({
  origin(origin, callback) {
    if (isOriginAllowed(origin)) {
      callback(null, true);
    } else {
      callback(new Error(`Origin ${origin} not allowed by CORS`));
    }
  },
  credentials: true,
}));
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ extended: true, limit: '25mb' }));

const apiLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 300,
  message: 'Too many requests from this IP. Please slow down.',
  keyPrefix: 'recall-api',
});
app.use('/api', apiLimiter);

// Health Check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'online',
    app: 'RECALL API',
    version: '1.0.0',
    timestamp: new Date().toISOString(),
    ai_vision_active: Boolean(process.env.GEMINI_API_KEY || process.env.MISTRAL_API_KEY || process.env.OPENROUTER_API_KEY),
    ai_providers: {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      mistral_pixtral: Boolean(process.env.MISTRAL_API_KEY),
      openrouter_gpt4o: Boolean(process.env.OPENROUTER_API_KEY),
      groq_lpu: Boolean(process.env.GROQ_API_KEY),
    },
    mode: process.env.VERCEL ? 'serverless' : 'persistent-server',
  });
});

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/subscription', subscriptionRoutes);
// Standard Checkout direct aliases
app.use('/api', subscriptionRoutes);
app.use('/api/screenshots', screenshotRoutes);
app.use('/api/search', searchRoutes);
app.use('/api/test-data', testDataRoutes);

// Static frontend serving for persistent server production mode (Express 5 compatible wildcard fallback)
const distPath = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(distPath) && !process.env.VERCEL) {
  app.use(express.static(distPath));
  app.use((req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (req.path.startsWith('/api')) return next();
    if (req.method !== 'GET') return next();
    res.sendFile(path.join(distPath, 'index.html'));
  });
}

// Global Error Handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled Server Error:', err);
  res.status(err.status || 500).json({
    error: err.message || 'Internal Server Error',
  });
});

// Start Server (when not running in Vercel Serverless environment)
if (!process.env.VERCEL) {
  app.listen(PORT, () => {
    console.log(`🚀 RECALL Server running on http://localhost:${PORT}`);
    console.log(`📡 Storage Path: ${path.resolve(process.cwd(), process.env.STORAGE_PATH || './uploads')}`);
    // Start continuous autonomous background AI worker on persistent server
    startPersistentBackgroundWorker();
    // Start automated recurring autopay deduction engine
    startAutopayWorker();
  });
}

export default app;

