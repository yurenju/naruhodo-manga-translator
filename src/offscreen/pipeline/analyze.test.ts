import { describe, expect, it } from 'vitest';
import type { PixelBox } from './boxes.ts';
import { analyzePage, type Detection, type Engine, type PageImage } from './analyze.ts';
import type { Candidate } from './name-fix.ts';

/** 1000×2000 的全白頁：整頁是背景、沒有 Panel，順序只看座標（右先、上先）。 */
function whitePage(): PageImage {
  const width = 1000;
  const height = 2000;
  return {
    width,
    height,
    rgb640: () => new Uint8Array(640 * 640 * 3).fill(255),
    gray: () => ({ gray: new Uint8Array(width * height).fill(255), width, height }),
    crop224: (box) => new Uint8Array(224 * 224).fill(box[0] % 256),
  };
}

/** 白底頁上畫幾塊黑色（字）；整頁是背景、沒有 Panel。 */
function inkPage(width: number, height: number, ink: PixelBox[]): PageImage {
  const gray = new Uint8Array(width * height).fill(255);
  for (const [x, y, w, h] of ink) for (let r = y; r < y + h; r++) gray.fill(0, r * width + x, r * width + x + w);
  return { ...whitePage(), width, height, gray: () => ({ gray, width, height }) };
}

/** OCR 讀到的一段：每個字的信心依序列出；只給字串時每個字都是 0.99。 */
type FakeOcr = string | { text: string; confidences: number[] };

/** 假的模型：偵測回傳固定的框；OCR 依裁切框的左緣查表。 */
function fakeEngine(detections: Detection[], textsByLeft: Record<number, FakeOcr>): Engine & { crops: PixelBox[] } {
  const crops: PixelBox[] = [];
  return {
    crops,
    detect: async () => detections,
    recognize: async (_image, boxes) => {
      crops.push(...boxes);
      return boxes.map((b) => {
        const ocr = Object.entries(textsByLeft).find(([left]) => Math.abs(Number(left) - b[0]) < 30)?.[1] ?? '';
        return typeof ocr === 'string' ? { text: ocr, confidences: [...ocr].map(() => 0.99) } : ocr;
      });
    },
  };
}

const det = (label: Detection['label'], box: PixelBox, score = 0.9): Detection => ({ label, box, score });

