# MotusAI Seed 0.3.33

Add Agent goal execution, with improvements to mode switching, conversation history, and tool image display.

## New

- **Goal execution**: Record acceptance criteria, track task progress, and pause, resume, or cancel goal tasks.
- **Mode switching**: Chat tasks that need work tools can request a switch to Work mode and continue the original request after approval.

## Improvements

- **Conversation history**: More accurately associate each turn with its progress messages, tool results, and final reply, with additional tool source information.

## Fixes

- **Tool images**: Fixed text-only models being unable to reference and display images or QR codes returned by tools.
- **Workbench attachments**: Fixed enterprise dataset attachment reads being incorrectly blocked by permission checks.

## Usage notes

- **Integration compatibility**: Goal execution and mode switching require support for the corresponding interactions in the connecting app.
