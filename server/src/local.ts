import { DatabaseSync } from 'node:sqlite';
import { TicketStore } from './store.ts';
import { createApp } from './http.ts';

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error('Set JWT_SECRET to at least 32 characters');
const db = new DatabaseSync(process.env.DB_PATH || 'tickets.db');
const store = new TicketStore(db);
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword) {
  try { store.register(adminEmail, adminPassword, 'admin'); console.log('Admin account created'); }
  catch (error) { if (!String(error).includes('already registered')) throw error; }
}
const port = Number(process.env.PORT || 3001);
createApp(store, secret).listen(port, () => console.log(`API listening on http://localhost:${port}`));
