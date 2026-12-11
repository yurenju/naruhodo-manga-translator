/**
 * 朗讀（Read Aloud，GLOSSARY）：用瀏覽器的日文語音唸出一句的原文（#379）。
 */

/** 選語音只看這兩個欄位（SpeechSynthesisVoice 的子集）。 */
export interface VoiceInfo {
  lang: string;
  localService: boolean;
}

/** BCP 47 的 ja、ja-JP；有的平台寫成 ja_JP。 */
const isJapanese = (voice: VoiceInfo) => /^ja(?:[-_]|$)/i.test(voice.lang);

/**
 * 本機優先：有這台電腦上的日文語音就用它（句子不離開電腦），沒有才用線上的（例如 Chrome 的 Google 日本語，
 * 句子會送到語音服務，所以朗讀算在資料使用同意裡）。都沒有＝這台電腦目前沒有日文語音。
 */
export function pickJapaneseVoice<V extends VoiceInfo>(voices: readonly V[]): V | undefined {
  const japanese = voices.filter(isJapanese);
  return japanese.find((v) => v.localService) ?? japanese[0];
}

/** 朗讀的狀態：有沒有日文語音可用、正在唸哪一句（key 由呼叫端決定，例如 pageHash/lineId）。 */
export interface ReadAloudState {
  available: boolean;
  speaking: string | undefined;
}

/** 控制器用到的 speechSynthesis 部分；測試換成假的。 */
export interface SpeechEngine<V, U> {
  getVoices(): readonly V[];
  speak(utterance: U): void;
  cancel(): void;
  addEventListener(type: 'voiceschanged', listener: () => void): void;
  removeEventListener(type: 'voiceschanged', listener: () => void): void;
}

export interface ReadAloud {
  readonly state: ReadAloudState;
  /** 按下某一句的朗讀鈕：正在唸這句就停，否則停掉目前這句、改唸這句。 */
  toggle(key: string, text: string): void;
  /** 停止朗讀（沒在唸就什麼都不做）。 */
  stop(): void;
  /** 先用目前的狀態呼叫一次，之後狀態變了就通知；回傳取消訂閱。 */
  subscribe(listener: (state: ReadAloudState) => void): () => void;
  /** 不再用了：停止朗讀、不再聽語音清單的變化。 */
  dispose(): void;
}

/**
 * 一次只唸一句的控制器（#379）。utter 把一句做成 utterance，唸完或出錯時呼叫 done
 * （SpeechSynthesisUtterance 的 onend／onerror）。
 */
export function createReadAloud<V extends VoiceInfo, U>({
  synth,
  utter,
}: {
  synth: SpeechEngine<V, U>;
  utter: (text: string, voice: V, done: () => void) => U;
}): ReadAloud {
  const listeners = new Set<(state: ReadAloudState) => void>();
  let state: ReadAloudState = { available: pickJapaneseVoice(synth.getVoices()) !== undefined, speaking: undefined };
  const set = (next: ReadAloudState) => {
    if (next.available === state.available && next.speaking === state.speaking) return;
    state = next;
    for (const l of listeners) l(state);
  };
  const onVoicesChanged = () => set({ ...state, available: pickJapaneseVoice(synth.getVoices()) !== undefined });
  synth.addEventListener('voiceschanged', onVoicesChanged);
  /** 目前在唸的那一句的 utterance：被 cancel 的舊句子晚到的 done 跟它比，不是它就不理。 */
  let current: U | undefined;
  const stop = () => {
    if (state.speaking === undefined) return;
    current = undefined;
    synth.cancel();
    set({ ...state, speaking: undefined });
  };
  return {
    get state() {
      return state;
    },
    toggle(key, text) {
      if (state.speaking === key) return stop();
      const voice = pickJapaneseVoice(synth.getVoices());
      if (!voice) return;
      // 瀏覽器的 speak 是排隊：先清掉，新的一句才會馬上唸
      synth.cancel();
      const utterance = utter(text, voice, () => {
        if (current !== utterance) return;
        current = undefined;
        set({ ...state, speaking: undefined });
      });
      current = utterance;
      set({ ...state, speaking: key });
      synth.speak(utterance);
    },
    stop,
    subscribe(listener) {
      // 建立之後、訂閱之前語音清單可能已經載好（voiceschanged 已經發過）：重看一次清單、先給一次目前的狀態，
      // 訂閱的人才不會停在「沒有語音」
      onVoicesChanged();
      listeners.add(listener);
      listener(state);
      return () => listeners.delete(listener);
    },
    dispose() {
      stop();
      listeners.clear();
      synth.removeEventListener('voiceschanged', onVoicesChanged);
    },
  };
}

/** 控制器用的 key：一句（Page 加 Line）一個。 */
export const readAloudKey = (pageHash: string, lineId: string): string => JSON.stringify([pageHash, lineId]);

/** 朗讀鈕的圖示（16×16，側邊欄的 JSX 與頁面 tooltip 的 DOM 共用）：喇叭的線條，唸的時候換成實心方塊（停止）。 */
export const SPEAKER_ICON_PATHS = ['M2.5 6h2.5l3.5-3v10l-3.5-3h-2.5z', 'M11 5.5a3.5 3.5 0 0 1 0 5', 'M13 3.5a6.5 6.5 0 0 1 0 9'] as const;
export const STOP_ICON_RECT = { x: 4, y: 4, width: 8, height: 8, rx: 1.5 } as const;

/** 朗讀鈕的字：唸的時候換成停止；沒有日文語音時的提示。 */
export const READ_ALOUD_LABEL = '朗讀這一句';
export const STOP_READ_ALOUD_LABEL = '停止朗讀';
export const NO_JAPANESE_VOICE = '這台電腦目前沒有日文語音';

/**
 * 用這個頁面的 speechSynthesis（Web Speech API）朗讀；side panel 與 content script 各自建一個，不加 tts 權限。
 * 瀏覽器沒有 speechSynthesis 就是 undefined（不放朗讀鈕）。
 */
export function browserReadAloud(): ReadAloud | undefined {
  if (!('speechSynthesis' in globalThis) || typeof SpeechSynthesisUtterance === 'undefined') return undefined;
  return createReadAloud({
    synth: globalThis.speechSynthesis,
    utter(text, voice: SpeechSynthesisVoice, done) {
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.voice = voice;
      utterance.lang = voice.lang;
      utterance.onend = done;
      // 被 cancel（換句、停止）或線上語音連不上：當作唸完，按鈕恢復
      utterance.onerror = done;
      return utterance;
    },
  });
}
