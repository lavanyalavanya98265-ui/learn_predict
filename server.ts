import 'dotenv/config';
import express from 'express';
import path from 'node:path';
import { createServer as createViteServer } from 'vite';
import { initSchema, seedDatabaseIfEmpty, seedPhase2DataIfNeeded, getDataMode } from './server/db.ts';
import { getTrainedModel } from './server/ml/classifier.ts';
import authRoutes from './server/routes/auth.ts';
import adminRoutes from './server/routes/admin.ts';
import dataManagementRoutes from './server/routes/dataManagement.ts';
import facultyRoutes from './server/routes/faculty.ts';
import studentRoutes from './server/routes/student.ts';
import notificationsRoutes from './server/notifications.ts';
import realtimeRoutes from './server/realtime.ts';

async function startServer() {
  initSchema();
  seedDatabaseIfEmpty();
  getTrainedModel();
  seedPhase2DataIfNeeded();

  const app = express();
  const PORT = 3000;

  app.set('trust proxy', 1);
  app.use(express.json({ limit: '15mb' }));

  app.use('/api', (req, res, next) => {
    if (!req.path.startsWith('/events/stream')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, private');
      res.setHeader('Pragma', 'no-cache');
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ status: 'ok', app: 'LearnPredict' });
  });

  app.get('/api/system/mode', (_req, res) => {
    res.json(getDataMode());
  });

  app.use('/api/auth', authRoutes);
  app.use('/api/events', realtimeRoutes);
  app.use('/api/notifications', notificationsRoutes);
  app.use('/api/admin/data', dataManagementRoutes);
  app.use('/api/admin', adminRoutes);
  app.use('/api/faculty', facultyRoutes);
  app.use('/api/student', studentRoutes);

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`LearnPredict server running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start LearnPredict server:', err);
  process.exit(1);
});
