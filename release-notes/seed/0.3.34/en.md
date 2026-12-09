# MotusAI Seed 0.3.34

Unify workbench data, file, and flow APIs, with Edge-managed storage and legacy data migration.

## New

- **Unified Edge SDK**: Reuse consistent data query and mutation, file upload and read, and flow execution APIs across desktop, web, and other integrations.
- **Legacy data migration**: Detect local SQLite data in older workbenches and manually migrate it to Edge-managed collections, keeping a local backup after successful migration.

## Improvements

- **Workbench building**: AI building now uses unified data and flow tools. Improved cloud draft creation and added an option to clean up associated cloud data when deleting a workbench.
- **Interface guidance**: Updated storage guidance and added Chinese and English messages for migration and deletion confirmation.

## Usage notes

- **Storage changes**: Local SQLite business-data writes are disabled. Persistent business data and flows require a compatible Edge service and connector. Without Edge, new workbenches support pages without persistent storage.
