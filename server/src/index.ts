import { createApp } from './app.ts';
import { PostgresStore } from './postgres.ts';

const secret = process.env.JWT_SECRET;
if (!secret || secret.length < 32) throw new Error('Set JWT_SECRET to at least 32 characters');
const connectionString = process.env.DATABASE_URL || process.env.POSTGRES_URL;
if (!connectionString) throw new Error('Set DATABASE_URL for the production API');
const store = new PostgresStore(connectionString);
await store.init();
const adminEmail = process.env.ADMIN_EMAIL;
const adminPassword = process.env.ADMIN_PASSWORD;
if (adminEmail && adminPassword) {
  try { await store.register(adminEmail, adminPassword, 'admin'); console.log('Admin account created'); }
  catch (error) { if (!String(error).includes('already registered')) throw error; }
}
export default createApp(store, secret);
