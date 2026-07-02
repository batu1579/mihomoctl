import { describe, expect, test } from 'vitest';
import { normalizeMihomoConfigYaml } from '../../src/core/config-yaml.js';

describe('normalizeMihomoConfigYaml', () => {
  test('补齐必要字段且保留已有字段', () => {
    const output = normalizeMihomoConfigYaml('proxies: []\nproxy-groups: []\n');

    expect(output).toContain('mode: rule');
    expect(output).toContain('external-controller: 127.0.0.1:9090');
    expect(output).toContain('store-selected: true');
    expect(output).toContain('proxies: []');
  });

  test('原始 profile 不是对象时会改为对象并设置 store-selected', () => {
    const output = normalizeMihomoConfigYaml('profile: false\n');

    expect(output).toContain('profile:');
    expect(output).toContain('store-selected: true');
  });
});
