export type User = { id: number; email: string; role: 'user' | 'admin' };
export type Event = { id: number; code: string; name: string; venue: string; category: string; startsAt: string; priceCents: number; seatsAvailable: number };
export type Booking = { id: number; userId: number; eventId: number; tickets: number; totalCents: number; bookedAt: string; status: 'confirmed' | 'cancelled'; eventName: string; startsAt: string };
export type Auth = { user: User; token: string };
const base = import.meta.env.VITE_API_URL || 'http://localhost:3001';
export class ApiError extends Error {
  constructor(message: string, public readonly status: number) { super(message); }
}
export async function api<T>(path: string, method = 'GET', body?: unknown, token?: string): Promise<T> {
  let response: Response;
  try { response = await fetch(`${base}${path}`, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) }); }
  catch { throw new Error('Could not reach the API. Check that the backend is running.'); }
  if (response.status === 204) return null as T;
  let data: unknown;
  try { data = await response.json(); }
  catch { throw new ApiError(`Encore returned an unexpected response (${response.status}). Please try again.`, response.status); }
  if (!response.ok) {
    const detail = data && typeof data === 'object' && 'error' in data ? data.error : undefined;
    throw new ApiError(typeof detail === 'string' ? detail : `Request failed (${response.status})`, response.status);
  }
  return data as T;
}
export const money = (cents: number) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(cents / 100);
export const when = (iso: string) => new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
