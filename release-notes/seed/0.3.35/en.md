# MotusAI Seed 0.3.35

Improve workbench flow editing and context, with a unified Edge SDK entry point and integration documentation.

## New

- **Flow definition inspection**: AI can read the latest flow definition before modifying its existing configuration.
- **Flow output schemas**: Declare output schemas when creating or updating API flows so frontend code and AI can understand returned fields.

## Improvements

- **Flow context**: Provide AI with flow descriptions, input and output fields, and background automation trigger conditions and enabled states.
- **Unified Edge SDK**: Unify the entry point for data, files, flows, and schema clients, with integration guidance and usage examples.

## Usage notes

- **SDK entry point change**: Use `@motus-ai/seed-sdk/edge`. Callers using `@motus-ai/seed-sdk/edge-sdk` from the previous version must update their imports.
- **Service compatibility**: Flow inspection and editing require a compatible Edge service and connector.