describe('analyzePage：偵測結果 → Balloon／Loose Text', () => {
  it('Balloon 內的文字框歸到 Balloon；Balloon 外的文字是 Loose Text；座標換成 0～1 比例；讀音與羅馬拼音來自 kuromoji', async () => {
    const engine = fakeEngine(
      [
        det('bubble', [600, 100, 300, 400]),
        det('text_bubble', [700, 150, 100, 300]),
        det('text_free', [100, 1000, 200, 100]),
      ],
      { 700: '今日は', 100: 'ドドド' },
    );

    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: `讀音:${ja}`, 讀音分詞: [{ 原文: ja, 讀音: `詞:${ja}` }], 羅馬拼音: `羅馬拼音:${ja}`, 羅馬拼音分詞: [{ 原文: ja, 羅馬拼音: `詞:${ja}` }] }));

    expect(page.balloons).toEqual([
      {
        id: 'b1',
        order: 1,
        balloonBbox: { x: 0.6, y: 0.05, w: 0.3, h: 0.2 },
        textBbox: { x: 0.7, y: 0.075, w: 0.1, h: 0.15 },
        orientation: 'vertical',
        原文: '今日は',
        讀音: '讀音:今日は',
        讀音來源: 'kuromoji',
        讀音分詞: [{ 原文: '今日は', 讀音: '詞:今日は' }],
        羅馬拼音: '羅馬拼音:今日は',
        羅馬拼音分詞: [{ 原文: '今日は', 羅馬拼音: '詞:今日は' }],
        譯文: '',
        unreadable: false,
        ocrConfidence: 0.99,
      },
    ]);
    expect(page.looseText).toEqual([
      {
        id: 'l1',
        order: 2,
        bbox: { x: 0.1, y: 0.5, w: 0.2, h: 0.05 },
        orientation: 'horizontal',
        原文: 'ドドド',
        讀音: '讀音:ドドド',
        讀音來源: 'kuromoji',
        讀音分詞: [{ 原文: 'ドドド', 讀音: '詞:ドドド' }],
        羅馬拼音: '羅馬拼音:ドドド',
        羅馬拼音分詞: [{ 原文: 'ドドド', 羅馬拼音: '詞:ドドド' }],
        譯文: '',
        unreadable: false,
        ocrConfidence: 0.99,
      },
    ]);
  });

  it('沒有文字的 Balloon（臉被當成 Balloon）與 OCR 只讀出標點的都丟掉，順序重新編號', async () => {
    const engine = fakeEngine(
      [
        det('bubble', [800, 100, 150, 150]), // 沒有文字框
        det('text_bubble', [600, 100, 50, 200]), // 只讀出「…」
        det('text_bubble', [300, 100, 50, 200]),
      ],
      { 600: '……', 300: 'はい' },
    );

    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    expect(page.balloons.map((b) => [b.id, b.order, b.原文])).toEqual([['b1', 1, 'はい']]);
    expect(page.looseText).toEqual([]);
  });

  it('同一種重疊太多的框只留分數高的；分數低於門檻的不算', async () => {
    const engine = fakeEngine(
      [
        det('text_bubble', [500, 100, 100, 300], 0.9),
        det('text_bubble', [505, 110, 90, 280], 0.6),
        det('text_bubble', [100, 100, 100, 300], 0.3),
      ],
      { 500: 'ひとつ', 100: 'ふたつ' },
    );

    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    expect(page.balloons.map((b) => b.原文)).toEqual(['ひとつ']);
  });

  it('同一段字被同時標成框內文字與框外文字：只留分數高的那個，不變成兩句', async () => {
    const engine = fakeEngine(
      [
        det('text_free', [500, 100, 100, 300], 0.8),
        det('text_bubble', [500, 100, 100, 300], 0.6),
        det('text_bubble', [100, 100, 100, 300], 0.9),
        det('text_free', [102, 104, 96, 290], 0.5),
      ],
      { 500: 'そとの字', 100: 'なかの字' },
    );

    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    expect(page.looseText.map((l) => l.原文)).toEqual(['そとの字']);
    expect(page.balloons.map((b) => b.原文)).toEqual(['なかの字']);
  });

  it('Balloon 外框跟它裡面的文字框幾乎一樣大：兩個都留，文字照樣歸給 Balloon', async () => {
    const engine = fakeEngine([det('bubble', [500, 100, 100, 300], 0.9), det('text_bubble', [505, 105, 90, 290], 0.8)], { 505: 'せりふ' });

    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    expect(page.balloons).toHaveLength(1);
    expect(page.balloons[0]).toMatchObject({ 原文: 'せりふ', balloonBbox: { x: 0.5, y: 0.05, w: 0.1, h: 0.15 } });
  });

  it('OCR 的裁切範圍是文字框往外擴（短邊的 8%＋2 px），不超出 Page', async () => {
    const engine = fakeEngine([det('text_free', [0, 100, 100, 300])], { 0: 'あ' });

    await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    // pad = round(100 × 0.08) + 2 = 10；左邊夾到 0，寬度維持 100＋2×10（跟 #7 的 prototype 一樣）
    expect(engine.crops).toEqual([[0, 90, 120, 320]]);
  });

  it('裁切範圍碰到別段的文字框就從那一邊切掉，OCR 不讀進隔壁的字', async () => {
    // 真實網站上兩個 Balloon 重疊：左邊那段的裁切範圍蓋到右邊那段最左一行，句首多讀出亂碼、信心低到被擋（ADR 0009）
    const engine = fakeEngine([det('text_bubble', [198, 113, 148, 163]), det('text_bubble', [103, 152, 105, 298])], { 198: 'みぎ', 103: 'ひだり' });

    await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    // 兩個文字框重疊在 x 198～208：白頁上那一帶沒有字，兩段都切在中間
    expect(engine.crops).toEqual([
      [203, 99, 157, 191], // 左緣切到重疊帶的中間
      [93, 142, 110, 318], // 右緣切到重疊帶的中間
    ]);
  });

  it('鄰段文字框的邊伸進自己的字：切在兩段字之間的空白，不切掉自己字的上緣', async () => {
    // 真實網站上斜對角相鄰的兩個 Balloon：上面那段的文字框下緣比它的字低，伸進下面那段第一個字。
    // 沿框邊切會切掉「午」「6」的頭，OCR 讀成「千」「60」、信心低到被擋（ADR 0009）
    const above: PixelBox = [519, 763, 78, 148]; // 下緣 911
    const below: PixelBox = [478, 886, 78, 183];
    const image = inkPage(814, 1155, [
      [525, 770, 30, 50], // 上面那段的字
      [565, 770, 30, 105],
      [557, 878, 6, 11], // 上面那段最後一字伸到下面那段裁切範圍裡的筆畫
      [525, 903, 30, 157], // 下面那段的字：第一個字的頂在 903
      [485, 905, 30, 85],
    ]);
    const engine = fakeEngine([det('text_bubble', above), det('text_bubble', below)], { 470: 'した', 511: 'うえ' });

    await analyzePage(engine, image, (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    const [, top] = engine.crops.find((c) => c[0] < 500)!;
    expect(top).toBeLessThan(903); // 自己的字整個留著
    expect(top).toBeGreaterThanOrEqual(889); // 上面那段伸進來的筆畫切掉
  });

  it('兩段字之間的空隙被 Balloon 框線穿過：只看自己文字框那幾欄找空白，不切掉自己字的上緣', async () => {
    // 真實網站上上下相鄰、互相重疊的兩個 Balloon（trace 的實際框）：上面那段的文字框下緣 1058 伸進下面那段，
    // 下面那段的字頂在 1045。兩段字之間的每一列都有框線（下面 Balloon 自己的左上弧、上面 Balloon 的框線）經過，
    // 只是都在下面那段文字框的欄位外；看整個裁切寬就找不到空白、退回切在 1058，切掉第一個字的頭、讀成別的字，信心 0.07 被擋
    const above: PixelBox = [689, 849, 164, 209];
    const below: PixelBox = [535, 1027, 183, 207];
    const arc: PixelBox[] = Array.from({ length: 27 }, (_, k): PixelBox => [549 - k, 1018 + k, 4, 1]); // x 549 → 523
    const image = inkPage(901, 1316, [
      ...arc,
      [560, 1240, 170, 3], // 下面 Balloon 的底弧：橫穿每一欄，右邊沒有整欄空白可切
      [724, 1024, 4, 19], // 上面 Balloon 的框線：先在欄位外往下
      ...Array.from({ length: 13 }, (_, k): PixelBox => [714 - 2 * k, 1045 + k, 3, 1]), // 再掃過欄位右緣，右邊也沒有空白可切
      [728, 860, 20, 190], // 上面那段的字（最左一欄，底在 1050）
      [655, 1045, 26, 180], // 下面那段的字：每欄的頂都在 1045
      [687, 1045, 7, 30], // 第一欄名字旁的注音：右邊也沒有空白可切
      [597, 1045, 20, 180],
      [565, 1047, 18, 120],
    ]);
    const engine = fakeEngine([det('text_bubble', above), det('text_bubble', below)], { 674: 'うえ', 518: 'した' });

    await analyzePage(engine, image, (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    const [x, y, w, h] = engine.crops.find((c) => c[0] < 600)!;
    // 自己的字整個留著（左 565、右 694 含注音、頂 1045）
    expect([x <= 565, x + w >= 694, y < 1045]).toEqual([true, true, true]);
    // 上面那段的字（x 728～748、底 1050）切掉
    expect(x + w <= 728 || y >= 1050).toBe(true);
    expect(h).toBeGreaterThan(0);
  });

  it('好幾種切法都留得住自己的字：挑切完不留鄰段的字的，不只看面積', async () => {
    // 真實網站上右上方的 Balloon 疊在左下那段上（trace 的實際框與墨水範圍）。右邊那段的文字框下緣 286 穿過左邊那段的文字框，
    // 切上面會找到自己字上方的留白（y 160～175），面積比切右邊大一點，可是右邊那段最左一行（x 172～191）還留在裁切範圍裡：
    // OCR 在句首多讀出鄰段的三個假名，信心 0.14 被擋（ADR 0009）
    const right: PixelBox = [164, 73, 127, 213];
    const left: PixelBox = [59, 160, 111, 206];
    const image = inkPage(814, 1155, [
      [172, 84, 20, 142], // 右邊那段最左一行
      [205, 84, 20, 190],
      [69, 176, 24, 179], // 左邊那段的字：三行，頂在 176
      [102, 176, 23, 179],
      [135, 176, 24, 179],
    ]);
    const engine = fakeEngine([det('text_bubble', right), det('text_bubble', left)], { 152: 'みぎ', 48: 'ひだり' });

    await analyzePage(engine, image, (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    const [x, y, w] = engine.crops.find((c) => c[0] < 100)!;
    expect([x <= 69, x + w >= 159, y < 176]).toEqual([true, true, true]); // 自己的字整個留著
    expect(x + w).toBeLessThanOrEqual(172); // 右邊那段的字切掉
  });

  it('切了會少掉自己文字框兩成以上的，就不切', async () => {
    const engine = fakeEngine([det('text_bubble', [500, 100, 100, 300]), det('text_free', [430, 100, 100, 150])], { 500: 'ながい', 430: 'ドン' });
    // 兩段的字疊在一起：重疊帶裡沒有空白可切
    const image = inkPage(1000, 2000, [[430, 100, 170, 300]]);

    await analyzePage(engine, image, (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }));

    // 第一段 pad = 10：留下最多的切法是左緣切到 530，但會少掉自己 30% 的寬，所以照原本的外擴範圍
    expect(engine.crops[0]).toEqual([490, 90, 120, 320]);
  });

  it('accept 不收的框（長 Page 被切到或已收過的）不做 OCR、不出現在結果，順序照收下的編', async () => {
    const engine = fakeEngine(
      [
        det('bubble', [600, 0, 300, 400]),
        det('text_bubble', [700, 50, 100, 300]),
        det('text_bubble', [300, 1000, 50, 200]),
      ],
      { 700: 'きれた', 300: 'のこる' },
    );

    // 只收沒碰到上緣的框；Balloon 看的是外框
    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }), { accept: (box) => box.y > 0 });

    expect(page.balloons.map((b) => [b.id, b.order, b.原文])).toEqual([['b1', 1, 'のこる']]);
    expect(engine.crops).toHaveLength(1);
  });
});

