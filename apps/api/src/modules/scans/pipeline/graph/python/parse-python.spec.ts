import { CodeSymbolKind, SymbolEdgeKind } from '@prisma/client';

import { buildGraph, type GraphFile } from '../build-graph';
import { parseFile } from '../parse-file';
import { ImportResolver } from '../resolve-imports';
import { parsePython } from './parse-python';
import { resolvePython } from './resolve-python';
import { tokenizePython } from './tokenize';

const SERVICE = `"""Order handling."""
import logging
from typing import Optional

from .models import Order, Item as LineItem
from ..db import session
from app.payments import gateway

__all__ = ["OrderService", "place_order", "TAX"]

TAX = 0.18
_cache = {}

log = logging.getLogger(__name__)


# Charges the customer once per order.
@dataclass
class OrderService(BaseService, metaclass=Meta):
    """Places and refunds orders."""

    repo: OrderRepo

    def __init__(self, repo: OrderRepo, notifier: "Notifier"):
        self.repo = repo
        self.mailer = Mailer(timeout=5)

    @property
    def count(self) -> int:
        return len(self.repo.all())

    async def place(self, order: Order) -> Optional[Order]:
        # refund if the payment fails
        total = compute_total(order)
        for item in order.items:
            session.query(LineItem).get(item.id)
            requests.get(f"https://api.example.com/{item.id}")
        self.mailer.send("order placed")
        await gateway.charge(total)
        return self._save(order)

    def _save(self, order):
        return self.repo.save(order)


def compute_total(order, discount=0):
    return sum(i.price for i in order.items) * (1 + TAX) - discount


def place_order(order):
    return OrderService(OrderRepo()).place(order)


def _helper(x): return x
`;

describe('tokenizePython', () => {
  it('joins bracketed and backslash-continued lines, keeps indentation', () => {
    const { lines, comments, hadErrors } = tokenizePython(
      'x = (1,\n     2)\ny = 1 + \\\n    2\nif x:\n    z = """a\nb"""  # note\n',
    );
    expect(hadErrors).toBe(false);
    expect(lines.map((l) => [l.indent, l.start, l.end])).toEqual([
      [0, 1, 2],
      [0, 3, 4],
      [0, 5, 5],
      [4, 6, 7],
    ]);
    expect(lines[3].tokens[2]).toMatchObject({ type: 'string', value: 'a\nb' });
    expect(comments).toEqual([{ line: 7, text: ' note' }]);
  });

  it('flags unterminated strings and brackets', () => {
    expect(tokenizePython('x = "open\n').hadErrors).toBe(true);
    expect(tokenizePython('f(1,\n').hadErrors).toBe(true);
  });

  it('reads prefixed strings and does not treat names as prefixes', () => {
    const { lines } = tokenizePython('a = rb"\\d" + f"{x}"\nbrand = 1\n');
    expect(lines[0].tokens.filter((t) => t.type === 'string')).toHaveLength(2);
    expect(lines[1].tokens[0]).toMatchObject({ type: 'name', value: 'brand' });
  });
});

