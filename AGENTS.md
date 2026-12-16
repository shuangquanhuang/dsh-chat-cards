# Repository rules

This is a local DSH web client plugin (`@local/dsh-html-preview`) that renders read-only `show_chat_preview` cards and an optional sandboxed HTML preview in the chat turn tail.

## User requirements to preserve

1. **Replay is turn-scoped and fail-safe.** Reconstruct cards from the conversation event window for the current session binding: native `tool/result` entries (append only, non-error), and successful `tool/ptc-dispatch` entries, grouped by their attributed turn. Show multiple cards per turn and multiple turns. Never show cards before the turn slot is closed. A malformed event, bad payload, or bad sequence number must be skipped without losing other cards; cards with the same legal sequence number must appear once. When a paginated window is prepended or replaced, re-project from the new snapshot so associations that arrive later (tool calls / root call turn) recover and stale cards disappear.

2. **Card interaction is permission-bound, isolated, and duplicate-safe.** Read-only users can still view titles and open HTML previews. Rendering and every write-action entry point (choice buttons, confirm, iframe messages) must use the same host `ctx.remoteAccess.source('session', sessionId, 'session/prompt')` permission source and live checks. Opening or closing the read-only preview stays available without prompt permission. Revoking access immediately invalidates old operations and any pending confirmation; restoring access never revives a confirmation that was invalidated. Interaction state (in-flight, pending, success, failure) is scoped to the exact session binding + card + action: replacing a binding for the same session id starts fresh, late receipts from an old binding never mutate a new card, in-flight or already-successful actions cannot send twice, failed actions can be retried, and other actions/cards remain independent. Continue to rely on the host's final authorization in `session.prompt`; do not bypass it.

Keep the iframe security boundary intact: sandbox `allow-scripts` only, opaque-origin (`event.origin === 'null'`) frame-source check, exact message shape `{channel, token, action}` with an ephemeral nonce (rotated when prompt permission changes), CSP with no network/default sources, allowlisted HTML/buttons, and action IDs validated against the card's actions.

## Build and test rules

- Node 22; no new runtime or dev dependencies. Pure ESM sources: `index.js`, `protocol.js`, `frame.js`, `ui.js`.
- `ui.js` is the plugin source. `client.js` is a generated bundle: `node build.mjs` inlines `protocol.js` and `frame.js` at the `/* Shared preview code */` marker. Edit the sources, never hand-edit `client.js`; run `npm run build` and commit the regenerated `client.js` together with sources.
- `npm test` (or `node --test`) must pass. Tests live in `preview.test.js`; they exercise host tool validation, pure protocol/frame helpers, and the generated `client.js` registration/runtime behavior. Add regression coverage for each behavior change, using synthetic event fixtures and a stub `session.prompt`; never send real prompts or touch a live session.
- Before committing run `npm test`, `npm run build`, verify a rebuild leaves `client.js` byte-identical, then `git diff --check`. Keep `main` deployable; work on an isolated worktree/branch and merge only after tests pass.