describe('analyzePage：OCR 信心門檻（ADR 0009）', () => {
  /** 四個 Balloon 由右到左排開，每個 OCR 讀出 text、各字信心 confidences。 */
  async function analyzeWith(...ocrs: { text: string; confidences: number[] }[]) {
    const lefts = [800, 600, 400, 200];
    const engine = fakeEngine(
      ocrs.map((_, i) => det('text_bubble', [lefts[i]!, 100, 50, 200])),
      Object.fromEntries(ocrs.map((ocr, i) => [lefts[i]!, ocr])),
    );
    return (await analyzePage(engine, whitePage(), (ja) => ({ 讀音: ja, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }))).balloons;
  }

  it('每段記下非標點字的最低信心：標點、長音、―…〜 不算', async () => {
    const [b1] = await analyzeWith({ text: 'あー…ねえ!?―〜', confidences: [0.9, 0.01, 0.02, 0.6, 0.7, 0.03, 0.04, 0.05, 0.06] });

    expect(b1!.ocrConfidence).toBe(0.6);
  });

  it('最低信心低於 0.25 的段當成 unreadable；剛好 0.25 的照常', async () => {
    const balloons = await analyzeWith(
      { text: 'あいう', confidences: [0.9, 0.2499, 0.9] },
      { text: 'かきく', confidences: [0.9, 0.25, 0.9] },
      { text: 'さ。', confidences: [0.9, 0.1] },
    );

    expect(balloons.map((b) => [b.原文, b.unreadable])).toEqual([
      ['あいう', true],
      ['かきく', false],
      ['さ。', false],
    ]);
  });

  // 真實網站：句尾加了假名注音的名字與「!!」被讀成「177」，前面每個字信心都是 1（離線重跑 manga-ocr 的逐字信心）
  const sure = (n: number) => Array<number>(n).fill(1);

  it('低信心的字全擠在句尾、前面至少 4 個可靠的字：剪掉句尾那段，其餘照常翻譯', async () => {
    const [b1] = await analyzeWith({ text: '人をからかっちゃだめだぞ177', confidences: [...sure(12), 0.26, 0.37, 0.2] });

    expect(b1).toMatchObject({ 原文: '人をからかっちゃだめだぞ', unreadable: false, ocrConfidence: 1, ocrDropped: '177' });
  });

  it('句尾剪掉的那段裡夾的標點一起剪；剪完留下句子原本的標點', async () => {
    const [b1] = await analyzeWith({ text: 'あいうえ!x!y', confidences: [...sure(5), 0.1, 0.9, 0.3] });

    expect(b1).toMatchObject({ 原文: 'あいうえ!', unreadable: false, ocrDropped: 'x!y' });
  });

  it('低信心的字夾在句子中間：照樣整段 unreadable、原文不動', async () => {
    // 照真實網站的 Loose Text 亂碼改寫：字數與每個字的信心照原樣
    const text = '駅前楽みりよ一緒に練習したいな〜先輩はあ';
    const confidences = [0.93, 0.99, 0.26, 0.94, 0.31, 0.78, 1, 0.99, 1, 0.98, 0.97, 1, 0.97, 0.76, 0.96, 0.52, 0.33, 0.24, 0.18, 0.29];
    const [b1] = await analyzeWith({ text, confidences });

    expect(b1).toMatchObject({ 原文: text, unreadable: true, ocrConfidence: 0.18 });
    expect(b1).not.toHaveProperty('ocrDropped');
  });

  it('剪完剩不到 4 個可靠的字：整段 unreadable', async () => {
    const balloons = await analyzeWith(
      { text: 'あいうx', confidences: [...sure(3), 0.1] },
      { text: 'ゴポ...', confidences: [0.29, 0.22, 0.42, 1, 1] },
    );

    expect(balloons.map((b) => [b.原文, b.unreadable])).toEqual([
      ['あいうx', true],
      ['ゴポ...', true],
    ]);
  });

  it('句尾信心介於 0.25 與 0.5、整段沒被門檻擋：原文不剪', async () => {
    const [b1] = await analyzeWith({ text: 'あいうえお', confidences: [...sure(4), 0.3] });

    expect(b1).toMatchObject({ 原文: 'あいうえお', unreadable: false, ocrConfidence: 0.3 });
    expect(b1).not.toHaveProperty('ocrDropped');
  });
});

