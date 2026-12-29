const createNextIntlPlugin = require('next-intl/plugin')
// Single locale truth: legacy prefixed redirects must accept every registered locale.
const { LOCALES } = require('./src/i18n/locales.ts')
const withNextIntl = createNextIntlPlugin('./src/i18n/request.ts')

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 忽略特定目录的编译
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    ignoreBuildErrors: true,
  },
  // 旧子场景/开放练习路径统一收敛到新结构，避免旧链接与收藏失效。
  // 未在 destination 中声明的 query（如逐句学习的 ?retry=）会由 Next 原样透传。
  async redirects() {
    const rules = [
      ['/scene/:sceneId', '/scene/:sceneId/overview'],
      ['/scene/:sceneId/dialogue/:subSceneId', '/scene/:sceneId/sub/:subSceneId/demo'],
      ['/scene/:sceneId/learn/:subSceneId/practice', '/scene/:sceneId/sub/:subSceneId/train'],
      ['/scene/:sceneId/learn/:subSceneId', '/scene/:sceneId/sub/:subSceneId/learn'],
      ['/scene/:sceneId/practice/role-selection', '/scene/:sceneId/open-practice/role-selection'],
      ['/scene/:sceneId/practice/chat', '/scene/:sceneId/open-practice/chat'],
      ['/scene/:sceneId/practice', '/scene/:sceneId/open-practice'],
    ];
    // Locale-prefixed legacy URLs + unprefixed ones (middleware prefixes the latter first).
    // 307 during migration so browsers do not pin a temporary rule permanently.
    // Derive the pattern from LOCALES: adding a locale config must not require editing routes here.
    const localePattern = LOCALES.map((item) => item.code.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')
    return rules.flatMap(([source, destination]) => [
      { source, destination, permanent: false },
      { source: `/:locale(${localePattern})${source}`, destination: `/:locale${destination}`, permanent: false },
    ]);
  },
  // 配置 webpack 忽略 demands/原型图/yuxiji 目录
  webpack: (config, { isServer }) => {
    config.watchOptions = {
      ...config.watchOptions,
      ignored: [
        '**/demands/原型图/yuxiji/**',
        '**/node_modules/**',
        '**/.git/**',
        '**/.next/**',
      ],
    };
    return config;
  },
};

module.exports = withNextIntl(nextConfig);
