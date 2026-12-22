# Agent Guidelines

- Keep it simple and short. Don't overwrite what you don't need to.
- Use TDD: write tests first, then implement to make them pass.
- Test all changes before considering them done.
- Keep commits small and focused with clear context.
- Open a pull request after each complete task.
- After opening a PR, update the GitHub project item status to **IN REVIEW**.
- After a PR is merged, update the GitHub project item status to **DONE**.
- Follow [Conventional Commits](https://www.conventionalcommits.org/en/v1.0.0/) for all commit messages.
- Spawn more agents to each task if needed
- Keep the README screenshots current: redraw them with `scripts/readme-shots.mjs` whenever the UI changes and before every release.

## Conventional Commits

Format:

```
<type>[optional scope]: <description>

[optional body]

[optional footer(s)]
```

Types:

- `feat` - new feature (MINOR version bump)
- `fix` - bug fix (PATCH version bump)
- `docs` - documentation only
- `style` - formatting, no code change
- `refactor` - restructure without behavior change
- `perf` - performance improvement
- `test` - adding/fixing tests
- `build` - build system or dependencies
- `ci` - CI configuration
- `chore` - other changes not modifying src/test

Breaking changes: append `!` after type (e.g. `feat!:`) or add `BREAKING CHANGE:` footer.
