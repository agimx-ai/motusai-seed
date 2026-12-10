# MotusAI Seed 0.3.38

Improve workbench resource management, data access and migration, and SDK sandbox assets.

## Improvements

- **Workbench resource management**: Keep fewer workbench pages mounted, prioritizing the current and protected pages to reduce resource use across multiple workbenches.
- **Data access**: Reduce duplicate data requests and improve recovery after connection failures and workbench data refresh.
- **Legacy data migration**: Improve old schema detection and updates by record ID for more reliable migration retries.
- **SDK sandbox runtime**: Include prebuilt workbench sandbox assets in the SDK for desktop and web hosts to reuse.

## Usage notes

- **Background pages**: Older, unprotected workbench pages may be released and will reload when reopened.
