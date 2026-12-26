import type { Locale } from './locale.ts';
import type { LegalDoc } from './links.ts';
import { HOSTED_LAST_DAY_TEXT, HOSTED_LAST_DAY_TEXT_EN, hostedStopText } from '../../src/shared/hosted-stop.ts';

/**
 * 網站文案（#89 A 版定稿，#413 改成只支援自備 API Key）。
 * 說明翻譯需要 Claude API Key、要先在 Anthropic 儲值、Naruhodo 用這組 key 翻譯；
 * 不提 Naruhodo 收不收錢，也不保證看過的頁面不會再花錢（spec #409「文案原則」）。
 */
export interface SiteCopy {
  /** 頁面 <title> 開頭的產品全名（跟外掛的 manifest name 一致）；頁首與內文仍寫 Naruhodo */
  brand: string;
  /** `discussions` 是頁首的討論區連結（每一頁都有，手機上也不藏） */
  nav: { apiKey: string; faq: string; discussions: string; install: string; languageLabel: string };
  hero: { title: string; lead: string; install: string; apiKey: string };
  /** 首頁互動展示（#109）外框上的文字；展示裡面的外掛介面只有繁體中文 */
  demo: { caption: string; hint: string };
  /** 步驟內文的 `{shortcut}` 換成外掛快捷鍵的按鍵（Mac 是 ⌥⇧M，其他平台 Alt+Shift+M） */
  how: { title: string; steps: readonly { title: string; body: string }[] };
  /** 學習模式與羅馬拼音（#330）：首頁展示裡切得到的功能；外掛介面只有中文，英文版的介面名稱附上原文。 */
  learn: { title: string; items: readonly { title: string; body: string }[] };
  /**
   * 試翻頁（#169）。步驟內文的 `{puzzle}` 換成 Chrome 工具列的拼圖圖示、`{shortcut}` 換成外掛快捷鍵的按鍵；
   * 漫畫本身（Practice Spread）是日文，不跟著語言換。
   */
  try: { title: string; lead: string; steps: readonly { title: string; body: string }[]; notInstalled: string; install: string; spreadAlt: string; puzzleLabel: string };
  /** 「翻譯需要什麼」：三步準備 API Key，跟外掛的設定頁（src/ui/key-setup.tsx）同樣的順序與數字。 */
  apiKey: { title: string; lead: string; steps: readonly { title: string; body: string }[]; note: string };
  /** `a` 裡的 `{link}` 換成 `link` 那份法律文件的連結；`discussions`、`announcement` 換成討論區、公告的連結，文字是同名的欄位 */
  faq: { title: string; discussions: string; announcement: string; items: readonly { q: string; a: string; link?: LegalDoc | 'discussions' | 'announcement' }[] };
  /** `discussions`、`announcement` 是頁尾的討論區與公告連結 */
  legal: Record<LegalDoc, string> & { englishOnly: string; source: string; discussions: string; announcement: string };
  /**
   * 停止免費試用與訂閱的公告（#413）：外掛側邊欄的「查看說明」與設定頁的「為什麼停止？」連到這裡。
   * `body` 是列點前的段落；`after` 是列點後的段落，裡面的 `{link}` 換成討論區連結（文字是 `discussions`）。
   */
  announcement: { title: string; body: readonly string[]; points: readonly string[]; after: readonly string[]; discussions: string };
}

