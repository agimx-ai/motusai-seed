# MotusAI Seed 0.3.29

Preserve model and thinking-level choices when creating a workbench, and improve initialization for the first cloud model call.

## Fixes

- **Model and thinking level**: Requests sent from the new-workbench page retain the selected model, thinking level, and build mode. Settings updates no longer unexpectedly reset these choices to their defaults.
- **First cloud call**: Improved initialization when using cloud models for the first time.

## Usage notes

- **Cloud service update**: The “plugin version has not been published” error on a fresh installation also requires the corresponding cloud service fix to take effect.
