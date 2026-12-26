import { describe, expect, it } from 'vitest';
import { readGray, readGroundTruth } from '../../testing/synthetic.ts';
import type { Recognized } from './analyze.ts';
import { applyDigitCells, findDigitCells, type DigitCell } from './digit-cells.ts';

describe('findDigitCells：從像素找縱中橫的多位數（#422）', () => {
  const page = readGray('p10-digits');
  const { texts } = readGroundTruth('p10-digits');
  const cellsOf = (ja: string) => findDigitCells(page, texts.find((t) => t.ja.startsWith(ja))!.textBbox);

  it('擠進一格的四位數找得到，裁切範圍包住整格、不含下一個字', () => {
    const [cell] = cellsOf('5000円');
    expect(cell).toMatchObject({ pieces: 4 });
    const [x, y, w, h] = cell!.box;
    // 圖上這格數字在 x 749–776、y 118–137，下一個字從 y 141 開始
    expect(x).toBeLessThanOrEqual(749);
    expect(x + w).toBeGreaterThanOrEqual(776);
    expect(y).toBeLessThanOrEqual(118);
    expect(y + h).toBeGreaterThanOrEqual(137);
    expect(y + h).toBeLessThanOrEqual(142);
  });

  it('同一段有兩個數字：右欄的先', () => {
    const cells = cellsOf('8600円').filter((c) => c.pieces >= 3);
    expect(cells).toHaveLength(2);
    expect(cells[0]!.box[0]).toBeGreaterThan(cells[1]!.box[0]);
  });

  it('比高還寬的直排段、黑底白字的段也找得到', () => {
    expect(cellsOf('もう').map((c) => c.pieces)).toContain(4);
    expect(cellsOf('あと一歩')).toContainEqual(expect.objectContaining({ pieces: 4, inverted: true }));
  });

  it('一字一格的數字不是縱中橫，不會有三塊以上並排的格子', () => {
    expect(cellsOf('５０００円').filter((c) => c.pieces >= 3)).toEqual([]);
  });
});

describe('applyDigitCells：把單獨讀到的數字換回原文（#422）', () => {
  const cell = (pieces: number): DigitCell => ({ box: [0, 0, 10, 10], pieces, inverted: false });
  const read = (text: string, confidence = 0.9): Recognized => ({ text, confidences: [...text].map(() => confidence) });

  it('少讀一位的換成單獨讀的結果，信心也換成單獨讀的', () => {
    const { ocr, fixes } = applyDigitCells(read('あと300個', 0.4), [cell(4)], [read('5000', 0.95)]);
    expect(ocr).toEqual({ text: 'あと5000個', confidences: [0.4, 0.4, 0.95, 0.95, 0.95, 0.95, 0.4] });
    expect(fixes).toEqual([{ from: '300', to: '5000' }]);
  });

  it('數字被讀成英文字母也換得回來', () => {
    expect(applyDigitCells(read('SOM個', 0.3), [cell(4)], [read('5000')]).ocr.text).toBe('5000個');
  });

  it('兩個數字照順序換；兩位以下的數字和不是數字的格子不影響對應', () => {
    const { ocr } = applyDigitCells(read('12月に800から500へ'), [cell(2), cell(4), cell(4)], [read('い'), read('8600'), read('2500')]);
    expect(ocr.text).toBe('12月に8600から2500へ');
  });

  it('候選字跟著換，後面的字仍對得上', () => {
    const candidates = [[{ text: '3', probability: 0.4 }], [], [], [{ text: '個', probability: 1 }]];
    const { ocr } = applyDigitCells({ ...read('300個'), candidates }, [cell(4)], [read('5000')]);
    expect(ocr.candidates).toEqual([undefined, undefined, undefined, undefined, [{ text: '個', probability: 1 }]]);
  });

  it.each([
    ['單獨讀的位數比看得出的筆畫少', cell(4), read('500')],
    ['單獨讀沒把握', cell(4), read('5000', 0.4)],
    ['單獨讀到的不全是數字', cell(4), read('50OO')],
    ['原文的數字不像是它讀錯的', cell(4), read('8712')],
    ['格數跟數字的串數對不上', cell(2), read('い')],
  ])('%s：原文不動', (_, digitCell, reading) => {
    const whole = read('あと300個', 0.4);
    expect(applyDigitCells(whole, [digitCell], [reading])).toEqual({ ocr: whole, fixes: [] });
  });

  it('讀得很有把握的英文字不是數字，不換', () => {
    const whole = read('VIP席は50円', 0.95);
    expect(applyDigitCells(whole, [cell(4)], [read('5000')])).toEqual({ ocr: whole, fixes: [] });
  });

  it('一樣長時，單獨讀比較有把握才換', () => {
    expect(applyDigitCells(read('355日', 0.5), [cell(3)], [read('365', 0.9)]).ocr.text).toBe('365日');
    expect(applyDigitCells(read('365日', 0.9), [cell(3)], [read('385', 0.6)]).ocr.text).toBe('365日');
  });
});
