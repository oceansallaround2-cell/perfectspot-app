# Watch page mobile layout

## Goal
Make Watch Together comfortable on phones without changing its visual identity, desktop layout, or features.

## Changes
- Make the shared bottom navigation respect safe areas, leave page content clear, and temporarily hide while the Watch chat keyboard is open.
- Use mobile viewport changes and chat-input focus to respond to the on-screen keyboard without adding scroll jumps.
- Keep the player visible and compact while typing; keep chat messages independently scrollable and the message controls reachable above the keyboard.
- Preserve existing Drive, YouTube, synchronized playback, voice, room, and chat behavior.

## Validation
- Check the current preview/build diagnostics, then verify the Watch layout at desktop and mobile sizes, including chat-input focus and keyboard-like viewport resizing.
- Confirm the app build is clean and existing Watch controls remain present.