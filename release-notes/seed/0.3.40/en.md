# MotusAI Seed 0.3.40

Improves workbench operation, cloud development, and agent sessions.

## New

- **Cloud function development**: Develop, invoke, and manage cloud functions in workbenches, and include function source when importing or exporting. Cloud features require a supporting enterprise connector.
- **Background operation**: Enable background operation individually for workbenches that need to keep running.

## Improvements

- **Agent sessions**: Improves session control, skill use, attachments, and conversation titles.
- **Workbenches and organizations**: Improves enterprise data source selection, workbench management, and the organization debugging view.
- **Runtime stability**: Improves activity record processing and workbench resource management.

## Fixes

- **Workbench voice**: Improves real-time voice connections and error handling.
- **External clients**: Removes an unnecessary notification when an external client uses a plugin.

## Usage notes

- **Background pages**: Workbenches without background operation enabled stop after being idle in the background. Enable background operation in the workbench menu when needed.
- **SDK interfaces**: The Edge business flow interface has been replaced by the cloud function interface. Developers using the previous interface need to update their calls.
