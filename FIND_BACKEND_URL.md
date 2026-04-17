# Find Your Backend URL

## Quick Method: Check Vercel Dashboard

1. **Go to Vercel Dashboard**: https://vercel.com/dashboard
2. **Find your backend project**: Look for project named "wakelink" (or similar)
3. **Click on the project**
4. **Copy the deployment URL** from the top of the page
   - It will be something like: `https://wakelink-xyz123.vercel.app`
   - Or: `https://wakelink.vercel.app` (if it's the main project)

## Test Health Endpoint

Once you have your backend URL, test it:

```bash
# Replace with your actual backend URL
curl https://wakelink.vercel.app/health
```

**Expected Response:**
```json
{"status":"ok","timestamp":"2024-01-01T00:00:00.000Z"}
```

**If you get HTML 404:**
- The URL is wrong (might be pointing to frontend)
- Backend might not be deployed
- Check Vercel deployment logs

## Common Backend URLs

Based on your project setup, your backend URL might be:
- `https://wakelink.vercel.app` (if backend is in same project)
- `https://wakelink-api.vercel.app` (if separate project)
- `https://wakelink-backend.vercel.app` (if separate project)

## If Backend Not Deployed Yet

If you don't see a backend URL, deploy it:

```bash
cd backend
vercel --prod
```

This will show you the deployment URL after it completes.


