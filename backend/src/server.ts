import express, { Express } from 'express';
import cors from 'cors';
import compression from 'compression';
import { validateEnv, getEnv } from './config/env';
import { connectDatabase, disconnectDatabase } from './config/database';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import authRoutes from './routes/auth';
import incomeRoutes from './routes/income';
import recruitmentRoutes from './routes/recruitment';
import peopleRoutes from './routes/people';
import proposalRoutes from './routes/proposals';
import payrollRoutes from './routes/payroll';
import orgRoutes from './routes/org';
import mastersRoutes from './routes/masters';
import expenseRoutes from './routes/expenses';
import leaveRoutes from './routes/leave';
import attendanceRoutes from './routes/attendance';
import iclockRoutes from './routes/iclock';
import selfServiceRoutes from './routes/selfService';
import platformRoutes from './routes/platform';
import { seedPlatformOwner, seedPlans } from './services/platform';

// Initialize Express app
const app: Express = express();

// Attendance readers. Ahead of the body parsers and CORS: they send plain text,
// and have their own limits and error replies.
app.use(['/iclock', '/d/:key/iclock'], iclockRoutes);

// Middleware
// Gzip responses — list payloads shrink ~80%, the biggest win on slow links
app.use(compression());
// 12mb: photos/logos/PO documents travel as base64 data URIs in JSON bodies
app.use(express.json({ limit: '12mb' }));
app.use(express.urlencoded({ limit: '12mb', extended: true }));

// CORS Configuration
// CORS_ORIGIN may list several origins separated by commas, e.g. the custom
// domain plus the host's default URL. The first one is the app's own address
// (notifications use it for links), so put the main domain first.
const allowedOrigins = getEnv().CORS_ORIGIN
  .split(',')
  .map(o => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);
const corsOptions = {
  origin: allowedOrigins.length === 1 ? allowedOrigins[0] : allowedOrigins,
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  exposedHeaders: ['Content-Disposition', 'X-File-Name', 'X-Included', 'X-Skipped', 'X-Created-Count'],
};
// Behind the host's proxy the caller's address is in X-Forwarded-For.
// TRUST_PROXY is the number of proxies in front (1 on the usual hosts);
// without it every caller would look like the proxy itself.
app.set('trust proxy', Number(process.env.TRUST_PROXY ?? (process.env.NODE_ENV === 'production' ? 1 : 0)));

app.use(cors(corsOptions));

// Health check endpoint
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// API Routes
app.get('/api', (req, res) => {
  res.json({
    message: 'Aveon HR API v1',
    version: '1.0.0',
    documentation: '/api/docs',
    endpoints: {
      auth: '/api/auth',
      income: '/api/income',
    },
  });
});

// Mount routes
app.use('/api/auth', authRoutes);
app.use('/api/income', incomeRoutes);
app.use('/api/recruitment', recruitmentRoutes);
app.use('/api/people', peopleRoutes);
app.use('/api/proposals', proposalRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/org', orgRoutes);
app.use('/api/masters', mastersRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/self', selfServiceRoutes);
// Platform-owner console — sits above all tenants, its own auth scope
app.use('/api/platform', platformRoutes);

// 404 handler
app.use(notFoundHandler);

// Error handler (must be last)
app.use(errorHandler);

// Start server
async function startServer() {
  try {
    // Validate environment
    validateEnv();

    // Connect to database
    try {
      await connectDatabase();
      // Seed the first platform owner from env, once (no-op without env/when one exists)
      await seedPlatformOwner().catch(err => console.warn('⚠ Platform owner seed skipped:', err?.message));
      // Seed the default subscription tiers, once (never clobbers edited plans)
      await seedPlans().catch(err => console.warn('⚠ Plan seed skipped:', err?.message));
    } catch (dbError) {
      console.warn('⚠ Database connection delayed, will retry on first request');
    }

    // Start listening
    const port = getEnv().PORT;
    app.listen(port, () => {
      console.log(`
╔════════════════════════════════════════╗
║    Aveon HR API Server                 ║
║    Environment: ${getEnv().NODE_ENV.padEnd(16)}           ║
║    Port: ${port.toString().padEnd(28)}║
║    Status: Running                     ║
╚════════════════════════════════════════╝
      `);
    });
  } catch (error) {
    console.error('Failed to start server:', error);
    process.exit(1);
  }
}

// Handle graceful shutdown
process.on('SIGTERM', async () => {
  console.log('SIGTERM received, shutting down gracefully...');
  await disconnectDatabase();
  process.exit(0);
});

process.on('SIGINT', async () => {
  console.log('SIGINT received, shutting down gracefully...');
  await disconnectDatabase();
  process.exit(0);
});

// Start the server
startServer();

export default app;