describe('analyzePage：用 Series Notes 的名字修形近字（#228）', () => {
  /** 一個 Balloon，OCR 讀出 text；candidates 是「第幾個字 → 那一步的候選」，其他字沒有候選、信心 0.99。 */
  async function analyzeOne(text: string, names: string[], candidates: Record<number, Candidate[]>, confidences?: number[]) {
    const ocr = {
      text,
      confidences: confidences ?? [...text].map(() => 0.99),
      candidates: [...text].map((_, i) => candidates[i]),
    };
    const engine = fakeEngine([det('text_bubble', [800, 100, 50, 200])], { 800: ocr });
    const fixes: unknown[] = [];
    const page = await analyzePage(engine, whitePage(), (ja) => ({ 讀音: `讀音:${ja}`, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] }), { notesNames: names, onNameFix: (fix) => fixes.push(fix) });
    return { balloon: page.balloons[0]!, fixes };
  }

  it('正確的字在前 3 名候選、機率 ≥ 0.05 就換掉；修過的字不算進最低信心，讀音用修過的原文', async () => {
    // 「丼」的信心 0.2 本來會被門檻 0.25 擋下
    const { balloon, fixes } = await analyzeOne('桜丼さん', ['桜井'], { 1: [{ text: '丼', probability: 0.2 }, { text: '井', probability: 0.15 }, { text: '并', probability: 0.1 }] }, [0.9, 0.2, 0.8, 0.95]);

    expect(balloon.原文).toBe('桜井さん');
    expect(balloon.讀音).toBe('讀音:桜井さん');
    expect(balloon.ocrConfidence).toBe(0.8);
    expect(balloon.unreadable).toBe(false);
    expect(fixes).toEqual([{ id: 'b1', at: 1, from: '丼', to: '井', probability: 0.15 }]);
  });

  it('正確的字不在前 3 名，或機率低於 0.05，就不換', async () => {
    const fourth = await analyzeOne('桜丼さん', ['桜井'], {
      1: [{ text: '丼', probability: 0.5 }, { text: '并', probability: 0.2 }, { text: '弁', probability: 0.15 }, { text: '井', probability: 0.1 }],
    });
    const unlikely = await analyzeOne('桜丼さん', ['桜井'], { 1: [{ text: '丼', probability: 0.9 }, { text: '井', probability: 0.049 }] });

    expect([fourth.balloon.原文, unlikely.balloon.原文]).toEqual(['桜丼さん', '桜丼さん']);
    expect([...fourth.fixes, ...unlikely.fixes]).toEqual([]);
  });

  it('差兩個字、差的字是假名、名字只有一個字，都不換', async () => {
    const both = [{ text: '丼', probability: 0.5 }, { text: '井', probability: 0.4 }];
    const twoOff = await analyzeOne('松丼さん', ['桜井'], { 0: [{ text: '松', probability: 0.5 }, { text: '桜', probability: 0.4 }], 1: both });
    const kana = await analyzeOne('桜いさん', ['桜井'], { 1: [{ text: 'い', probability: 0.5 }, { text: '井', probability: 0.4 }] });
    const single = await analyzeOne('丼さん', ['井'], { 0: both });

    expect([twoOff.balloon.原文, kana.balloon.原文, single.balloon.原文]).toEqual(['松丼さん', '桜いさん', '丼さん']);
  });

  it('名字其他位置只有假名對上的不換（避免只靠假名對上）', async () => {
    const { balloon } = await analyzeOne('みな丼です', ['みな井'], { 2: [{ text: '丼', probability: 0.5 }, { text: '井', probability: 0.4 }] });

    expect(balloon.原文).toBe('みな丼です');
  });

  it('同一段有兩個名字各差一個字，兩處都換', async () => {
    const { balloon, fixes } = await analyzeOne('桜丼と柏本', ['桜井', '柏木'], {
      1: [{ text: '丼', probability: 0.5 }, { text: '井', probability: 0.4 }],
      4: [{ text: '本', probability: 0.6 }, { text: '木', probability: 0.3 }],
    });

    expect(balloon.原文).toBe('桜井と柏木');
    expect(fixes.map((f) => (f as { to: string }).to)).toEqual(['井', '木']);
  });
});

