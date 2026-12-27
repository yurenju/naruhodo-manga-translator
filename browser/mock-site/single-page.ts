/**
 * 只有一張合成頁的網頁：量譯文怎麼畫用（browser/page/overlay-render.spec.ts）。圖片的父元素是 static，
 * 跟仿 canvas 網站一樣會被外掛改成 relative。`id`＝合成頁；`width`＝顯示寬度（px），`fill`＝撐滿視窗寬、四周不留邊。
 * 圖片載入後 body 會有 data-ready="true"。
 */
export function singlePage(id: string, width: string): string {
  const fill = width === 'fill';
  return `<!doctype html>
<html lang="ja">
<head>
<meta charset="utf-8">
<title>單頁（模擬）</title>
<style>
  body { margin: 0; background: #f2f2f2; }
  .slot { margin: ${fill ? 0 : 24}px; }
  .slot img { display: block; width: ${fill ? '100%' : `${Number(width)}px`}; }
</style>
</head>
<body>
<div class="slot"><img id="page" alt="" src="/ebook-reader/img/${encodeURIComponent(id)}.png"></div>
<script>
  document.getElementById('page').decode().then(() => { document.body.dataset.ready = 'true'; });
</script>
</body>
</html>`;
}