describe('parsePython', () => {
  const a = parsePython('app/orders/service.py', SERVICE);
  const sym = (q: string) => a.symbols.find((s) => s.qualifiedName === q);

  it('finds functions, classes, methods and module variables with line ranges', () => {
    expect(a.hadErrors).toBe(false);
    expect(
      a.symbols.map((s) => [s.qualifiedName, s.kind, s.startLine, s.endLine]),
    ).toEqual([
      ['TAX', CodeSymbolKind.VARIABLE, 11, 11],
      ['_cache', CodeSymbolKind.VARIABLE, 12, 12],
      ['log', CodeSymbolKind.VARIABLE, 14, 14],
      ['OrderService', CodeSymbolKind.CLASS, 18, 43],
      ['OrderService.__init__', CodeSymbolKind.METHOD, 24, 26],
      ['OrderService.count', CodeSymbolKind.METHOD, 28, 30],
      ['OrderService.place', CodeSymbolKind.METHOD, 32, 40],
      ['OrderService._save', CodeSymbolKind.METHOD, 42, 43],
      ['compute_total', CodeSymbolKind.FUNCTION, 46, 47],
      ['place_order', CodeSymbolKind.FUNCTION, 50, 51],
      ['_helper', CodeSymbolKind.FUNCTION, 54, 54],
    ]);
  });

  it('marks __all__ names exported and _private names private', () => {
    expect(sym('TAX')?.exported).toBe(true);
    expect(sym('log')?.exported).toBe(false); // not in __all__
    expect(sym('OrderService')?.exported).toBe(true);
    expect(sym('OrderService._save')?.isPrivate).toBe(true);
    expect(sym('OrderService.__init__')?.isPrivate).toBe(false);
    expect(sym('OrderService.count')?.decorators).toEqual(['property']);
    expect(sym('OrderService')?.decorators).toEqual(['dataclass']);
  });

  it('reads absolute, aliased and relative imports', () => {
    expect(a.imports).toEqual([
      { specifier: 'logging', line: 2, bindings: [] },
      {
        specifier: 'logging',
        line: 2,
        bindings: [{ imported: '*', local: 'logging' }],
      },
      {
        specifier: 'typing',
        line: 3,
        bindings: [{ imported: 'Optional', local: 'Optional' }],
        submodules: true,
      },
      {
        specifier: '.models',
        line: 5,
        bindings: [
          { imported: 'Order', local: 'Order' },
          { imported: 'Item', local: 'LineItem' },
        ],
        submodules: true,
      },
      {
        specifier: '..db',
        line: 6,
        bindings: [{ imported: 'session', local: 'session' }],
        submodules: true,
      },
      {
        specifier: 'app.payments',
        line: 7,
        bindings: [{ imported: 'gateway', local: 'gateway' }],
        submodules: true,
      },
    ]);
  });

  it('records calls: plain, self., self.field., typed parameters and modules', () => {
    const place = a.symbols.findIndex(
      (s) => s.qualifiedName === 'OrderService.place',
    );
    const targets = a.references
      .filter((r) => r.from === place && r.kind === SymbolEdgeKind.CALLS)
      .map((r) => r.target);
    expect(targets).toEqual(
      expect.arrayContaining([
        { type: 'name', name: 'compute_total' },
        { type: 'field', field: 'mailer', member: 'send' },
        { type: 'member', object: 'gateway', member: 'charge' },
        { type: 'this', member: '_save' },
      ]),
    );
    const init = a.symbols.findIndex(
      (s) => s.qualifiedName === 'OrderService.__init__',
    );
    expect(
      a.references.some(
        (r) =>
          r.from === init &&
          r.target.type === 'name' &&
          r.target.name === 'Mailer',
      ),
    ).toBe(true);
    // Keyword arguments and parameter declarations aren't references.
    expect(
      a.references.some(
        (r) =>
          r.target.type === 'name' &&
          ['timeout', 'notifier'].includes(r.target.name),
      ),
    ).toBe(false);
  });

  it('records base classes as EXTENDS, skipping keyword arguments', () => {
    const cls = a.symbols.findIndex((s) => s.name === 'OrderService');
    expect(
      a.references
        .filter((r) => r.from === cls && r.kind === SymbolEdgeKind.EXTENDS)
        .map((r) => r.target),
    ).toEqual([{ type: 'name', name: 'BaseService' }]);
  });

  it('learns field types from annotations and constructor calls', () => {
    expect(a.fieldTypes.get('OrderService')).toEqual(
      new Map([
        ['repo', 'OrderRepo'],
        ['mailer', 'Mailer'],
      ]),
    );
  });

  it('flags network and database calls inside loops (N+1)', () => {
    expect(a.apiCalls.map((c) => c.callee)).toEqual([
      'session.query',
      'requests.get',
    ]);
  });

  it('keeps words from leading comments, docstrings and body strings', () => {
    expect(sym('OrderService')?.words).toBe(
      'charges the customer once per order places and refunds orders',
    );
    expect(sym('OrderService.place')?.words).toContain('refund');
    expect(sym('OrderService.place')?.words).toContain('placed');
  });

  it('fingerprints function bodies: a renamed copy matches', () => {
    const one = parsePython(
      'a.py',
      'def f(a):\n    b = a + 1\n    return g(b)\n',
    );
    const two = parsePython(
      'b.py',
      'def h(x):\n    y = x + 2\n    return g(y)\n',
    );
    const other = parsePython('c.py', 'def h(x):\n    return k(x)\n');
    expect(one.symbols[0].fingerprint).toBe(two.symbols[0].fingerprint);
    expect(one.symbols[0].fingerprint).not.toBe(other.symbols[0].fingerprint);
  });

  it('is what parseFile uses for .py files', () => {
    expect(parseFile('x.py', 'def f():\n    pass\n').symbols[0].name).toBe('f');
  });
});

describe('resolvePython', () => {
  const files = new Set([
    'backend/app/__init__.py',
    'backend/app/models.py',
    'backend/app/api/__init__.py',
    'backend/app/api/routes/items.py',
    'backend/app/core/db.py',
    'src/lib/util.py',
  ]);
  const from = 'backend/app/api/routes/items.py';

  it('resolves relative imports from the importing package', () => {
    expect(resolvePython(files, from, '..')).toBe(
      'backend/app/api/__init__.py',
    );
    expect(resolvePython(files, from, '...models')).toBe(
      'backend/app/models.py',
    );
    expect(resolvePython(files, from, '...core.db')).toBe(
      'backend/app/core/db.py',
    );
  });

  it('resolves absolute imports from the nearest folder that holds them', () => {
    expect(resolvePython(files, from, 'app.models')).toBe(
      'backend/app/models.py',
    );
    expect(resolvePython(files, from, 'app')).toBe('backend/app/__init__.py');
    expect(resolvePython(files, 'scripts/run.py', 'lib.util')).toBe(
      'src/lib/util.py',
    );
  });

  it('returns null for third-party modules', () => {
    expect(resolvePython(files, from, 'fastapi')).toBeNull();
    expect(resolvePython(files, from, '.....nope')).toBeNull();
  });
});

