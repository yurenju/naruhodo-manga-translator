/**
 * 翻譯中的外圈（#285）：每一句的日文上有一道光帶，畫在那一句的位置上、不擋點擊，譯文蓋上之後收掉。
 * 真的外掛送來哪些句子在 browser/page-outlines.spec.ts；哪些要畫、錯開的順序在 src/shared/page-outlines.test.ts。
 */
import { groundTruthPageTexts } from '../../src/testing/synthetic.ts';
import { overlayTexts } from '../overlay-helpers.ts';
import { FIRST_PAGES, TWO_PAGES } from './canvas-site.ts';
import { expect, pageHashOf, test } from './fixtures.ts';

test.use({ viewport: TWO_PAGES });

test('翻譯中每一句都有光帶，譯文蓋在同一個位置上，蓋上後光帶都收掉', async ({ openTab, mockSite }) => {
  const tab = await openTab(mockSite.canvasSiteUrl);
  const { page } = tab;
  const [candidate] = await tab.candidates();
  const { anchorId, rect } = candidate!;
  const pages = groundTruthPageTexts(FIRST_PAGES[0]);
  const { sub, text } = pages[0]!;
  const translating = text.balloons.map((b) => ({ id: b.id, kind: 'balloon' as const, box: b.balloonBbox, order: b.order }));
  await tab.send({ type: 'content:pageOutlines', pages: [{ anchorId, pageHash: pageHashOf(anchorId), subRect: sub, translating, waiting: [] }] });

  const outlines = page.locator('[data-naruhodo-overlay] [data-outline="translating"]');
  await expect(outlines).toHaveCount(translating.length);
  const drawn = await outlines.evaluateAll((els) =>
    els.map((el) => {
      const { x, y, width, height } = el.getBoundingClientRect();
      return { id: (el as HTMLElement).dataset.lineId!, x, y, width, height, hit: document.elementFromPoint(x + width / 2, y + height / 2)?.tagName };
    }),
  );
  for (const outline of drawn) {
    const { box } = translating.find((l) => l.id === outline.id)!;
    expect.soft(outline.x, `${outline.id} 左`).toBeCloseTo(rect.x + box.x * rect.width, 0);
    expect.soft(outline.y, `${outline.id} 上`).toBeCloseTo(rect.y + box.y * rect.height, 0);
    expect.soft(outline.width, `${outline.id} 寬`).toBeCloseTo(box.w * rect.width, 0);
    expect.soft(outline.height, `${outline.id} 高`).toBeCloseTo(box.h * rect.height, 0);
    // 不擋點擊：外圈底下點到的是 Page 本身
    expect.soft(outline.hit, `${outline.id} 底下點到的`).toBe('CANVAS');
  }

  // 譯文整頁一次蓋上，外圈都收掉。不先送空的清單：那樣外圈等不到譯文也會自己拿掉，看不出是譯文收掉的
  await tab.cover(anchorId, pages);
  await expect(page.locator('[data-naruhodo-overlay] [data-outline]')).toHaveCount(0);
  const texts = await overlayTexts(page);
  expect(texts.map((t) => t.id).sort()).toEqual(drawn.map((o) => o.id).sort());
  for (const { id, rect: r } of texts) {
    const o = drawn.find((d) => d.id === id)!;
    const inside = r.x >= o.x - 1 && r.y >= o.y - 1 && r.x + r.width <= o.x + o.width + 1 && r.y + r.height <= o.y + o.height + 1;
    expect.soft(inside, `譯文 ${id} 在外圈裡`).toBe(true);
  }
});
