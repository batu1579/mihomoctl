import { parse, stringify } from 'yaml';

type YamlRecord = Record<string, unknown>;

export function normalizeMihomoConfigYaml(yamlText: string): string {
  const parsed: unknown = parse(yamlText);
  const config: YamlRecord = isYamlRecord(parsed) ? { ...parsed } : {};

  if (!Object.hasOwn(config, 'mode')) {
    config.mode = 'rule';
  }

  if (!Object.hasOwn(config, 'external-controller')) {
    config['external-controller'] = '127.0.0.1:9090';
  }

  const profile: YamlRecord = isYamlRecord(config.profile) ? { ...config.profile } : {};

  if (!Object.hasOwn(profile, 'store-selected')) {
    profile['store-selected'] = true;
  }

  config.profile = profile;

  return stringify(config);
}

function isYamlRecord(value: unknown): value is YamlRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