export const copy: Record<Locale, SiteCopy> = {
  'zh-tw': {
    brand: 'Naruhodo 日文漫畫翻譯',
    nav: { apiKey: 'API Key', faq: '常見問題', discussions: '討論區', install: '安裝外掛', languageLabel: '語言' },
    hero: {
      title: '新番日漫，不再苦等翻譯！',
      lead: 'Naruhodo 是一個 Chrome 外掛。點一下圖示，對話框裡的日文就會變成繁體中文，還附上讀音，邊看邊學日文。',
      install: '加到 Chrome',
      apiKey: '需要準備什麼',
    },
    demo: {
      caption: '實際操作看看：點右上角的 Naruhodo 圖示，對話框馬上變中文；再切到「學習」，把滑鼠移到對話框上看讀音和羅馬拼音。',
      hint: '點這裡開始翻譯',
    },
    how: {
      title: '怎麼用',
      steps: [
        { title: '安裝並設定 API Key', body: '安裝後會自動打開設定頁，照著步驟準備 Claude API Key，貼上就可以翻譯。' },
        { title: '打開你在看的漫畫', body: '在漫畫頁上點外掛圖示，或按 {shortcut}。' },
        { title: '對照著看', body: '譯文疊在對話框上，原文與讀音都留著，隨時可以對照。' },
      ],
    },
    learn: {
      title: '邊看邊學日文',
      items: [
        { title: '學習模式', body: '在側邊欄切到「學習」，漫畫頁保留日文；把滑鼠移到對話框上，看讀音和譯文。' },
        { title: '羅馬拼音', body: '假名還不熟也沒關係：讀音下面就有羅馬拼音（熟了可以在 ⚙ 關掉），滑過一個詞，日文和羅馬拼音會一起亮。' },
      ],
    },
    try: {
      title: '試翻一頁看看',
      lead: '下面是一張原創的日文漫畫跨頁。照著三個步驟，用 Naruhodo 把它翻成中文。',
      steps: [
        { title: '釘選圖示', body: '點網址列右邊的拼圖 {puzzle}，把 Naruhodo 釘選到工具列。' },
        { title: '啟動翻譯', body: '點工具列上的 Naruhodo 圖示，或按 {shortcut}。右邊會打開 side panel。' },
        { title: '看讀音', body: '翻好之後，在側邊欄的「漫畫頁面」切到「學習」，再把滑鼠移到對話框上，看原文、讀音和譯文。' },
      ],
      notInstalled: '還沒安裝？',
      install: '加到 Chrome',
      spreadAlt: '原創日文漫畫跨頁',
      puzzleLabel: '拼圖圖示',
    },
    apiKey: {
      title: '翻譯需要 Claude API Key',
      lead: 'Naruhodo 會用你自己的 Claude API Key 翻譯，所以要先在 Anthropic 儲值，再建立一組 key。',
      steps: [
        { title: '登入 Claude Console', body: '用 Google 帳號或 email 都可以。' },
        { title: '儲值', body: '在 Billing 頁儲值，最低 US$5，大約能翻 9,000 頁。' },
        { title: '建立 API Key，貼到外掛', body: '把 sk-ant- 開頭的整串字複製下來，貼到外掛的設定頁。' },
      ],
      note: '安裝之後會自動打開設定頁，每一步都有連結。還沒設定 API Key，也可以先看日文原文和讀音。',
    },
    faq: {
      title: '常見問題',
      discussions: '討論區',
      announcement: '公告',
      items: [
        {
          q: 'Naruhodo 怎麼處理漫畫頁面？',
          a: '找出對話框與辨識文字都在你的電腦上進行，辨識出來的日文會送去翻譯。詳見{link}。',
          link: 'privacy',
        },
        {
          q: 'Naruhodo 會保存或分享我看的漫畫嗎？',
          a: '不會。漫畫圖片不會離開你的電腦，送去翻譯的只有辨識出來的日文文字。翻好的內容只存在你自己的瀏覽器裡。',
        },
        { q: '沒有 API Key 可以用嗎？', a: '可以看日文原文和讀音，但不會翻譯。設定好 Claude API Key 之後，就能開始翻譯。' },
        { q: '以前登入帳號就能翻譯，現在呢？', a: '登入帳號的翻譯服務即將停止，之後要用你自己的 API Key。原因和日期請看{link}。', link: 'announcement' },
        {
          q: '可以在哪些網站上用？',
          a: 'Naruhodo 會找出頁面上大張的漫畫圖片，辨識裡面的文字再翻譯，所以不限定特定網站。每個網站的版面不太一樣，如果遇到翻不出來的頁面，歡迎到{link}回報。',
          link: 'discussions',
        },
      ],
    },
    legal: {
      terms: '服務條款',
      refund: '退款政策',
      privacy: '隱私權政策',
      englishOnly: '法律文件僅提供英文版本，以英文內容為準。',
      source: '原始碼',
      discussions: '討論區',
      announcement: '公告',
    },
    announcement: {
      title: hostedStopText(false).title,
      body: [
        'Naruhodo 原本就是我自己開發、自己使用的外掛。之前想說可以做一個簡單的訂閱服務，不過實際做了之後，發現帳號、付款和伺服器都需要持續維護，比想像中麻煩一些。',
        `所以我決定在 ${HOSTED_LAST_DAY_TEXT}停止免費試用與訂閱服務。外掛還是可以繼續使用，只是之後翻譯要用你自己的 Claude API Key：`,
      ],
      points: [
        '需要先在 Anthropic 儲值，最低 US$5，大約可以翻 9,000 頁。',
        '不需要註冊 Naruhodo 帳號。',
        '原本的作品、角色與用語和翻譯快取都會保留。',
        '沒有設定 API Key，還是可以看日文原文和讀音。',
        '帳號資料會在服務停止後刪除。',
      ],
      after: ['更新到最新版之後，在側邊欄按「設定 API Key」，照著步驟申請就可以了。如果有遇到問題，歡迎到 {link} 留言。', '謝謝你使用 Naruhodo！'],
      discussions: 'Discussions',
    },
  },
  en: {
    brand: 'Naruhodo: Japanese Manga Translator',
    nav: { apiKey: 'API Key', faq: 'FAQ', discussions: 'Community', install: 'Install', languageLabel: 'Language' },
    hero: {
      title: 'New Japanese manga, no more waiting for translations!',
      lead: 'Naruhodo is a Chrome extension. Click its icon and the Japanese in each speech balloon turns into Traditional Chinese, with furigana so you learn Japanese as you read.',
      install: 'Add to Chrome',
      apiKey: 'What you need',
    },
    demo: {
      caption: 'Try it: click the Naruhodo icon at the top right. The balloons turn into Chinese right away. Then switch to 學習 (Learn) and hover a balloon to see the readings and romaji.',
      hint: 'Click to translate',
    },
    how: {
      title: 'How it works',
      steps: [
        { title: 'Install and set up your API Key', body: 'The setup page opens after you install. Follow the steps to get a Claude API Key, paste it in, and you can translate.' },
        { title: "Open the manga you're reading", body: 'On the page, click the extension icon or press {shortcut}.' },
        { title: 'Read side by side', body: 'Translations sit on the balloons, with the original text and readings kept, so you can compare them anytime.' },
      ],
    },
    learn: {
      title: 'Learn Japanese as you read',
      items: [
        { title: 'Learn mode', body: 'Switch the side panel to 學習 (Learn) and the page keeps its Japanese. Hover a balloon to see the reading and the translation.' },
        { title: 'Romaji', body: 'Still learning kana? Romaji sits under every reading (turn it off under ⚙ once you no longer need it). Hover a word and it lights up in both the Japanese and the romaji.' },
      ],
    },
    try: {
      title: 'Try translating a page',
      lead: 'Below is an original Japanese manga spread. Follow the three steps to translate it with Naruhodo.',
      steps: [
        { title: 'Pin the icon', body: 'Click the puzzle piece {puzzle} to the right of the address bar and pin Naruhodo to the toolbar.' },
        { title: 'Start translating', body: 'Click the Naruhodo icon on the toolbar, or press {shortcut}. The side panel opens on the right.' },
        { title: 'See the readings', body: 'Once translated, switch 漫畫頁面 (Manga page) in the side panel to 學習 (Learn), then hover a speech balloon to see the Japanese, its reading and the translation.' },
      ],
      notInstalled: 'Not installed yet?',
      install: 'Add to Chrome',
      spreadAlt: 'Original Japanese manga spread',
      puzzleLabel: 'puzzle icon',
    },
    apiKey: {
      title: 'You need a Claude API Key',
      lead: 'Naruhodo translates with your own Claude API Key, so you first buy credits from Anthropic and then create a key.',
      steps: [
        { title: 'Sign in to Claude Console', body: 'A Google account or an email address both work.' },
        { title: 'Buy credits', body: 'On the Billing page. The minimum is US$5, enough for about 9,000 pages.' },
        { title: 'Create a key and paste it', body: 'Copy the whole string that starts with sk-ant- and paste it into the setup page of the extension.' },
      ],
      note: 'The setup page opens after you install the extension, with a link for each step. Without a key you can still see the Japanese text and its readings.',
    },
    faq: {
      title: 'FAQ',
      discussions: 'community forum',
      announcement: 'announcement',
      items: [
        {
          q: 'How does Naruhodo handle manga pages?',
          a: 'Finding balloons and recognizing text happen on your computer. The recognized Japanese text is sent for translation. See the {link} for details.',
          link: 'privacy',
        },
        {
          q: 'Does Naruhodo store or share the manga I read?',
          a: "No. Manga images never leave your computer; only the recognized Japanese text is sent for translation. Translations are kept only in your own browser.",
        },
        { q: 'Can I use it without an API Key?', a: 'You can see the Japanese text and its readings, but nothing is translated. Once you set up a Claude API Key, you can translate.' },
        { q: 'I used to translate by signing in. What happens now?', a: 'Translation through an account is ending, and you will need your own API Key. See the {link} for the reason and the date.', link: 'announcement' },
        {
          q: 'Where does it work?',
          a: "Naruhodo looks for the large manga image on the page, recognizes the text in it and translates it, so it isn't tied to particular sites. Every site lays out pages a little differently; if a page doesn't translate, let us know in the {link}.",
          link: 'discussions',
        },
      ],
    },
    legal: {
      terms: 'Terms',
      refund: 'Refund Policy',
      privacy: 'Privacy Policy',
      englishOnly: '',
      source: 'Source code',
      discussions: 'Community',
      announcement: 'Announcement',
    },
    announcement: {
      title: 'Naruhodo is ending its free trial and subscription; only your own API Key will be supported',
      body: [
        'I built Naruhodo for myself, and I use it myself. I thought I could offer a simple subscription, but once I had built one, the accounts, payments and server all needed ongoing upkeep, and it turned out to be more of a bother than I expected.',
        `So I have decided to end the free trial and the subscription on ${HOSTED_LAST_DAY_TEXT_EN}. The extension keeps working; from then on, translation uses your own Claude API Key:`,
      ],
      points: [
        'You first buy credits from Anthropic. The minimum is US$5, enough for about 9,000 pages.',
        'You do not need a Naruhodo account.',
        'Your series, Series Notes and translation cache are kept.',
        'Without an API Key you can still see the Japanese text and its readings.',
        'Account data is deleted after the service ends.',
      ],
      after: ['Once you have the latest version, press 設定 API Key (Set up API Key) in the side panel and follow the steps. If you run into a problem, leave a message in {link}.', 'Thank you for using Naruhodo!'],
      discussions: 'Discussions',
    },
  },
};
