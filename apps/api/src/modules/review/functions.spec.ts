import { functionAt, functionsOf } from './functions';

describe('functionsOf', () => {
  it('finds Java methods with their class, after an inner class ends', () => {
    const java = [
      'public class Manager {',
      '  public static class Inner {',
      '    public Inner(int x) {',
      '      this.x = x;',
      '    }',
      '  }',
      '',
      '  public boolean isValid(User u) throws Exception {',
      '    if (u == null) {',
      '      return false;',
      '    }',
      '    return true;',
      '  }',
      '  abstract void skip();',
      '}',
    ].join('\n');
    const spans = functionsOf('src/Manager.java', java);
    expect(spans.map((s) => `${s.qualifiedName}:${s.start}-${s.end}`)).toEqual([
      'Inner.Inner:3-5',
      'Manager.isValid:8-13',
    ]);
    expect(functionAt(spans, 10)?.name).toBe('isValid');
  });

  it('finds Go functions and methods with receivers', () => {
    const go = [
      'package x',
      '',
      'func (s *Service) Get(id string) (*Item, error) {',
      '\tif id == "" {',
      '\t\treturn nil, ErrEmpty',
      '\t}',
      '\treturn s.items[id], nil',
      '}',
      '',
      'func helper[T any](v T) T {',
      '\treturn v',
      '}',
    ].join('\n');
    const spans = functionsOf('pkg/x/service.go', go);
    expect(spans.map((s) => `${s.qualifiedName}:${s.start}-${s.end}`)).toEqual([
      'Service.Get:3-8',
      'helper:10-12',
    ]);
  });

  it('finds Ruby methods by def … end', () => {
    const rb = [
      'class Topic',
      '  def visible?(user)',
      '    return false unless user',
      '    user.admin? || !hidden',
      '  end',
      '',
      '  def self.find_safe(id) = find_by(id: id)',
      'end',
    ].join('\n');
    const spans = functionsOf('app/models/topic.rb', rb);
    expect(spans.map((s) => `${s.qualifiedName}:${s.start}-${s.end}`)).toEqual([
      'Topic#visible?:2-5',
      'Topic#find_safe:7-7',
    ]);
  });

  it('uses the graph parser for TypeScript and Python', () => {
    const ts =
      'export function a(x: number) {\n  return x + 1;\n}\nclass B {\n  m() {\n    return 2;\n  }\n}\n';
    expect(functionsOf('a.ts', ts).map((s) => s.qualifiedName)).toEqual([
      'a',
      'B.m',
    ]);
    const py =
      'def f(x):\n    return x\n\nclass C:\n    def g(self):\n        return 1\n';
    expect(functionsOf('m.py', py).map((s) => s.qualifiedName)).toEqual([
      'f',
      'C.g',
    ]);
  });

  it('never throws on unknown or broken input', () => {
    expect(functionsOf('README.md', '# hi\n')).toEqual([]);
    expect(() => functionsOf('x.kt', 'fun broken( {')).not.toThrow();
    expect(() => functionsOf('x.ts', 'function (((')).not.toThrow();
  });
});
