export type User = { id: number; email: string; role: 'user' | 'admin' };
export type Event = { id: number; code: string; name: string; venue: string; category: string; startsAt: string; priceCents: number; seatsAvailable: number };
export type Booking = { id: number; userId: number; eventId: number; tickets: number; totalCents: number; bookedAt: string; status: 'confirmed' | 'cancelled'; eventName: string; startsAt: string };
export type Auth = { user: User; token: string };
const base = import.meta.env.VITE_API_URL || 'http://localhost:3001';
export async function api<T>(path: string, method = 'GET', body?: unknown, token?: string): Promise<T> {
  let response: Response;
  try { response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('Could not reach the API. Check that the backend is running.'); }
  const data = response.status === 204 ? null : await response.json();
  if (!response.ok) throw new Error(data?.error || `Request failed (${response.status})`);
  return data as T;
}
export const money = (cents: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(cents / 100);
export const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
