/**
 * browser test 用的假 Engine（ADR 0007）：不跑模型，重播真模型在合成頁上錄下來的結果（testdata/synthetic/recorded-ocr.json，
 * `npm run record:ocr` 產生）。重播的是真模型的框與讀到的字，不是 ground truth：框比文字大一圈、旁白框有時被當成框外文字，
 * 這些行為跟 e2e 一致。
 *
 * 送進來的 Page 通常已經去黑邊、Spread 也切成兩頁（spread.ts），就是錄製時的某個範圍縮放後的樣子；
 * 白底的仿電子書閱讀器不去邊，合成頁是等比例縮放、置中在留白裡。縮成小灰階圖跟每個範圍比，挑最像的；
 * 差太多就 throw，不默默回傳錯的答案。分組、閱讀順序、座標換算仍走真的 analyzePage。
 */
import type { RatioRect } from '../shared/page-text.ts';
import type { OrtEngine } from './ort-engine.ts';
import type { Detection, PageImage, Recognized } from './pipeline/analyze.ts';
import { area, intersection, type PixelBox } from './pipeline/boxes.ts';
import type { Candidate } from './pipeline/name-fix.ts';
import type { GrayImage } from './pipeline/reading-order.ts';

/**
 * 一段的 OCR 結果。ocrConfidence：真模型讀到的非標點字最低信心（ADR 0009）。
 * candidates（選填，手寫的，#228）：第幾個字（code point）→ 那一步的候選，測修名字用；`npm run record:ocr` 重錄時照原文保留。
 */
export interface RecordedText {
  原文: string;
  ocrConfidence?: number;
  candidates?: Record<string, Candidate[]>;
}

/** 真模型在一個範圍（整張合成圖，或 Spread 的一頁）上的結果；框是相對這個範圍的比例。 */
export interface RecordedOcr {
  /** 合成頁 id（testdata/synthetic/out/<id>.png）。 */
  id: string;
  /** 合成圖裡的範圍 [x, y, w, h]（像素）。 */
  rect: PixelBox;
  balloons: ({ balloonBbox: RatioRect; textBbox: RatioRect } & RecordedText)[];
  looseText: ({ bbox: RatioRect } & RecordedText)[];
}

const THUMB = 32;
/** 縮圖每個像素平均差多少（0～255）以內才算同一頁。已翻譯的頁（覆蓋層蓋著 Balloon）也要認得出來。 */
const MAX_DIFF = 40;
/** 長寬比差在這個比例（log 尺度）以內，就當成 Page 剛好是這個範圍。 */
const MAX_ASPECT_DIFF = 0.1;

/** 灰階圖的積分圖：任一矩形的總和 O(1)。一張 Page 建一次，跟每個錄製範圍比都用它。 */
interface Integral {
  sum: Float64Array;
  width: number;
  height: number;
}

function integralOf({ gray, width, height }: GrayImage): Integral {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let py = 0; py < height; py++) {
    let row = 0;
    for (let px = 0; px < width; px++) {
      row += gray[py * width + px]!;
      sum[(py + 1) * stride + px + 1] = sum[py * stride + px + 1]! + row;
    }
  }
  return { sum, width, height };
}

/** 灰階圖裡 rect 範圍平均成 32×32；錄製的範圍與送進來的 Page 用同一個函式。 */
function thumbnail({ sum, width, height }: Integral, [x, y, w, h]: PixelBox): Float64Array {
  const stride = width + 1;
  const clamp = (v: number, max: number) => Math.min(max, Math.max(0, Math.round(v)));
  const at = (px: number, py: number) => sum[clamp(py, height) * stride + clamp(px, width)]!;
  const thumb = new Float64Array(THUMB * THUMB);
  for (let ty = 0; ty < THUMB; ty++) {
    for (let tx = 0; tx < THUMB; tx++) {
      const x1 = x + (tx * w) / THUMB;
      const x2 = x + ((tx + 1) * w) / THUMB;
      const y1 = y + (ty * h) / THUMB;
      const y2 = y + ((ty + 1) * h) / THUMB;
      const cells = Math.max(1, (clamp(x2, width) - clamp(x1, width)) * (clamp(y2, height) - clamp(y1, height)));
      thumb[ty * THUMB + tx] = (at(x2, y2) - at(x1, y2) - at(x2, y1) + at(x1, y1)) / cells;
    }
  }
  return thumb;
}

const meanDiff = (a: Float64Array, b: ArrayLike<number>) => a.reduce((sum, v, i) => sum + Math.abs(v - b[i]!), 0) / a.length;

/** 範圍在 Page 裡的位置：長寬比相近就是拉滿整張（已去邊），否則是等比例縮放置中（留白沒去掉）。 */
function placement({ width, height }: { width: number; height: number }, [, , rw, rh]: PixelBox): PixelBox {
  if (Math.abs(Math.log(rw / rh) - Math.log(width / height)) <= MAX_ASPECT_DIFF) return [0, 0, width, height];
  const scale = Math.min(width / rw, height / rh);
  return [(width - rw * scale) / 2, (height - rh * scale) / 2, rw * scale, rh * scale];
}

/**
 * 每個錄製範圍的參考縮圖（跟 recorded 同序）。imageOf：合成圖裡某個範圍的灰階圖（Node 解 PNG）。
 * e2e build 時先算好（scripts/build.ts 寫進 FAKE_ENGINE_THUMBS），瀏覽器裡不必每個測試都解碼合成圖、重算一次。
 */
