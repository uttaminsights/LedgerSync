import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { db } from './db.js';
import { api } from './api.js';
import { seedDemo } from './seed.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 4000;

// First run: fill the app with demo data so there's something to look at.
if (!db.prepare('SELECT COUNT(*) c FROM accounts').get().c && process.env.LEDGERSYNC_NO_SEED !== '1') {
  const r = seedDemo();
  console.log(`  First run — seeded ${r.transactions} demo transactions (${r.auto} auto-matched, ${r.suggested} to review).`);
}

const app = express();
app.use(express.json({ limit: '15mb' }));
app.use('/api', api);

// In production (`npm run build && npm start`) the API also serves the built UI.
const dist = path.join(__dirname, '..', 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('/{*splat}', (_req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.listen(PORT, () => {
  console.log(`  LedgerSync API ready on http://localhost:${PORT}`);
});
