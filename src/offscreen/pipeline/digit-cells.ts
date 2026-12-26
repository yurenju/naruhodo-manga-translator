/**
 * 直排的段裡縱中橫（橫排擠進一個字寬）的多位數（#422）：manga-ocr 讀整段時常少讀一位、第一位也常看錯
 * （5000 → 300），而且信心可以很高，門檻擋不住；只裁數字那一格再讀就讀得對。
 * 這裡從像素找出那幾格，並把單獨讀到的數字換回整段的原文。純函式，OCR 由 analyzePage 呼叫。
 */
import { intersection, union, type PixelBox } from './boxes.ts';
import type { Recognized } from './analyze.ts';
import type { GrayImage } from './reading-order.ts';

/**
 * 比它暗的像素算字。細筆畫（明體、縮小的頁）在低門檻下會斷開，粗筆畫在高門檻下會黏在一起，
 * 所以每個門檻都試，疊在一起的留最寬的（窄的是斷掉的半格）。
 */
const INK_THRESHOLDS = [128, 176, 80];
/** 三位以上才換：兩位數擠進一格，整段讀就讀得對。 */
const MIN_DIGITS = 3;
const MAX_DIGITS = 5;
/** 一格至少要看得出兩塊筆畫：頁縮小時相鄰的數字會黏成一塊，所以不要求每一位都分得開。 */
const MIN_PIECES = 2;
/** 數字的筆畫至少這麼高（px），再小就分不開了。 */
const MIN_HEIGHT = 8;
/** 擠進一格的數字很瘦：一塊（一位，或黏在一起的兩位）的寬 ÷ 高不超過這個值。 */
const MAX_PIECE_ASPECT = 0.75;
/** 同一格的數字一樣高、上緣對齊：差不超過高度的這個比例（加 1 px 的捨入）。 */
const ALIGN = 0.12;
/** 相鄰數字的空隙不超過高度的這個比例；字跟字的間隔比它大。 */
const MAX_GAP = 0.25;
/** 整格的寬 ÷ 高：大約一個字寬。 */
const MAX_CELL_ASPECT = 1.8;
/** 單獨讀的時候四周留的白，佔數字高度的比例：留太多會讀進鄰字的筆畫、字也變小。 */
const CELL_PADDING = 0.08;

/** 找到的一格：box 是裁給 OCR 的範圍，pieces 是看得出幾塊筆畫（位數至少這麼多）。 */
export interface DigitCell {
  box: PixelBox;
  pieces: number;
}

/** region 裡相連的墨水（8 方向），回傳每一塊的外框（Page 像素）。 */
function inkComponents({ gray, width, height }: GrayImage, [rx, ry, rw, rh]: PixelBox, ink: number): PixelBox[] {
  const left = Math.max(0, Math.floor(rx));
  const top = Math.max(0, Math.floor(ry));
  const w = Math.min(width, Math.ceil(rx + rw)) - left;
  const h = Math.min(height, Math.ceil(ry + rh)) - top;
  if (w <= 0 || h <= 0) return [];
  const pending = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (gray[(top + y) * width + left + x]! < ink) pending[y * w + x] = 1;
  const boxes: PixelBox[] = [];
  const stack: number[] = [];
  for (let start = 0; start < pending.length; start++) {
    if (!pending[start]) continue;
    let [x1, y1, x2, y2] = [w, h, 0, 0];
    pending[start] = 0;
    stack.push(start);
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % w;
      const y = (i - x) / w;
      x1 = Math.min(x1, x);
      x2 = Math.max(x2, x);
      y1 = Math.min(y1, y);
      y2 = Math.max(y2, y);
      for (let ny = Math.max(0, y - 1); ny <= Math.min(h - 1, y + 1); ny++) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(w - 1, x + 1); nx++) {
          const j = ny * w + nx;
          if (!pending[j]) continue;
          pending[j] = 0;
          stack.push(j);
        }
      }
    }
    boxes.push([left + x1, top + y1, x2 - x1 + 1, y2 - y1 + 1]);
  }
  return boxes;
}

/** 並排、一樣高、大約一個字寬的幾個瘦筆畫，每一組是一格。 */
function digitRows(components: readonly PixelBox[]): PixelBox[][] {
  const glyphs = components.filter(([, , w, h]) => h >= MIN_HEIGHT && w <= h * MAX_PIECE_ASPECT).sort((a, b) => a[0] - b[0]);
  const used = new Set<PixelBox>();
  const rows: PixelBox[][] = [];
  for (const first of glyphs) {
    if (used.has(first)) continue;
    const row = [first];
    const slack = first[3] * ALIGN + 1;
    for (const next of glyphs) {
      const last = row.at(-1)!;
      const gap = next[0] - (last[0] + last[2]);
      if (used.has(next) || gap < 0 || gap > first[3] * MAX_GAP) continue;
      if (Math.abs(next[1] - first[1]) <= slack && Math.abs(next[3] - first[3]) <= slack) row.push(next);
    }
    const box = union(row);
    if (row.length < MIN_PIECES || row.length > MAX_DIGITS || box[2] > box[3] * MAX_CELL_ASPECT) continue;
    for (const glyph of row) used.add(glyph);
    rows.push(row);
  }
  return rows;
}

