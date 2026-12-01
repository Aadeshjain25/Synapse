import { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';
import ts from 'typescript';

import { findApiCalls } from './api-calls';
import { parsePython } from './python/parse-python';
import { isPythonPath } from './python/resolve-python';
import { fingerprint } from './fingerprint';
import { textWords } from './words';
import type {
  FileAnalysis,
  ImportBinding,
  ParsedReference,
  ParsedSymbol,
  ReferenceTarget,
} from './types';

/**
 * Parses one TypeScript/JavaScript file with the TypeScript compiler's parser
 * (syntax only, no type checker: fast, low memory, works on any repo without
 * installing its dependencies). Python files go to parsePython, which returns
 * the same shape. Produces declarations, imports/exports and
 * the references each declaration makes. Names are resolved across files
 * later, in build-graph.ts.
 */
export function parseFile(path: string, content: string): FileAnalysis {
  if (isPythonPath(path)) return parsePython(path, content);
  const sfc = /\.(vue|svelte)$/.test(path);
  const sourceFile = ts.createSourceFile(
    path,
    sfc ? scriptBlocks(content) : content,
    ts.ScriptTarget.Latest,
    true,
    scriptKind(path),
  );
  return new FileParser(sourceFile, path.endsWith('.d.ts')).run();
}

/**
 * The <script> blocks of a Vue/Svelte single-file component, with every other
 * line blanked so line numbers still match the file. Template and style are
 * not code the graph can parse.
 */
export function scriptBlocks(content: string): string {
  const lines = content.split('\n');
  let inScript = false;
  return lines
    .map((line) => {
      if (!inScript) {
        const open = /^\s*<script\b[^>]*>(.*)$/.exec(line);
        if (!open) return '';
        inScript = !/<\/script>/.test(open[1]);
        return inScript ? open[1] : open[1].replace(/<\/script>.*$/, '');
      }
      const close = line.indexOf('</script>');
      if (close < 0) return line;
      inScript = false;
      return line.slice(0, close);
    })
    .join('\n');
}

function scriptKind(path: string): ts.ScriptKind {
  if (path.endsWith('.tsx')) return ts.ScriptKind.TSX;
  if (path.endsWith('.jsx')) return ts.ScriptKind.JSX;
  if (/\.(c|m)?js$/.test(path)) return ts.ScriptKind.JS;
  return ts.ScriptKind.TS;
}

const hasModifier = (node: ts.Node, kind: ts.SyntaxKind): boolean =>
  !!ts.canHaveModifiers(node) &&
  !!ts.getModifiers(node)?.some((m) => m.kind === kind);

const decoratorNames = (node: ts.Node): string[] => {
  if (!ts.canHaveDecorators(node)) return [];
  return (ts.getDecorators(node) ?? []).map((d) => {
    const expr = ts.isCallExpression(d.expression)
      ? d.expression.expression
      : d.expression;
    return ts.isIdentifier(expr)
      ? expr.text
      : ts.isPropertyAccessExpression(expr)
        ? expr.name.text
        : '?';
  });
};

const isFunctionLike = (
  node: ts.Node | undefined,
): node is ts.ArrowFunction | ts.FunctionExpression =>
  !!node && (ts.isArrowFunction(node) || ts.isFunctionExpression(node));

/** The executable body of a function-like declaration, if any. */
function bodyOf(node: ts.Node): ts.Node | undefined {
  if (
    ts.isFunctionDeclaration(node) ||
    ts.isMethodDeclaration(node) ||
    ts.isGetAccessorDeclaration(node) ||
    ts.isSetAccessorDeclaration(node) ||
    ts.isFunctionExpression(node) ||
    ts.isArrowFunction(node)
  ) {
    return node.body;
  }
  if (ts.isVariableDeclaration(node) || ts.isPropertyDeclaration(node)) {
    const init = node.initializer;
    if (isFunctionLike(init)) return init.body;
    if (init && ts.isCallExpression(init)) {
      const fn = init.arguments.find((a) => isFunctionLike(a));
      return fn ? (fn as ts.ArrowFunction).body : undefined;
    }
  }
  if (ts.isBinaryExpression(node) && isFunctionLike(node.right)) {
    return node.right.body;
  }
  return undefined;
}

/** Router methods that register a route or middleware. */
const ROUTE_METHODS = new Set([
  'get',
  'post',
  'put',
  'patch',
  'delete',
  'del',
  'all',
  'options',
  'head',
  'use',
]);

class FileParser {
  private readonly analysis: FileAnalysis = {
    symbols: [],
    imports: [],
    reExports: [],
    exportAliases: new Map(),
    references: [],
    fieldTypes: new Map(),
    apiCalls: [],
    hadErrors: false,
  };

  constructor(
    private readonly sf: ts.SourceFile,
    private readonly isDeclarationFile: boolean,
  ) {}

  run(): FileAnalysis {
    const diagnostics = (this.sf as unknown as { parseDiagnostics?: unknown[] })
      .parseDiagnostics;
    this.analysis.hadErrors = !!diagnostics && diagnostics.length > 0;
    for (const statement of this.sf.statements) this.statement(statement);
    return this.analysis;
  }

  // ─── top-level statements ───────────────────────────────────────────────

  private statement(node: ts.Statement): void {
    if (ts.isImportDeclaration(node)) return this.importDeclaration(node);
    if (ts.isExportDeclaration(node)) return this.exportDeclaration(node);
    if (ts.isExportAssignment(node)) return this.exportAssignment(node);
    if (ts.isFunctionDeclaration(node)) return this.functionDeclaration(node);
    if (ts.isClassDeclaration(node)) return this.classDeclaration(node);
    if (ts.isInterfaceDeclaration(node)) {
      const index = this.add(node, node.name.text, CodeSymbolKind.INTERFACE);
      return this.collect(node, index);
    }
    if (ts.isTypeAliasDeclaration(node)) {
      const index = this.add(node, node.name.text, CodeSymbolKind.TYPE_ALIAS);
      return this.collect(node.type, index);
    }
    if (ts.isEnumDeclaration(node)) {
      const index = this.add(node, node.name.text, CodeSymbolKind.ENUM);
      return this.collect(node, index);
    }
    if (ts.isVariableStatement(node)) return this.variableStatement(node);
    if (ts.isExpressionStatement(node) && this.commonJsExport(node)) return;
    if (ts.isExpressionStatement(node) && this.routeRegistration(node)) return;
    if (ts.isExpressionStatement(node) && this.propertyFunction(node)) return;
    // Anything else (calls, if-blocks, namespaces…) is module-level code.
    this.collect(node, null);
  }

  private importDeclaration(node: ts.ImportDeclaration): void {
    if (!ts.isStringLiteral(node.moduleSpecifier)) return;
    const bindings: ImportBinding[] = [];
    const clause = node.importClause;
    if (clause?.name) {
      bindings.push({ imported: 'default', local: clause.name.text });
    }
    const named = clause?.namedBindings;
    if (named && ts.isNamespaceImport(named)) {
      bindings.push({ imported: '*', local: named.name.text });
    } else if (named) {
      for (const el of named.elements) {
        bindings.push({
          imported: (el.propertyName ?? el.name).text,
          local: el.name.text,
        });
      }
    }
    this.analysis.imports.push({
      specifier: node.moduleSpecifier.text,
      line: this.line(node),
      bindings,
    });
  }

  private exportDeclaration(node: ts.ExportDeclaration): void {
    const clause = node.exportClause;
    if (node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      const specifier = node.moduleSpecifier.text;
      let names: { imported: string; exported: string }[] | null = null;
      if (clause && ts.isNamespaceExport(clause)) {
        names = [{ imported: '*', exported: clause.name.text }];
      } else if (clause && ts.isNamedExports(clause)) {
        names = clause.elements.map((el) => ({
          imported: (el.propertyName ?? el.name).text,
          exported: el.name.text,
        }));
      }
      this.analysis.reExports.push({ specifier, names });
      // A re-export is also a dependency on that file.
      this.analysis.imports.push({
        specifier,
        line: this.line(node),
        bindings: [],
      });
      return;
    }
    if (clause && ts.isNamedExports(clause)) {
      for (const el of clause.elements) {
        this.analysis.exportAliases.set(
          el.name.text,
          (el.propertyName ?? el.name).text,
        );
      }
    }
  }

  private exportAssignment(node: ts.ExportAssignment): void {
    const expr = node.expression;
    if (ts.isIdentifier(expr)) {
      // An export is not a use: whether it's used depends on who imports it.
      this.analysis.exportAliases.set('default', expr.text);
      return;
    }
    if (isFunctionLike(expr) || ts.isClassExpression(expr)) {
      const kind = ts.isClassExpression(expr)
        ? CodeSymbolKind.CLASS
        : CodeSymbolKind.FUNCTION;
      const name = (expr as ts.FunctionExpression).name?.text ?? 'default';
      const index = this.add(expr, name, kind, {
        exported: true,
        isDefault: true,
      });
      this.analysis.exportAliases.set('default', name);
      return this.collect(expr, index);
    }
    // export default connect(map)(Component), export default { … }
    this.collect(expr, null);
  }

  private functionDeclaration(node: ts.FunctionDeclaration): void {
    if (!node.body && !this.isDeclarationFile) return; // overload signature
    const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
    const name = node.name?.text ?? 'default';
    const index = this.add(node, name, CodeSymbolKind.FUNCTION, { isDefault });
    if (isDefault) this.analysis.exportAliases.set('default', name);
    this.collect(node, index);
  }

  private classDeclaration(node: ts.ClassDeclaration): void {
    const isDefault = hasModifier(node, ts.SyntaxKind.DefaultKeyword);
    const className = node.name?.text ?? 'default';
    const classIndex = this.add(node, className, CodeSymbolKind.CLASS, {
      isDefault,
    });
    if (isDefault) this.analysis.exportAliases.set('default', className);
    this.classBody(node, className, classIndex);
  }

  private classBody(
    node: ts.ClassLikeDeclaration,
    className: string,
    classIndex: number,
  ): void {
    for (const decorator of ts.canHaveDecorators(node)
      ? (ts.getDecorators(node) ?? [])
      : []) {
      this.collect(decorator, classIndex);
    }
    for (const clause of node.heritageClauses ?? []) {
      const kind =
        clause.token === ts.SyntaxKind.ExtendsKeyword
          ? SymbolEdgeKind.EXTENDS
          : SymbolEdgeKind.IMPLEMENTS;
      for (const type of clause.types) {
        const target = this.targetOf(type.expression);
        if (target) this.ref(classIndex, target, type, kind);
        type.typeArguments?.forEach((t) => this.collect(t, classIndex));
      }
    }

    const fields = new Map<string, string>();
    this.analysis.fieldTypes.set(className, fields);

    for (const member of node.members) {
      const isPrivate =
        hasModifier(member, ts.SyntaxKind.PrivateKeyword) ||
        (!!member.name && ts.isPrivateIdentifier(member.name));
      const memberName =
        member.name &&
        (ts.isIdentifier(member.name) || ts.isPrivateIdentifier(member.name))
          ? member.name.text
          : undefined;

      if (ts.isConstructorDeclaration(member)) {
        for (const param of member.parameters) {
          const isProperty = (ts.getModifiers(param) ?? []).some((m) =>
            [
              ts.SyntaxKind.PrivateKeyword,
              ts.SyntaxKind.PublicKeyword,
              ts.SyntaxKind.ProtectedKeyword,
              ts.SyntaxKind.ReadonlyKeyword,
            ].includes(m.kind),
          );
          const typeName = this.typeName(param.type);
          if (isProperty && ts.isIdentifier(param.name) && typeName) {
            fields.set(param.name.text, typeName);
          }
        }
        this.collect(member, classIndex);
        continue;
      }

      if (
        (ts.isMethodDeclaration(member) ||
          ts.isGetAccessorDeclaration(member) ||
          ts.isSetAccessorDeclaration(member)) &&
        memberName
      ) {
        if (!member.body && !this.isDeclarationFile) continue; // abstract/overload
        const index = this.add(member, memberName, CodeSymbolKind.METHOD, {
          className,
          isPrivate,
          exported: false,
        });
        this.collect(member, index);
        continue;
      }

      if (ts.isPropertyDeclaration(member) && memberName) {
        const typeName = this.typeName(member.type);
        if (typeName) fields.set(memberName, typeName);
        if (isFunctionLike(member.initializer)) {
          const index = this.add(member, memberName, CodeSymbolKind.METHOD, {
            className,
            isPrivate,
            exported: false,
          });
          this.collect(member, index);
        } else {
          if (member.initializer && ts.isNewExpression(member.initializer)) {
            const created = this.typeNameOfExpression(
              member.initializer.expression,
            );
            if (created) fields.set(memberName, created);
          }
          this.collect(member, classIndex);
        }
        continue;
      }

      this.collect(member, classIndex);
    }
  }

  private variableStatement(node: ts.VariableStatement): void {
    const exported = hasModifier(node, ts.SyntaxKind.ExportKeyword);
    for (const decl of node.declarationList.declarations) {
      const init = decl.initializer;
      if (init && this.requireCall(init)) {
        this.requireBinding(decl.name, this.requireCall(init) as string, decl);
        continue;
      }
      if (!ts.isIdentifier(decl.name)) {
        // const { a, b } = something → module-level code
        this.collect(decl, null);
        continue;
      }
      let kind: CodeSymbolKind = CodeSymbolKind.VARIABLE;
      if (isFunctionLike(init)) kind = CodeSymbolKind.FUNCTION;
      else if (init && ts.isClassExpression(init)) kind = CodeSymbolKind.CLASS;
      else if (
        init &&
        ts.isCallExpression(init) &&
        init.arguments.some((a) => isFunctionLike(a))
      ) {
        kind = CodeSymbolKind.FUNCTION; // memo(() => …), forwardRef(…), useCallback-style wrappers
      }
      const index = this.add(decl, decl.name.text, kind, { exported });
      if (init && ts.isClassExpression(init)) {
        this.classBody(init, decl.name.text, index);
      } else {
        this.collect(decl, index);
      }
    }
  }

  /**
   * `app.post("/api/search", handler)`, `router.get(...)`, `app.use("/x",
   * router)`, `app.use(cors())`: Express, Fastify, Hono and Koa-router style
   * routes and middleware at module level. Each becomes a symbol named for
   * its route ("POST /api/search"), so search, callers and briefs see the
   * code that would otherwise be anonymous module-level code. Marked with a
   * "route" decorator: the framework calls them, so they're never dead code.
   */
  private routeRegistration(node: ts.ExpressionStatement): boolean {
    const call = node.expression;
    if (!ts.isCallExpression(call)) return false;
    const callee = call.expression;
    if (!ts.isPropertyAccessExpression(callee)) return false;
    const method = callee.name.text.toLowerCase();
    if (!ROUTE_METHODS.has(method)) return false;
    const target = callee.expression;
    if (!ts.isIdentifier(target) && !ts.isPropertyAccessExpression(target))
      return false;
    const [first, ...rest] = call.arguments;
    if (!first) return false;
    const path =
      ts.isStringLiteral(first) || ts.isNoSubstitutionTemplateLiteral(first)
        ? first.text
        : null;
    let name: string;
    if (path !== null && path.startsWith('/')) {
      if (!rest.length) return false;
      name = `${method === 'use' ? 'USE' : method.toUpperCase()} ${path}`;
    } else if (method === 'use') {
      // Middleware: app.use(cors()), app.use(express.json()).
      const what = ts.isCallExpression(first) ? first.expression : first;
      const label = what.getText(this.sf).replace(/\s+/g, '');
      if (!/^[\w$.]{1,60}$/.test(label)) return false;
      name = `USE ${label}`;
    } else {
      return false;
    }
    const index = this.add(node, name, CodeSymbolKind.FUNCTION, {
      exported: false,
    });
    const symbol = this.analysis.symbols[index];
    if (symbol) {
      symbol.decorators = ['route'];
      symbol.words = [
        method === 'use' && path === null ? 'middleware' : 'route endpoint',
        symbol.words,
      ]
        .filter(Boolean)
        .join(' ');
    }
    this.collect(call, index);
    return true;
  }

  /**
   * `app.use = function use(fn) {…}`, `Foo.prototype.bar = function () {…}`:
   * classic JavaScript methods (Express, many Node libraries). Without this
   * they are anonymous module-level code and the library's own API is
   * invisible to search, callers and briefs.
   */
  private propertyFunction(node: ts.ExpressionStatement): boolean {
    const expr = node.expression;
    if (
      !ts.isBinaryExpression(expr) ||
      expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken ||
      !isFunctionLike(expr.right)
    )
      return false;
    const m = /^([A-Za-z_$][\w$]*)(?:\.prototype)?\.([A-Za-z_$][\w$]*)$/.exec(
      expr.left.getText(this.sf),
    );
    if (!m?.[1] || !m[2] || m[1] === 'module' || m[1] === 'exports')
      return false;
    const index = this.add(expr, m[2], CodeSymbolKind.METHOD, {
      className: m[1],
      exported: false,
    });
    this.collect(expr.right, index);
    return true;
  }

  /** module.exports = …, exports.name = … */
  private commonJsExport(node: ts.ExpressionStatement): boolean {
    const expr = node.expression;
    if (
      !ts.isBinaryExpression(expr) ||
      expr.operatorToken.kind !== ts.SyntaxKind.EqualsToken
    ) {
      return false;
    }
    const left = expr.left.getText(this.sf);
    const right = expr.right;
    if (left === 'module.exports') {
      if (ts.isIdentifier(right)) {
        this.analysis.exportAliases.set('default', right.text);
      } else if (ts.isObjectLiteralExpression(right)) {
        for (const prop of right.properties) {
          if (ts.isShorthandPropertyAssignment(prop)) {
            this.analysis.exportAliases.set(prop.name.text, prop.name.text);
          } else if (
            ts.isPropertyAssignment(prop) &&
            ts.isIdentifier(prop.name) &&
            ts.isIdentifier(prop.initializer)
          ) {
            this.analysis.exportAliases.set(
              prop.name.text,
              prop.initializer.text,
            );
          }
        }
      }
      this.collect(right, null);
      return true;
    }
    const match = /^(?:module\.)?exports\.([A-Za-z_$][\w$]*)$/.exec(left);
    if (match) {
      const name = match[1];
      if (isFunctionLike(right)) {
        const index = this.add(expr, name, CodeSymbolKind.FUNCTION, {
          exported: true,
        });
        this.collect(right, index);
      } else {
        if (ts.isIdentifier(right)) {
          this.analysis.exportAliases.set(name, right.text);
        }
        this.collect(right, null);
      }
      return true;
    }
    return false;
  }

  // ─── references ─────────────────────────────────────────────────────────

  /** Walks `node` and records every reference it makes, attributed to `from`. */
  private collect(node: ts.Node, from: number | null): void {
    // Locals and parameters with a known class type: `const s = new Foo()`, `(s: Foo) =>`.
    const localTypes = new Map<string, string>();
    let readsEnv = false;
    const visit = (n: ts.Node): void => {
      // process.env / import.meta.env: this code reads configuration.
      if (
        !readsEnv &&
        from !== null &&
        ts.isPropertyAccessExpression(n) &&
        n.name.text === 'env' &&
        /^(process|import\.meta)$/.test(n.expression.getText(this.sf))
      ) {
        readsEnv = true;
        const symbol = this.analysis.symbols[from];
        if (symbol)
          symbol.words = [symbol.words, 'config environment settings']
            .filter(Boolean)
            .join(' ');
      }
      if (
        (ts.isVariableDeclaration(n) || ts.isParameter(n)) &&
        ts.isIdentifier(n.name)
      ) {
        const declared =
          this.typeName(n.type) ??
          (n.initializer && ts.isNewExpression(n.initializer)
            ? this.typeNameOfExpression(n.initializer.expression)
            : null);
        if (declared) localTypes.set(n.name.text, declared);
      }
      if (
        ts.isCallExpression(n) &&
        n.expression.kind === ts.SyntaxKind.ImportKeyword
      ) {
        const [arg] = n.arguments;
        if (arg && ts.isStringLiteralLike(arg)) {
          // import('./x'): the whole module is used.
          this.analysis.imports.push({
            specifier: arg.text,
            line: this.line(n),
            bindings: [{ imported: '*', local: '' }],
          });
        }
      }
      const required = this.requireCall(n);
      if (required && !ts.isVariableDeclaration(n.parent)) {
        this.analysis.imports.push({
          specifier: required,
          line: this.line(n),
          bindings: [{ imported: '*', local: '' }],
        });
      }

      if (ts.isPropertyAccessExpression(n)) {
        const member = n.name.text;
        const object = n.expression;
        const kind = this.usageKind(n);
        if (object.kind === ts.SyntaxKind.ThisKeyword) {
          this.ref(from, { type: 'this', member }, n, kind);
          return;
        }
        if (
          ts.isPropertyAccessExpression(object) &&
          object.expression.kind === ts.SyntaxKind.ThisKeyword
        ) {
          this.ref(
            from,
            { type: 'field', field: object.name.text, member },
            n,
            kind,
          );
          // `this.handle.bind(this)`, `this.handle.call(…)`: the method
          // itself is used (passed on), not just a member of a field.
          this.ref(
            from,
            { type: 'this', member: object.name.text },
            object,
            SymbolEdgeKind.REFERENCES,
          );
          return;
        }
        if (ts.isIdentifier(object)) {
          const typeName = localTypes.get(object.text);
          if (typeName) {
            this.ref(from, { type: 'typed', typeName, member }, n, kind);
            return;
          }
          this.ref(
            from,
            { type: 'member', object: object.text, member },
            n,
            kind,
          );
          this.ref(
            from,
            { type: 'name', name: object.text },
            object,
            SymbolEdgeKind.REFERENCES,
          );
          return;
        }
        if (ts.isNewExpression(object)) {
          // new Foo().bar()
          const typeName = this.typeNameOfExpression(object.expression);
          if (typeName)
            this.ref(from, { type: 'typed', typeName, member }, n, kind);
        }
        visit(object);
        return;
      }

      if (ts.isQualifiedName(n)) {
        // Namespace.Type in type positions
        visit(n.left);
        if (ts.isIdentifier(n.left)) {
          this.ref(
            from,
            { type: 'member', object: n.left.text, member: n.right.text },
            n,
            SymbolEdgeKind.REFERENCES,
          );
        }
        return;
      }

      if (ts.isIdentifier(n) && this.isReference(n)) {
        this.ref(from, { type: 'name', name: n.text }, n, this.usageKind(n));
      }
      ts.forEachChild(n, visit);
    };
    visit(node);
  }

  private ref(
    from: number | null,
    target: ReferenceTarget,
    node: ts.Node,
    kind: SymbolEdgeKind,
  ): void {
    this.analysis.references.push({
      from,
      target,
      kind,
      line: this.line(node),
    });
  }

  /** CALLS when the node is the callee of a call/new/tagged template/decorator. */
  private usageKind(node: ts.Node): SymbolEdgeKind {
    const parent = node.parent;
    if (
      (ts.isCallExpression(parent) || ts.isNewExpression(parent)) &&
      parent.expression === node
    ) {
      return SymbolEdgeKind.CALLS;
    }
    if (ts.isTaggedTemplateExpression(parent) && parent.tag === node) {
      return SymbolEdgeKind.CALLS;
    }
    return SymbolEdgeKind.REFERENCES;
  }

  /** False for identifiers that declare a name rather than use one. */
  private isReference(id: ts.Identifier): boolean {
    const p = id.parent;
    if (!p) return false;
    if (
      (ts.isFunctionDeclaration(p) ||
        ts.isFunctionExpression(p) ||
        ts.isClassDeclaration(p) ||
        ts.isClassExpression(p) ||
        ts.isVariableDeclaration(p) ||
        ts.isParameter(p) ||
        ts.isPropertyDeclaration(p) ||
        ts.isMethodDeclaration(p) ||
        ts.isGetAccessorDeclaration(p) ||
        ts.isSetAccessorDeclaration(p) ||
        ts.isInterfaceDeclaration(p) ||
        ts.isTypeAliasDeclaration(p) ||
        ts.isEnumDeclaration(p) ||
        ts.isEnumMember(p) ||
        ts.isPropertySignature(p) ||
        ts.isMethodSignature(p) ||
        ts.isTypeParameterDeclaration(p) ||
        ts.isPropertyAssignment(p) ||
        ts.isJsxAttribute(p) ||
        ts.isModuleDeclaration(p) ||
        ts.isLabeledStatement(p) ||
        ts.isNamespaceImport(p) ||
        ts.isImportClause(p) ||
        ts.isImportSpecifier(p) ||
        ts.isExportSpecifier(p) ||
        ts.isNamespaceExport(p)) &&
      (p as unknown as { name?: ts.Node }).name === id
    ) {
      return false;
    }
    if (ts.isBindingElement(p) && (p.name === id || p.propertyName === id)) {
      return false;
    }
    if (ts.isBreakOrContinueStatement(p)) return false;
    if (ts.isJsxClosingElement(p)) return false; // counted on the opening tag
    return true;
  }

  // ─── helpers ────────────────────────────────────────────────────────────

  private add(
    node: ts.Node,
    name: string,
    kind: CodeSymbolKind,
    extra: Partial<
      Pick<ParsedSymbol, 'exported' | 'isDefault' | 'className' | 'isPrivate'>
    > = {},
  ): number {
    const isDefault = extra.isDefault ?? false;
    const symbol: ParsedSymbol = {
      name,
      qualifiedName: extra.className ? `${extra.className}.${name}` : name,
      kind,
      startLine: this.line(node),
      endLine: this.sf.getLineAndCharacterOfPosition(node.getEnd()).line + 1,
      exported:
        extra.exported ??
        (isDefault || hasModifier(node, ts.SyntaxKind.ExportKeyword)),
      isDefault,
      className: extra.className,
      decorators: decoratorNames(node),
      isPrivate: extra.isPrivate ?? false,
    };
    // Comments and strings say what code is about when names don't. A class
    // keeps only its own leading comment: its members carry their own words.
    const host =
      ts.isVariableDeclaration(node) &&
      ts.isVariableDeclarationList(node.parent) &&
      ts.isVariableStatement(node.parent.parent)
        ? node.parent.parent
        : node;
    const words = textWords(
      this.sf,
      host.getFullStart(),
      kind === CodeSymbolKind.CLASS ? node.getStart(this.sf) : node.getEnd(),
    );
    if (words) symbol.words = words;
    this.analysis.symbols.push(symbol);
    const index = this.analysis.symbols.length - 1;

    if (kind === CodeSymbolKind.FUNCTION || kind === CodeSymbolKind.METHOD) {
      const body = bodyOf(node);
      if (body) {
        const print = fingerprint(body, symbol.name);
        symbol.fingerprint = print.hash;
        symbol.exactHash = print.exactHash;
        symbol.tokenCount = print.tokenCount;
        symbol.shingles = print.shingles;
        for (const hit of findApiCalls(body, this.sf)) {
          this.analysis.apiCalls.push({ symbol: index, ...hit });
        }
      }
    }
    return index;
  }

  private line(node: ts.Node): number {
    return (
      this.sf.getLineAndCharacterOfPosition(node.getStart(this.sf)).line + 1
    );
  }

  private targetOf(expr: ts.Expression): ReferenceTarget | null {
    if (ts.isIdentifier(expr)) return { type: 'name', name: expr.text };
    if (
      ts.isPropertyAccessExpression(expr) &&
      ts.isIdentifier(expr.expression)
    ) {
      return {
        type: 'member',
        object: expr.expression.text,
        member: expr.name.text,
      };
    }
    return null;
  }

  private typeName(type: ts.TypeNode | undefined): string | null {
    if (!type || !ts.isTypeReferenceNode(type)) return null;
    return ts.isIdentifier(type.typeName)
      ? type.typeName.text
      : type.typeName.right.text;
  }

  private typeNameOfExpression(expr: ts.Expression): string | null {
    if (ts.isIdentifier(expr)) return expr.text;
    if (ts.isPropertyAccessExpression(expr)) return expr.name.text;
    return null;
  }

  /** `require('x')` → 'x' */
  private requireCall(node: ts.Node): string | null {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1 &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      return node.arguments[0].text;
    }
    return null;
  }

  private requireBinding(
    name: ts.BindingName,
    specifier: string,
    node: ts.Node,
  ): void {
    const bindings: ImportBinding[] = [];
    if (ts.isIdentifier(name)) {
      bindings.push({ imported: '*', local: name.text });
    } else if (ts.isObjectBindingPattern(name)) {
      for (const el of name.elements) {
        if (!ts.isIdentifier(el.name)) continue;
        const imported =
          el.propertyName && ts.isIdentifier(el.propertyName)
            ? el.propertyName.text
            : el.name.text;
        bindings.push({ imported, local: el.name.text });
      }
    }
    this.analysis.imports.push({ specifier, line: this.line(node), bindings });
  }
}

export type { FileAnalysis, ParsedReference, ParsedSymbol };
