# i18n-loader CR Benchmark

Sanitized TypeScript i18n loader library for evaluating AI Code Review tools side-by-side:
- `main`: 4.0 baseline + Chinese AI review rules (`.coderabbit.yaml`, `.pr_agent.toml`, `REVIEW.md`)
- `exam-a-buggy`: Exam A (initial draft with real concurrency/state-machine/cache bugs for blind bug-hunt testing)
- `exam-b-final`: Exam B (fixed & refactored 4.1 release for architecture clarity and false-positive testing)
