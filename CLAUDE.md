@AGENTS.md

# Claude Code working rules
- Work in small increments: one vertical slice per session (spec rule → failing test → code → verify).
  Keep context usage under ~30%; if a slice would exceed that, split it.
- Do not rely on auto-compaction. Before context grows large or when a slice ends, write a hand-off summary
  to `.claude/handoff.md` (gitignored): goal, done, in progress, next step, open questions, failing tests.
  Start the next session by reading it.
- Follow strict Red-Green TDD for implementation, and use the `reviewer` agent
  (`.claude/agents/reviewer.md`) before proposing a commit for any slice touching money, stock or state.
- Run `pnpm typecheck && pnpm lint && pnpm test` before claiming a slice is done; paste the real result.
- **Commit gate:** never run `git commit` / `git push` on your own. Show `git status` and the draft
  Conventional Commit message, wait for explicit approval, and add no AI co-author trailers.
