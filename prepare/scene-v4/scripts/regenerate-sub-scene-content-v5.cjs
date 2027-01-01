'use strict';
/**
 * 语习集内容生成唯一入口（纯自动生成，无人工签核步骤）。
 *
 *   canonical  英文 canonical：子场景名称/描述 + QA + 词汇/替代表达/跟进 + 4 道题
 *              默认单子场景原子生成；--apply 仅在隔离/空占位目标上落库，当前生产库未授权写入。
 *   overlay    只按 canonical DB 键生成 zh overlay；--apply 存草稿，--publish 仅发布已过门草稿。
 *
 * 唯一实现目录：prepare/scene-v6/
 * 核心写作、批评、契约与物化库：prepare/scene-v6/
 * 运行参数见 canonical --dry-run / overlay --help 与 prepare/scene-v4/README.md。
 */
if (require.main === module) {
  const api = require('tsx/cjs/api');
  api.register();
  require('../../scene-v6/cli.ts').runCli(process.argv.slice(2)).catch((error) => {
    console.error(String((error && error.message) || error));
    process.exitCode = 1;
  });
}
