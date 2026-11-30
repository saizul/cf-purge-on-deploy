import type { Preset, Rule, StaticPreset, WordPressPreset } from './config.js';

/** Static assets WordPress themes and plugins usually enqueue. */
export const WORDPRESS_ASSET_EXTENSIONS = [
  'css', 'js', 'mjs', 'map', 'json',
  'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'svg', 'ico',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp4', 'webm', 'mp3', 'pdf', 'txt',
];

function trimSlashes(value: string): string {
  return value.replace(/^\.?\/+/, '').replace(/^\.$/, '').replace(/\/+$/, '');
}

function staticRules(preset: StaticPreset): Rule[] {
  const dir = trimSlashes(preset.dir);
  const rule: Rule = {
    name: `static:${dir || '.'}`,
    match: dir ? `${dir}/**` : '**',
    urls: '{baseUrl}/{path}',
    indexHtml: preset.indexHtml ?? true,
    cleanUrls: preset.cleanUrls ?? false,
  };
  if (dir) rule.stripPrefix = `${dir}/`;
  if (preset.baseUrl) rule.baseUrl = preset.baseUrl;
  return [rule];
}

function wordpressRules(preset: WordPressPreset): Rule[] {
  const kind = preset.type === 'wordpress-theme' ? 'themes' : 'plugins';
  const content = trimSlashes(preset.contentPath ?? 'wp-content');
  const repoPath = trimSlashes(preset.path ?? `wp-content/${kind}/${preset.slug}`);
  const prefix = repoPath ? `${repoPath}/` : '';
  const extensions = [...new Set([...WORDPRESS_ASSET_EXTENSIONS, ...(preset.extensions ?? []).map((e) => e.replace(/^\./, '').toLowerCase())])];
  const label = `${preset.type}:${preset.slug}`;
  const withBase = (rule: Rule): Rule => (preset.baseUrl ? { ...rule, baseUrl: preset.baseUrl } : rule);
  const rules: Rule[] = [
    withBase({
      name: `${label}:assets`,
      match: `${prefix}**/*.{${extensions.join(',')}}`,
      stripPrefix: prefix,
      urls: `{baseUrl}/${content}/${kind}/${preset.slug}/{path}`,
      queryVariants: preset.queryVariants ?? true,
      indexHtml: false,
    }),
  ];
  if (preset.php === 'purge-everything') {
    rules.push({ name: `${label}:php`, match: `${prefix}**/*.php`, purgeEverything: true });
  } else {
    rules.push({ name: `${label}:php`, match: `${prefix}**/*.php`, ignore: true });
  }
  return rules;
}

/** Expands a preset into ordinary rules. */
export function expandPreset(preset: Preset): Rule[] {
  return preset.type === 'static' ? staticRules(preset) : wordpressRules(preset);
}

/** Expands every preset, in order. */
export function expandPresets(presets: readonly Preset[] | undefined): Rule[] {
  return (presets ?? []).flatMap(expandPreset);
}