export function referenceThumbnails(recorded: readonly RecordedOcr[], imageOf: (id: string, rect: PixelBox) => GrayImage): number[][] {
  return recorded.map((r) => {
    const gray = imageOf(r.id, r.rect);
    // 一位小數就夠：認頁的門檻是平均差 MAX_DIFF（0～255）
    return [...thumbnail(integralOf(gray), [0, 0, gray.width, gray.height])].map((v) => Math.round(v * 10) / 10);
  });
}

/** e2e build 裡參考縮圖的檔案（相對外掛根目錄）。 */
export const FAKE_ENGINE_THUMBS = 'synthetic/fake-engine-thumbs.json';

/** 認頁：給一張 Page 的灰階圖，回傳它是哪個錄製的範圍、擺在 Page 的哪裡。thumbs：referenceThumbnails 算好的參考縮圖。 */
export function createPageMatcher(recorded: readonly RecordedOcr[], thumbs: readonly ArrayLike<number>[]) {
  if (thumbs.length !== recorded.length) throw new Error(`FakeEngine 的參考縮圖跟錄製結果對不上（${thumbs.length}／${recorded.length}），重新 npm run build:e2e`);
  return (gray: GrayImage): { recorded: RecordedOcr; at: PixelBox } => {
    // 積分圖只建一次：每個範圍各建一次的話，一頁就多出十幾份全尺寸的陣列
    const integral = integralOf(gray);
    let best: { recorded: RecordedOcr; at: PixelBox; diff: number } | undefined;
    recorded.forEach((r, i) => {
      const at = placement(gray, r.rect);
      const diff = meanDiff(thumbnail(integral, at), thumbs[i]!);
      if (!best || diff < best.diff) best = { recorded: r, at, diff };
    });
    if (!best || best.diff > MAX_DIFF) {
      const closest = best ? `最接近 ${best.recorded.id}（差 ${best.diff.toFixed(1)}）` : '沒有錄製的範圍';
      throw new Error(`FakeEngine 認不出這是哪張合成頁：${closest}`);
    }
    return best;
  };
}

/**
 * 故意讓 detect 變慢（測佇列排程時模擬 OCR 很慢）。pages：只有這些合成頁（id）變慢，沒給就每頁都慢；
 * 只需要某一頁慢的測試不必每頁都等（#347）。
 */
export interface FakeOcrDelay {
  ms: number;
  pages?: readonly string[];
}

/** recorded：錄製的結果；thumbsUrl：e2e build 算好的參考縮圖（FAKE_ENGINE_THUMBS）。 */
export async function createFakeEngine(recorded: readonly RecordedOcr[], thumbsUrl: string, delay?: FakeOcrDelay): Promise<OrtEngine> {
  const thumbs = (await (await fetch(thumbsUrl)).json()) as number[][];
  return engineFrom(createPageMatcher(recorded, thumbs), delay);
}

/** 認頁之後的部分：錄製的框換回 Page 像素當成偵測結果，recognize 用框對回錄到的字（unit test 直接用 Node 版的 matcher）。 */
export function engineFrom(match: ReturnType<typeof createPageMatcher>, delay?: FakeOcrDelay): OrtEngine {
  /** detect 認出的頁上每段文字（Page 像素），給接下來的 recognize 對回原文。 */
  const recognized = new WeakMap<PageImage, ({ textBbox: PixelBox } & RecordedText)[]>();

  return {
    executionProvider: 'wasm',
    threads: 1,
    async release() {},
    async detect(image) {
      const {
        recorded: { id, balloons, looseText },
        at: [ax, ay, aw, ah],
      } = match(image.gray());
      if (delay?.ms && (!delay.pages || delay.pages.includes(id))) await new Promise((resolve) => setTimeout(resolve, delay.ms));
      const toPage = ({ x, y, w, h }: RatioRect): PixelBox => [ax + x * aw, ay + y * ah, w * aw, h * ah];
      const same = (a: RatioRect, b: RatioRect) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;
      recognized.set(image, [
        ...balloons.map(({ textBbox, ...text }) => ({ ...text, textBbox: toPage(textBbox) })),
        ...looseText.map(({ bbox, ...text }) => ({ ...text, textBbox: toPage(bbox) })),
      ]);
      return [
        // 沒有外框的 Balloon（偵測到 text_bubble、沒有 bubble）錄下來時 balloonBbox 等於 textBbox
        ...balloons.flatMap((b): Detection[] => [
          ...(same(b.balloonBbox, b.textBbox) ? [] : [{ label: 'bubble' as const, score: 1, box: toPage(b.balloonBbox) }]),
          { label: 'text_bubble', score: 1, box: toPage(b.textBbox) },
        ]),
        ...looseText.map((l): Detection => ({ label: 'text_free', score: 1, box: toPage(l.bbox) })),
      ];
    },
    async recognize(image, boxes) {
      const texts = recognized.get(image) ?? [];
      // 只錄了每段的最低信心，所以每個字都給這個值：analyzePage 算出來的最低信心就等於錄下來的
      return boxes.map((box): Recognized => {
        let best: RecordedText & { cover: number } = { 原文: '', cover: 0 };
        for (const t of texts) {
          const cover = intersection(box, t.textBbox) / area(t.textBbox);
          if (cover > best.cover) best = { ...t, cover };
        }
        const chars = [...best.原文];
        return {
          text: best.原文,
          confidences: chars.map(() => best.ocrConfidence ?? 1),
          ...(best.candidates ? { candidates: chars.map((_, i) => best.candidates![i]) } : {}),
        };
      });
    },
  };
}
