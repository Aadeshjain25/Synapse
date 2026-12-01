import { parseFile, scriptBlocks } from './parse-file';

describe('Vue/Svelte single-file components', () => {
  const sfc = [
    '<template>',
    '  <button @click="save">Save</button>',
    '</template>',
    '<script setup lang="ts">',
    'import { ref } from "vue"',
    'const saved = ref(false)',
    'function save() {',
    '  saved.value = true',
    '}',
    '</script>',
    '<style scoped>.a { color: red }</style>',
  ].join('\n');

  it('keeps only the script, on the same line numbers', () => {
    const lines = scriptBlocks(sfc).split('\n');
    expect(lines).toHaveLength(11);
    expect(lines[0]).toBe('');
    expect(lines[6]).toBe('function save() {');
    expect(lines[10]).toBe('');
  });

  it('parses the functions a component declares', () => {
    const save = parseFile('src/components/Save.vue', sfc).symbols.find(
      (s) => s.name === 'save',
    );
    expect(save?.startLine).toBe(7);
    expect(save?.endLine).toBe(9);
  });
});
