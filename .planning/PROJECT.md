# Project Overview

This is the GSD-Core (Get Shit Done) workflow system.

## Goals
1. Persistent planning that survives context resets.
2. Reusable commands, modes, and project memory.
3. Native integration with Roo Code.
4. Persistent state management for long-running projects.

## Status
- **Phase**: Setup Complete
- **Last Updated**: 2026-06-07
- **Next Action**: Populate REQUIREMENTS.md

## Structure
- `.planning/` — planning documents
- `.roo/` — Roo Code specific configuration
- `.roo/modes/` — agent mode definitions
- `.roo/commands/` — command definitions
- `.roo/memory/` — project context memory

## Usage
Start by running `/new-project` to initialize a new project.