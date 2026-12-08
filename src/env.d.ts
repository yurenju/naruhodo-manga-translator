/** build 時由 esbuild 的 define 換成 true／false；false 時測試入口整段被移除。 */
declare const __E2E__: boolean;
/** debug build（scripts/debug-chrome.ts）才是 true：印除錯記錄（src/shared/debug-trace.ts）。 */
declare const __DEBUG__: boolean;
/** Hosted Translation 的 Worker 網址（scripts/build.ts 的 hostedApiUrl）。 */
declare const __HOSTED_API_URL__: string;
/** debug 與 e2e build 才可能有：翻譯改送到這裡（AI Gateway，ADR 0019，scripts/build.ts 的 anthropicEndpoint）；null＝直接打 api.anthropic.com。 */
declare const __ANTHROPIC_ENDPOINT__: import('./offscreen/claude-translator.ts').ClaudeEndpoint | null;

/** esbuild 用 text loader 把 .css 打包成字串（design tokens 放進覆蓋層的 shadow DOM，src/content/overlay.ts）。 */
declare module '*.css' {
  const text: string;
  export default text;
}
