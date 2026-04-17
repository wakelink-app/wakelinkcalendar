/**
 * Root Vercel serverless shim: deploy from repo root so GET /api/zoho/health works
 * without setting Vercel "Root Directory" to payments-api.
 */
export { default } from '../../payments-api/api/zoho/health.mjs';
