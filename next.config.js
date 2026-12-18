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
    return [
      { source: '/scene/:sceneId', destination: '/scene/:sceneId/overview', permanent: true },
      { source: '/scene/:sceneId/dialogue/:subSceneId', destination: '/scene/:sceneId/sub/:subSceneId/demo', permanent: true },
      { source: '/scene/:sceneId/learn/:subSceneId/practice', destination: '/scene/:sceneId/sub/:subSceneId/train', permanent: true },
      { source: '/scene/:sceneId/learn/:subSceneId', destination: '/scene/:sceneId/sub/:subSceneId/learn', permanent: true },
      { source: '/scene/:sceneId/practice/role-selection', destination: '/scene/:sceneId/open-practice/role-selection', permanent: true },
      { source: '/scene/:sceneId/practice/chat', destination: '/scene/:sceneId/open-practice/chat', permanent: true },
      { source: '/scene/:sceneId/practice', destination: '/scene/:sceneId/open-practice', permanent: true },
    ];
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

module.exports = nextConfig;
