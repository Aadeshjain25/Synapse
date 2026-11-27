import { siblingsOf } from './impact';

describe('siblingsOf', () => {
  const all = [
    'packages/microservices/client/client-redis.ts',
    'packages/microservices/client/client-mqtt.ts',
    'packages/microservices/client/index.ts',
    'packages/platform-ws/utils/merge-map-bounded.util.ts',
    'packages/websockets/utils/merge-map-bounded.util.ts',
  ];

  it('finds a parallel file in the same folder', () => {
    expect(siblingsOf(all[0], all)).toContainEqual([all[1], 'parallel']);
  });

  it('finds the same file name in another folder', () => {
    expect(siblingsOf(all[3], all)).toEqual([[all[4], 'same name']]);
  });

  it('ignores generic names like index', () => {
    expect(siblingsOf(all[2], all)).toEqual([]);
  });
});
