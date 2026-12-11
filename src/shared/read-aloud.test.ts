import { describe, expect, it } from 'vitest';
import { createReadAloud, pickJapaneseVoice } from './read-aloud.ts';

const voice = (name: string, lang: string, localService: boolean) => ({ name, lang, localService });
type Voice = ReturnType<typeof voice>;

/** 假的 speechSynthesis：語音清單由測試換，speak 的句子記下來，finish 模擬唸完。 */
function fakeSynth(initial: Voice[] = []) {
  let voices = initial;
  const listeners = new Set<() => void>();
  const spoken: { text: string; voice: Voice; done: () => void }[] = [];
  let cancels = 0;
  const synth = {
    getVoices: () => voices,
    speak: (u: { text: string; voice: Voice; done: () => void }) => spoken.push(u),
    cancel: () => cancels++,
    addEventListener: (_: 'voiceschanged', l: () => void) => listeners.add(l),
    removeEventListener: (_: 'voiceschanged', l: () => void) => listeners.delete(l),
  };
  return {
    synth,
    spoken,
    cancels: () => cancels,
    setVoices(next: Voice[]) {
      voices = next;
      for (const l of listeners) l();
    },
    listenerCount: () => listeners.size,
  };
}

function setup(voices: Voice[] = [voice('Haruka', 'ja-JP', true)]) {
  const fake = fakeSynth(voices);
  const readAloud = createReadAloud({ synth: fake.synth, utter: (text, v, done) => ({ text, voice: v, done }) });
  const states: unknown[] = [];
  readAloud.subscribe((s) => states.push(s));
  return { fake, readAloud, states };
}

describe('pickJapaneseVoice：本機優先', () => {
  it('有本機的日文語音就用它，即使線上的排在前面', () => {
    const voices = [voice('English', 'en-US', true), voice('Google 日本語', 'ja-JP', false), voice('Haruka', 'ja-JP', true)];
    expect(pickJapaneseVoice(voices)?.name).toBe('Haruka');
  });

  it('沒有本機的日文語音：用線上的日文語音', () => {
    const voices = [voice('English', 'en-US', true), voice('Google 日本語', 'ja-JP', false)];
    expect(pickJapaneseVoice(voices)?.name).toBe('Google 日本語');
  });

  it('lang 只看開頭是不是 ja（有的平台寫 ja_JP 或只寫 ja），不分大小寫', () => {
    expect(pickJapaneseVoice([voice('A', 'ja_JP', true)])?.name).toBe('A');
    expect(pickJapaneseVoice([voice('B', 'JA', false)])?.name).toBe('B');
    expect(pickJapaneseVoice([voice('Javanese', 'jv-ID', true)])).toBeUndefined();
  });

  it('完全沒有日文語音（或語音清單還是空的）：沒有可用的語音', () => {
    expect(pickJapaneseVoice([voice('English', 'en-US', true)])).toBeUndefined();
    expect(pickJapaneseVoice([])).toBeUndefined();
  });
});

describe('createReadAloud：一次唸一句', () => {
  it('getVoices() 第一次常常是空的：等 voiceschanged 才知道有沒有日文語音', () => {
    const { fake, readAloud } = setup([]);
    expect(readAloud.state).toEqual({ available: false, speaking: undefined });
    fake.setVoices([voice('Google 日本語', 'ja-JP', false)]);
    expect(readAloud.state).toEqual({ available: true, speaking: undefined });
  });

  it('訂閱時先收到一次目前的狀態：建立後、訂閱前語音清單就載好了（voiceschanged 已經發過），訂閱的人也不會漏掉', () => {
    const fake = fakeSynth([]);
    const readAloud = createReadAloud({ synth: fake.synth, utter: (text, v, done) => ({ text, voice: v, done }) });
    fake.setVoices([voice('Google 日本語', 'ja-JP', false)]);
    const states: unknown[] = [];
    readAloud.subscribe((s) => states.push(s));
    expect(states).toEqual([{ available: true, speaking: undefined }]);
  });

  it('按下一句：用選到的語音唸原文，狀態是「正在唸這句」；唸完自動恢復', () => {
    const { fake, readAloud, states } = setup([voice('Google 日本語', 'ja-JP', false), voice('Haruka', 'ja-JP', true)]);
    readAloud.toggle('p1/b1', 'ちょっと待って！');
    expect(fake.spoken.map((u) => [u.text, u.voice.name])).toEqual([['ちょっと待って！', 'Haruka']]);
    expect(readAloud.state.speaking).toBe('p1/b1');
    fake.spoken[0]!.done();
    expect(readAloud.state.speaking).toBeUndefined();
    expect(states).toEqual([
      { available: true, speaking: undefined },
      { available: true, speaking: 'p1/b1' },
      { available: true, speaking: undefined },
    ]);
  });

  it('唸的時候按別句：停掉目前這句、改唸新的；被停掉那句晚到的 onend 不會把新那句的狀態清掉', () => {
    const { fake, readAloud } = setup();
    readAloud.toggle('p1/b1', '一句目');
    readAloud.toggle('p1/b2', '二句目');
    expect(fake.cancels()).toBe(2);
    expect(fake.spoken.map((u) => u.text)).toEqual(['一句目', '二句目']);
    expect(readAloud.state.speaking).toBe('p1/b2');
    // cancel() 讓第一句觸發 onend／onerror（瀏覽器是非同步送的）
    fake.spoken[0]!.done();
    expect(readAloud.state.speaking).toBe('p1/b2');
  });

  it('再按同一句：停止，不重唸', () => {
    const { fake, readAloud } = setup();
    readAloud.toggle('p1/b1', '一句目');
    readAloud.toggle('p1/b1', '一句目');
    expect(fake.spoken).toHaveLength(1);
    expect(fake.cancels()).toBe(2);
    expect(readAloud.state.speaking).toBeUndefined();
  });

  it('沒有日文語音時按了也不唸（按鈕本來就是停用的）', () => {
    const { fake, readAloud } = setup([voice('English', 'en-US', true)]);
    expect(readAloud.state.available).toBe(false);
    readAloud.toggle('p1/b1', '一句目');
    expect(fake.spoken).toHaveLength(0);
    expect(readAloud.state.speaking).toBeUndefined();
  });

  it('stop 停掉正在唸的；dispose 也停，並不再聽語音清單', () => {
    const { fake, readAloud } = setup();
    readAloud.toggle('p1/b1', '一句目');
    readAloud.stop();
    expect(readAloud.state.speaking).toBeUndefined();
    readAloud.toggle('p1/b1', '一句目');
    readAloud.dispose();
    expect(readAloud.state.speaking).toBeUndefined();
    expect(fake.listenerCount()).toBe(0);
  });
});
