/**
 * Base URL for the FastAPI recognition & PDF catalogue backend.
 * In production on Vercel, requests route through the `/api/*` rewrite to the `api` service.
 * For local dev against a standalone backend, set `VITE_API_BASE_URL=http://127.0.0.1:8000`.
 */
export const API_BASE_URL: string =
  (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') || '/api';
