# MotusAI Seed 0.3.36

Improve workbench data migration, shared-access refresh, and inherited collection identification.

## Improvements

- **Legacy data migration**: Split uploads by both record count and data size to improve migration of records with large fields.
- **Shared workbench access**: Refresh cloud access permissions and links when opening a shared workbench to keep local state aligned with cloud authorization.
- **Inherited collection identification**: Clearly identify collections inherited from upstream workbenches in AI building context, helping reuse existing shared data structures.
