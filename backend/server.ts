import 'dotenv/config';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { connectToMongo, ensureMongoConnected, getDbStatus } from '../database/db.ts';
import adminRouter from './routes/admin.ts';
import authRouter from './routes/auth.ts';
import bankingRouter from './routes/banking.ts';
import chatRouter from './routes/chat.ts';
import invoicesRouter from './routes/invoices.ts';
import ledgerRouter from './routes/ledger.ts';
import profileRouter from './routes/profile.ts';
import supportRouter from './routes/support.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const projectRoot = path.resolve(__dirname, '..');

const PORT = Number(process.env.PORT || 3000);

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  app.use(express.json({ limit: '1mb' }));

  // Connect to MongoDB (defaults to local 127.0.0.1:27017) without blocking port 3000
  const initialConnect = connectToMongo();

  app.get('/api/health', async (_req, res) => {
    await initialConnect;
    await ensureMongoConnected();
    const dbStatus = getDbStatus();
    res.json({
      status: dbStatus.connected ? 'ok' : 'awaiting_database',
      db: dbStatus,
    });
  });

  app.post('/api/health/reconnect', async (_req, res) => {
    await connectToMongo();
    const dbStatus = getDbStatus();
    res.status(dbStatus.connected ? 200 : 503).json({
      status: dbStatus.connected ? 'ok' : 'awaiting_database',
      db: dbStatus,
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/admin', adminRouter);
  app.use('/api', ledgerRouter);
  app.use('/api', profileRouter);
  app.use('/api', bankingRouter);
  app.use('/api', invoicesRouter);
  app.use('/api', supportRouter);
  app.use('/api', chatRouter);

  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      root: projectRoot,
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(projectRoot, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`[PocketWise Lite] Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('[PocketWise Lite] Fatal server startup error:', err);
  process.exit(1);
});
