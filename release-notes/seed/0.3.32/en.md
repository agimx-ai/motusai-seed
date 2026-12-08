# MotusAI Seed 0.3.32

Add workbench attachment access and external channel publishing settings, with improvements to cloud publishing and popover interactions.

## New

- **Workbench attachments**: Use the SDK to read enterprise dataset attachments for image and PDF previews or file downloads. Requires a compatible data connector.
- **External workbenches**: Configure cloud workbench visibility and access permissions independently for each enabled external channel.

## Improvements

- **Cloud publishing**: Detect local changes awaiting synchronization and show a publish-update action in the header. Publish smaller bundles and avoid uploading binary files as text.
- **Popover interactions**: Improved positioning during window resizing, width-change animations, and dismissal when clicking outside.

## Fixes

- **Cloud workbench recovery**: Republish or remove an outdated cloud link when the remote record is missing, while keeping the local workbench. Fixed the published state failing to update immediately after republishing.
