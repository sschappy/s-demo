import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

/**
 * Pages 部署配置（Direct Upload 路线）。
 *
 * 输出目录固定为 dist，用 `wrangler pages deploy dist` 上传。
 *
 * 刻意不用两样东西：
 *   1. @cloudflare/vite-plugin —— 它服务于「Worker + 静态资源」路线，
 *      会给 dist 注入 wrangler.json，而我们的目标域名是 pages.dev，
 *      走的是 Pages 项目，两者不兼容。
 *   2. vite-plugin-pwa —— 我们只需要手写 SW 处理 push，
 *      且该插件会引入 glob/minimatch 中危漏洞。
 */
export default defineConfig({
  plugins: [react()],
  define: {
    // 构建时间戳，页面上显示它来确认 JS 是否真的更新了
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
    chunkSizeWarningLimit: 600,
  },
  server: {
    port: 5173,
  },
})