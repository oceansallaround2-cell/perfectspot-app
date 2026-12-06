# Smoothness and performance pass

## Goal
Make Perfect Spot feel more responsive on phones and desktop without changing its features, navigation, colors, or established layout.

## Work
- Reduce expensive repeated painting from the fixed background, glass blur, and global tap ripple, especially on mobile.
- Prevent Watch Together chat and keyboard updates from moving the page or doing unnecessary layout work.
- Review media loading and repeated requests in existing pages; make only safe lazy-loading or request-reuse improvements.
- Keep the existing romantic visual identity and every current Watch, chat, voice, Drive, and account flow intact.

## Technical details
- Prefer CSS press feedback over dynamically adding/removing ripple elements.
- Scope chat scrolling to its message list and keep viewport updates change-based.
- Use existing signed-URL batching and media helpers where available; do not alter file quality or access rules.
- Verify the production build and exercise the main preview flows at desktop and mobile sizes.
