# Decisions

Record of architectural and technical decisions made during the project. Each entry follows the ADR format.

## ADR-001: Choose GSD‑Core as the workflow engine
- **Status**: Accepted
- **Date**: 2026‑06‑07
- **Context**: Need a meta‑prompting, context‑engineered workflow that integrates with multiple AI agents.
- **Decision**: Use `@opengsd/gsd-core@latest` installed globally and configured for the Roo workspace.
- **Consequences**:
  - ✅ Unified command interface (`gsd‑new‑project`, etc.)
  - ✅ Extensible agent modes
  - ⚠️ Requires Node.js environment (already present)

## ADR-002: Store planning artifacts as markdown
- **Status**: Accepted
- **Date**: 2026‑06‑07
- **Context**: Simplicity, version control friendliness, and readability in VS Code.
- **Decision**: All planning documents (`PROJECT.md`, `REQUIREMENTS.md`, `ROADMAP.md`, `STATE.md`, `DECISIONS.md`, `TASKS.md`) are plain markdown files under `.planning/`.
- **Consequences**:
  - ✅ Easy diffing and review
  - ✅ No binary format dependencies
  - ⚠️ Limited to text‑based representation

*Add new decisions as the project evolves.*