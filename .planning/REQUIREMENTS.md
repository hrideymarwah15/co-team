# Requirements

List the high‑level functional and non‑functional requirements for the project. Each requirement should be a concise statement that can be traced to tasks in `TASKS.md`.

## Functional Requirements
- **FR‑001**: The system must support persistent planning files that survive VS Code restarts.
- **FR‑002**: Provide commands to create new projects, plan, execute, verify, resume, and complete milestones.
- **FR‑003**: Enable role‑based agent modes (Architect, Planner, Builder, Reviewer, Project Manager) with clear responsibilities.
- **FR‑004**: Store project context in `project-context.md` for state reconstruction.
- **FR‑005**: Generate automatic documentation (ARCHITECTURE.md, ROADMAP.md, etc.) from planning artifacts.

## Non‑Functional Requirements
- **NFR‑001**: All files must be plain markdown for easy version control.
- **NFR‑002**: The workflow must be usable on any OS supported by VS Code.
- **NFR‑003**: No external dependencies beyond the installed GSD‑Core runtime.
- **NFR‑004**: Sensitive data (e.g., API keys) must be stored only in environment variables, not in markdown files.

## Traceability
Each requirement will be referenced in `TASKS.md` using its identifier (e.g., `FR‑001`).