/** 直排的段（textBbox）裡看起來像縱中橫多位數的格子，照閱讀順序（右欄先、上面先）。可能誤認別的字，要再看單獨讀的結果。 */
export function findDigitCells(page: GrayImage, textBbox: PixelBox): DigitCell[] {
  const rows = INK_THRESHOLDS.flatMap((ink) => digitRows(inkComponents(page, textBbox, ink)))
    .map((row) => ({ box: union(row), pieces: row.length }))
    .sort((a, b) => b.box[2] - a.box[2] || b.pieces - a.pieces);
  const cells: DigitCell[] = [];
  for (const { box: [x, y, w, h], pieces } of rows) {
    const pad = Math.round(h * CELL_PADDING) + 1;
    const left = Math.max(0, x - pad);
    const top = Math.max(0, y - pad);
    const box: PixelBox = [left, top, Math.min(page.width, x + w + pad) - left, Math.min(page.height, y + h + pad) - top];
    const same = cells.find((c) => intersection(c.box, box) > 0);
    // 同一格在別的門檻下分得比較開：位數至少那麼多，單獨讀少一位時才擋得下
    if (same) same.pieces = Math.max(same.pieces, pieces);
    else cells.push({ box, pieces });
  }
  return cells.sort((a, b) => (sameColumn(a.box, b.box) ? a.box[1] - b.box[1] : b.box[0] - a.box[0]));
}

const sameColumn = (a: PixelBox, b: PixelBox) => intersection([a[0], 0, a[2], 1], [b[0], 0, b[2], 1]) > Math.min(a[2], b[2]) / 2;

/**
 * 整段原文裡可能是多位數的一串：讀錯時會變成長得像的英文字母（5000 → SOM）。少讀一位的四位數還有三個字，
 * 所以兩個字以下的（月日、年齡、幾分鐘）不找，不多花時間。
 */
const DIGIT_LIKE = /[0-9A-Za-z$]{3,}/g;
/** 單獨讀的結果每一位至少要這麼有把握才採用。 */
const MIN_CELL_CONFIDENCE = 0.5;

/** 整段原文裡可能是多位數的幾串；沒有的段不用找數字格。 */
export const digitRuns = (text: string): string[] => text.match(DIGIT_LIKE) ?? [];

/** 換過的一處（trace 用）。 */
export interface DigitFix {
  from: string;
  to: string;
}

/** 單獨讀的結果可不可以採用：全是數字、位數合理（不比看得出的筆畫少）、每一位都有把握。 */
function usable({ text, confidences }: Recognized, { pieces }: DigitCell): boolean {
  return /^\d+$/.test(text) && text.length >= Math.max(MIN_DIGITS, pieces) && text.length <= MAX_DIGITS && confidences.every((c) => c >= MIN_CELL_CONFIDENCE);
}

/**
 * 把單獨讀到的數字（readings 跟 cells 一一對應）換回整段的原文。哪個數字換哪一串只靠順序，所以可以採用的格數要跟原文裡
 * 可能是數字的串數一樣；對不上就整段不換，寧可照舊也不換錯地方。單獨讀反而比較短的不換；一樣長時，單獨讀比較有把握才換。
 */
export function applyDigitCells(whole: Recognized, cells: readonly DigitCell[], readings: readonly Recognized[]): { ocr: Recognized; fixes: DigitFix[] } {
  const numbers = readings.filter((reading, i) => usable(reading, cells[i]!));
  const runs = [...whole.text.matchAll(DIGIT_LIKE)];
  if (runs.length !== numbers.length) return { ocr: whole, fixes: [] };
  const fixes: DigitFix[] = [];
  const text = [...whole.text];
  const confidences = [...whole.confidences];
  const candidates = whole.candidates && [...whole.candidates];
  // 從後面換起，前面的位置才不會跑掉
  for (let i = runs.length - 1; i >= 0; i--) {
    const from = runs[i]![0];
    const number = numbers[i]!;
    if (from === number.text || number.text.length < from.length) continue;
    const at = Array.from(whole.text.slice(0, runs[i]!.index)).length;
    if (number.text.length === from.length && Math.min(...number.confidences) <= Math.min(...whole.confidences.slice(at, at + from.length))) continue;
    text.splice(at, from.length, ...number.text);
    confidences.splice(at, from.length, ...number.confidences);
    candidates?.splice(at, from.length, ...[...number.text].map(() => undefined));
    fixes.unshift({ from, to: number.text });
  }
  return { ocr: { text: text.join(''), confidences, ...(candidates ? { candidates } : {}) }, fixes };
}
