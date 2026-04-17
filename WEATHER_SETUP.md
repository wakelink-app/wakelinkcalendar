# Live Weather on Home Screen

The home screen shows live weather at the top right using your current location.

## Setup

1. **Enable Weather API** in [Google Cloud Console](https://console.cloud.google.com):
   - APIs & Services → Library → search "Weather API"
   - Enable it for your project

2. **API key** – Uses `EXPO_PUBLIC_GOOGLE_MAPS_API_KEY` from `.env` (same as Maps).

3. **Location** – Weather is fetched for the user's current GPS location. Location permission is required.

## Notes

- Weather updates when the home screen loads
- Uses imperial units (Fahrenheit)
- If the API key is missing or Weather API is not enabled, the widget shows nothing