describe('buildGraph with Python', () => {
  const sources: Record<string, string> = {
    'app/__init__.py': 'from .services import notify\n',
    'app/models.py':
      'class User:\n    def save(self):\n        pass\n\n\ndef make_user():\n    return User()\n',
    'app/services/__init__.py': '',
    'app/services/notify.py': 'def send(user):\n    return user\n',
    'app/views.py': [
      'from app.models import make_user, User',
      'from app.services import notify',
      'import app.services.notify as n',
      '',
      'def create(repo: User):',
      '    user = make_user()',
      '    repo.save()',
      '    notify.send(user)',
      '    n.send(user)',
      '',
    ].join('\n'),
  };
  const files: GraphFile[] = Object.entries(sources).map(([path, text], i) => ({
    id: `f${i}`,
    path,
    analysis: parseFile(path, text),
  }));
  const graph = buildGraph(
    files,
    new ImportResolver(new Set(Object.keys(sources)), new Map()),
  );
  const name = (id: string) =>
    graph.symbols.find((s) => s.id === id)?.qualifiedName;

  it('links calls across files, through submodules and typed parameters', () => {
    const create = graph.symbols.find((s) => s.name === 'create');
    const calls = graph.edges
      .filter((e) => e.fromSymbolId === create?.id)
      .map((e) => `${e.kind} ${name(e.toSymbolId)}`)
      .sort();
    expect(calls).toEqual([
      'CALLS User.save',
      'CALLS make_user',
      'CALLS send',
      'REFERENCES User',
    ]);
  });

  it('records file imports, including `from pkg import submodule`', () => {
    const path = (id: string) => files.find((f) => f.id === id)?.path;
    expect(
      graph.imports
        .filter((i) => path(i.fromFileId) === 'app/views.py')
        .map((i) => path(i.toFileId))
        .sort(),
    ).toEqual([
      'app/models.py',
      'app/services/__init__.py',
      'app/services/notify.py',
    ]);
  });
});

describe('parsePython: uses that are easy to miss', () => {
  const uses = (code: string) =>
    parsePython('m.py', code)
      .references.filter((r) => r.target.type === 'name')
      .map((r) => (r.target as { name: string }).name);

  it('reads calls inside f-strings, skipping format specs', () => {
    expect(
      uses('def f(a):\n    return f"{_fmt(a):.2f} {b!r} {{x}}"\n'),
    ).toEqual(expect.arrayContaining(['_fmt', 'b']));
    expect(uses('def f():\n    return f"{{x}}"\n')).not.toContain('x');
  });

  it('counts `obj.method()` as a use of obj', () => {
    expect(uses('_ws = 1\ndef f(q):\n    return _ws.sub(" ", q)\n')).toContain(
      '_ws',
    );
  });

  it('counts types in annotated assignments', () => {
    expect(uses('class Q:\n    hazard: HazardName = "heat"\n')).toContain(
      'HazardName',
    );
    expect(uses('g: Proxy = make()\n')).toEqual(
      expect.arrayContaining(['Proxy', 'make']),
    );
  });

  it("doesn't take generic arguments for base classes", () => {
    const a = parsePython('m.py', 'class P(Mixin[Flask], Flask): ...\n');
    expect(
      a.references
        .filter((r) => r.kind === SymbolEdgeKind.EXTENDS)
        .map((r) => r.target),
    ).toEqual([
      { type: 'name', name: 'Mixin' },
      { type: 'name', name: 'Flask' },
    ]);
  });

  it('lets other modules import _private names', () => {
    const sources: Record<string, string> = {
      'pkg/helpers.py': 'class _Errors:\n    pass\n',
      'pkg/app.py':
        'from .helpers import _Errors\n\ndef run():\n    return _Errors()\n',
    };
    const graph = buildGraph(
      Object.entries(sources).map(([path, text], i) => ({
        id: `f${i}`,
        path,
        analysis: parseFile(path, text),
      })),
      new ImportResolver(new Set(Object.keys(sources)), new Map()),
    );
    const errors = graph.symbols.find((s) => s.name === '_Errors');
    expect(graph.edges.some((e) => e.toSymbolId === errors?.id)).toBe(true);
  });
});
