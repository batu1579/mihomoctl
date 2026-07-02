import { describe, expect, test } from 'vitest';
import { parse } from 'yaml';
import { normalizeMihomoConfigYaml } from '../../src/core/config-yaml.js';

type YamlRecord = Record<string, unknown>;

describe('normalizeMihomoConfigYaml', () => {
  test('补齐必要字段且保留已有字段', () => {
    const output = normalizeMihomoConfigYaml('proxies: []\nproxy-groups: []\n');
    const config = parseYamlRecord(output);
    const profile = expectYamlRecord(config.profile);

    expect(config.mode).toBe('rule');
    expect(config['external-controller']).toBe('127.0.0.1:9090');
    expect(profile['store-selected']).toBe(true);
    expect(config.proxies).toEqual([]);
  });

  test('原始 profile 不是对象时会改为对象并设置 store-selected', () => {
    const output = normalizeMihomoConfigYaml('profile: false\n');
    const config = parseYamlRecord(output);
    const profile = expectYamlRecord(config.profile);

    expect(profile['store-selected']).toBe(true);
  });

  test('保留已有对象型 profile 的其它字段', () => {
    const output = normalizeMihomoConfigYaml('profile:\n  cache: true\n  store-fake-ip: true\n');
    const config = parseYamlRecord(output);
    const profile = expectYamlRecord(config.profile);

    expect(profile.cache).toBe(true);
    expect(profile['store-fake-ip']).toBe(true);
    expect(profile['store-selected']).toBe(true);
  });

  test('已有 store-selected 为 false 时仍统一设置为 true', () => {
    const output = normalizeMihomoConfigYaml('profile:\n  store-selected: false\n');
    const config = parseYamlRecord(output);
    const profile = expectYamlRecord(config.profile);

    expect(profile['store-selected']).toBe(true);
  });

  test('已有 mode 和 external-controller 时仍统一设置为设计要求值', () => {
    const output = normalizeMihomoConfigYaml('mode: global\nexternal-controller: 0.0.0.0:9090\n');
    const config = parseYamlRecord(output);

    expect(config.mode).toBe('rule');
    expect(config['external-controller']).toBe('127.0.0.1:9090');
  });
});

function parseYamlRecord(yamlText: string): YamlRecord {
  const parsed: unknown = parse(yamlText);

  return expectYamlRecord(parsed);
}

function expectYamlRecord(value: unknown): YamlRecord {
  if (!isYamlRecord(value)) {
    throw new Error('预期 YAML 内容是对象');
  }

  return value;
}

function isYamlRecord(value: unknown): value is YamlRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