describe('analyzePage：縱中橫的多位數單獨再讀一次（#422）', () => {
  /** 直排的一段：最上面是並排的四個瘦筆畫（縱中橫的四位數），下面是兩個字。 */
  const digits: PixelBox[] = [0, 1, 2, 3].map((i) => [110 + i * 8, 110, 6, 24]);
  const page = () => inkPage(400, 600, [...digits, [110, 150, 30, 26], [110, 190, 30, 26]]);
  /** 整段的框讀到 whole，數字那一格（矮的框）讀到 cell。 */
  const engineOf = (box: PixelBox, whole: string, cell: string) => {
    const calls: PixelBox[][] = [];
    const engine: Engine = {
      detect: async () => [det('text_free', box)],
      recognize: async (_image, boxes) => {
        calls.push(boxes);
        return boxes.map(([, , , h]) => (h < 40 ? cell : whole)).map((text) => ({ text, confidences: [...text].map(() => 0.9) }));
      },
    };
    return { engine, calls };
  };
  const reading = (ja: string) => ({ 讀音: `讀音:${ja}`, 讀音分詞: [], 羅馬拼音: '', 羅馬拼音分詞: [] });

  it('整段讀少一位：換成單獨讀到的數字，讀音用換過的原文，並回報換了什麼', async () => {
    const { engine } = engineOf([105, 105, 45, 115], '300個', '5000');
    const fixes: unknown[] = [];
    const { looseText } = await analyzePage(engine, page(), reading, { onDigitFix: (fix) => fixes.push(fix) });
    expect(looseText).toMatchObject([{ 原文: '5000個', 讀音: '讀音:5000個' }]);
    expect(fixes).toEqual([{ id: 'l1', from: '300', to: '5000' }]);
  });

  it('黑底白字：單獨讀的那一格先反轉成白底黑字', async () => {
    const white = page();
    const dark: PageImage = { ...white, gray: () => ({ ...white.gray(), gray: white.gray().gray.map((v) => 255 - v) }), crop224: () => new Uint8Array(224 * 224).fill(10) };
    const { engine } = engineOf([105, 105, 45, 115], '300個', '5000');
    const seen: number[] = [];
    const recognize: Engine['recognize'] = (image, boxes) => {
      seen.push(...boxes.map((box) => image.crop224(box)[0]!));
      return engine.recognize(image, boxes);
    };
    await analyzePage({ ...engine, recognize }, dark, reading);
    expect(seen[0]).toBe(10);
    expect(seen.slice(1)).toContain(245);
  });

  it('原文沒有多位數：不多跑 OCR', async () => {
    const { engine, calls } = engineOf([105, 105, 45, 115], '全部で', '5000');
    await analyzePage(engine, page(), reading);
    expect(calls).toHaveLength(1);
  });
});
