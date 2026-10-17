# Phase 2 · PR 4 — TypeScript/JavaScript parser → code graph

**Branch:** `phase2/ts-parser`

Step 2 of the scan pipeline (`pipeline/parse-graph.step.ts`). After fetch, every `.ts/.tsx/.js/
.jsx/.mjs/.cjs` file is parsed with the **TypeScript compiler's parser** (syntax only, no type
checker: fast, low memory, works without installing the repo's dependencies) and connected into
one graph:

- `code_symbols`: functions, classes, methods (incl. arrow-function class properties), interfaces,
  type aliases, enums, top-level variables; start/end line, exported, default export.
- `symbol_edges`: `CALLS`, `REFERENCES` (incl. JSX `<Component />` and type references),
  `EXTENDS`, `IMPLEMENTS`.
- `file_imports`: file → file dependencies inside the repo (external packages are skipped).

## How names are resolved (`graph/build-graph.ts`)

| Code                                    | Resolves to                                           |
| --------------------------------------- | ----------------------------------------------------- |
| `helper()` declared in the same file    | that declaration                                      |
| `import { a as b }`, default, `* as ns` | the exported declaration in the target file           |
| barrel files (`export * from`, `export { x } from`) | followed up to 8 levels                   |
| `this.m()` inside a class               | method `m` of that class                              |
| `this.users.find()` (NestJS DI)         | `find` on the class typed in the constructor/field    |
| `Foo.bar()`                             | static member of class `Foo` / member of namespace    |
| `require('./x')`, `import('./x')`       | file dependency; dynamic imports mark the module used |

Import specifiers resolve like TypeScript/Node (`graph/resolve-imports.ts`): relative paths with
extensions and `index` files, ESM `./x.js` → `x.ts`, tsconfig/jsconfig `baseUrl` + `paths`
(`@/components/…`, with `extends`), and workspace packages by `package.json` name
(`@repo/database`). References that can't be resolved are dropped: we only claim what the code
shows. Module-level usage (top-level calls) is kept in memory for dead-code analysis (PR 5).

## Numbers on real repos

| Repository         | Files | Symbols | Edges  | Time   | RSS    |
| ------------------ | ----- | ------- | ------ | ------ | ------ |
| Synapse (this one) | 221   | 673     | 1,216  | 0.4 s  | 165 MB |
| vercel/swr         | 266   | 598     | 900    | 0.4 s  | 177 MB |
| nestjs/nest        | 2,149 | 6,062   | 12,865 | 2.0 s  | 226 MB |

File contents are freed right after parsing; nothing but locations is stored.

## Code & tests

- `pipeline/graph/{types,parse-file,resolve-imports,build-graph}.ts`, `parse-graph.step.ts`.
- `typescript` moved from devDependencies to dependencies (it's used at runtime now).
- Unit: `parse-file.spec.ts`, `resolve-imports.spec.ts`, `build-graph.spec.ts`.
- E2E: `scan-pipeline.e2e-spec.ts` runs the step against Postgres and checks the stored graph.
