# Contributing

Thanks for contributing to Retry Contract.

## Development setup

Use Node.js 24 or later. There are no external runtime or development dependencies.

```bash
npm test
npm run demo
npm run verify:pack
```

## Reporting bugs

Provide a minimal synthetic fixture, Node.js version, OS, command, expected behavior, and observed result. Never include credentials, customer data, internal URLs, or proprietary source code.

## Pull requests

- Keep the core library small and dependency-free.
- Preserve backwards compatibility for `checkRetries({ send, count })` unless proposing a major version change.
- Add a regression test that fails without your fix.
- Update `index.d.ts`, `README.md`, and `CHANGELOG.md` for API or behavior changes.
- Run `npm test`, `npm run demo`, and `npm run verify:pack` before submitting.

Contributions are licensed under the [MIT License](LICENSE).
