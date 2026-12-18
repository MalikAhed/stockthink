# Changelog

## Unreleased

### Game review

- Added a playable example, PGN file input and a shortcut to the largest swing in a game. The review workspace now uses a light theme, local fonts and bundled pieces.
- Separated the opponent’s reply from the suggested alternative. Both can be played through from the correct position. Optional AI wording appears separately.
- Fixed custom starting move numbers, stale worker results, cross-tier cache reuse and incomplete engine iterations. Added regression positions for Scholar’s mate and the Opera Game.
- Switched opening identification to the local book. Removed the single-game rating estimate and stopped storing new API keys in local storage.

### Performance

- Deferred the opening book and live 3D presentation. Capped full-game searches at two workers, each with 16 MiB of search hash.
- Kept move buttons and the evaluation graph in place during navigation. Cancelled obsolete searches when switching games.

### Development

- Added a browser smoke test to the deployment checks. Puzzle recall history is written only when `RECORD_RECALL=1`.
- The existing release workflow publishes a GitHub release for version tags matching `v*`.

## Earlier work

- Separated the interface, analysis code and test fixtures into `frontend/`, `backend/` and `self-improvement/`, respectively.
- Added a development editor and TypeScript error overlay.
