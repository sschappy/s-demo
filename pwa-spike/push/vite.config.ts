/**
 * 构建配置。与业务项目相同：纯前端静态产物 + Pages Functions。
 *
 * 刻意不用 @cloudflare/vite-plugin：
 *   它服务于「Worker + 静态资源」路线，会给 dist 注入 wrangler.json，
 *   而我们的目标是 Pages 项目（pages.dev）。两者不兼容。
 *
 * 刻意不用 vite-plugin-pwa：
 *   我们只需要手写 SW 处理 push，不需要离线预缓存；
 *   且该插件会引入 glob/minimatch 中危漏洞。
 */
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  define: {
    __BUILD_TIME__: JSON.stringify(new Date().toISOString()),
  },
  build: {
    outDir: 'dist',
    sourcemap: false,
  },
  server: {
    port: 5173,
  },
})