# Naruhodo Privacy Policy

Effective date: 2026-12-26
Publisher: Sad Coder, Inc.

Naruhodo is a Chrome extension that translates Japanese manga on screen into Traditional Chinese, in place. This policy explains what data the extension and the Naruhodo service handle, where the data goes, and how long it is kept.

Naruhodo can translate in two ways:

- **Own API Key** (the default): you enter your own Anthropic API key. Your browser sends text directly to Anthropic, and the Naruhodo service is not involved.
- **Hosted Translation** (ending; existing accounts only): you sign in with your email address. Text is sent to the Naruhodo service, which has it translated by Anthropic. It covers the free pages an account has left and subscriptions (quarterly or yearly) paid through Paddle.

**Hosted Translation ends on January 20, 2027.** The Naruhodo service no longer creates new accounts or new subscriptions. People who already have an account can keep using it, and can switch to their own API key in the extension's settings at any time. After that day, by the clock of your computer, the extension stops sending text to the Naruhodo service and supports only Own API Key. It does not start using an API key you saved earlier until you choose to. After the service has ended, we delete the account data it keeps (see [Retention and deletion](#retention-and-deletion)).

## Our commitments

These are the promises this policy is built on. We will not loosen any of them without asking for your consent again (see [Changes to this policy](#changes-to-this-policy)):

1. **We don't keep what you read.** The Naruhodo service does not store the manga's text, translations, Series Notes, images, series names, page titles or page addresses. It may keep measurements about your requests and how you use the extension, and random identifiers the extension generates, which by themselves do not say which manga or page they are about.
2. **The extension never sends images or page addresses.**
3. **No advertising, no selling data, no third-party tracking.** We do not sell your data or use it for advertising, and the extension contains no third-party analytics or tracking code.

The rest of this policy describes what is handled today. Where it lists examples ("such as"), the exact set may grow within these commitments; such additions are recorded in this file's history rather than asked for again.

## Data that stays on your computer

These are processed and stored only inside the extension on your computer, in either mode:

- **Screen captures**: after you click the extension icon or press its shortcut on a tab, the extension captures the visible area of that tab, then detects speech balloons and recognizes the text (OCR) on your computer. **Captures are never uploaded** and are discarded after use.
- **Translation cache**: recognized text, translations and readings of the pages you have translated, so a page you revisit does not need to be translated again.
- **Series and page addresses**: the series you have read, and, when you assign a page to a series, that page's address without the part after `?`, so the extension can recognize the series next time.
- **Series Notes**: per-series names, glossary and notes on how characters speak, and suggested changes to them.
- **Anthropic API key** (Own API Key only): stored in the extension's own local database. Web pages and the script the extension injects into them cannot read it, and it is never included in export files.
- **Sign-in** (Hosted Translation only): your email address and the sign-in token for the Naruhodo service, stored in the same local database as the API key. It is never included in export files.
- **Settings and progress**: your choices in the extension, such as which translation mode you use or single-page or two-page spread mode, and where you are in using it, such as your progress through the setup pages, the hints you have dismissed and the tabs where you have started the extension.
- **Data consent status**: for each translation mode, whether you agreed to the data-use explanation and which version of it you agreed to.
- **OCR models**: the text-detection and OCR models downloaded from Hugging Face (see below). They contain none of your data.

The export feature writes the translation cache, Series, page addresses and Series Notes to a file you save yourself. Nothing is uploaded.

## Data sent off your computer

All connections use HTTPS.

### Text sent for translation

In both modes, the extension sends, for each page: the Japanese text recognized on that page, the original text and translations of the previous few pages of the same series (to keep translations consistent), the series' Series Notes, and the series name (its original title, or the name you gave it), so translations can recognize the title and use its official translation. A series whose title could not be recognized (with a name the extension made up from the site and date) is sent without a name. To propose new Series Notes entries, it also sends recognized text with its translation and the current Series Notes.

To tell which series a page belongs to, the extension also sends the page's title text (the browser tab title, the `og:title` tag and the first few headings) and gets back the series' original title and a Chinese translation of it. This happens about once per chapter or volume, not for every page, and only when the page address does not already match a series you chose. Your list of series is not sent. **No images or page addresses are sent.** Before sending anything, the extension explains this and asks for your consent, separately for each mode; nothing is sent before you agree.

- **With Hosted Translation**, this text goes to the Naruhodo service, which passes it to Anthropic with our API key and returns the translation. The request also carries your sign-in token, a random identifier the extension generated for the series, and numbers and flags about the request itself, such as how many Series Notes entries the series has and whether you asked for the page to be translated again. **The Naruhodo service does not store this text, the page titles or the series name**, and does not pass the series identifier to Anthropic. The extension may also send the Naruhodo service measurements about how you use it, within the commitments above.
- **With Own API Key**, your browser sends this text directly to Anthropic with your API key.

### Read Aloud

When you press the speaker button on a line, the extension asks Chrome to speak that line's Japanese text with a Japanese voice. It uses a voice installed on your computer when there is one, and then the text stays on your computer. If your computer has no Japanese voice, Chrome sends that line's text to Google's speech service to synthesize the voice. Only the line you asked for is sent, only when you press the button, and only after you have agreed to the data-use explanation, in either mode.

### Third parties

- **Anthropic (api.anthropic.com)**, the translation service. It receives the text described above: from the Naruhodo service under our agreement with Anthropic, or from your browser under your own agreement with Anthropic. See the [Anthropic Privacy Policy](https://www.anthropic.com/legal/privacy).
- **Cloudflare** hosts the Naruhodo service and its database. Like any web host, Cloudflare processes your IP address and the requests you send to the service. See the [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/).
- **Resend** sends the sign-in code email. It receives your email address and the code. See the [Resend Privacy Policy](https://resend.com/legal/privacy-policy).
- **Paddle (Paddle.com)** is our reseller and Merchant of Record and processes subscription payments. New subscriptions are no longer sold. When people subscribed before that, they entered their email address, payment details and billing address directly into Paddle's checkout; this information went to Paddle, not to us. The Naruhodo service never sends your email address to Paddle: it sends only your account's random identifier (and, to open Paddle's subscription management page, Paddle's own identifiers for your subscription), and Paddle tells the service your subscription's identifiers, status and dates. See the [Paddle Privacy Policy](https://www.paddle.com/legal/privacy).
- **Google**, through Chrome's online speech service, receives the Japanese text of a line you ask to be read aloud when your computer has no Japanese voice (see [Read Aloud](#read-aloud)). See the [Google Privacy Policy](https://policies.google.com/privacy).
- **Hugging Face (huggingface.co)**: the extension downloads its text-detection and OCR models from here (about 128 MB, or about 472 MB on computers with WebGPU), in the background during setup or, if that did not finish, the first time you translate. This is a plain file download and sends none of your data, although, as with any website, Hugging Face can see your IP address.

The extension connects to nothing else.

## Reporting a problem

Each sentence in the side panel's transcript has a **回報翻譯問題** (report a translation problem) flag. Pressing it writes a text report about that sentence and the pages on screen and **copies it to your clipboard**, then opens a new discussion form on our GitHub Discussions, where you can paste it. The extension does not send the report anywhere: it reaches GitHub only if you paste it there and post it yourself.

The report contains the text of **the one sentence you chose to report**: its original Japanese text, the translation you saw on screen (or a note that there was none), and the Series Notes entries whose original text appears in that sentence (only each entry's original text and translation), marked as text you chose to make public. Everything else is numbers for debugging: where each sentence was found on the page, how many characters it has, whether it was translated, and how confident the text recognition was; a fingerprint of each page (a short code computed from the page image, from which the image cannot be rebuilt); the page's address without the part after `?` or `#`, and how far down the page you had scrolled; and the extension's version and settings, your browser version and operating system, and the screen and zoom size. It contains **no images**, and none of the manga's other text: no other sentences, no readings, and no other Series Notes entries or details. It also holds no API key, email address or account. You describe the problem in your own words in the form.

**A posted discussion is public.** Before posting, you can read the whole report in the form and delete anything you do not want to share, such as the page address. What you post is handled by GitHub under the [GitHub Privacy Statement](https://docs.github.com/site-policy/privacy-policies/github-general-privacy-statement).

## Data the Naruhodo service keeps

Only Hosted Translation uses the Naruhodo service. It uses the data below only to provide, protect, bill for and improve Naruhodo, and keeps:

| Data | Purpose |
|---|---|
| Your email address, a random account identifier, and when the account was created | Your account |
| Sign-in codes not yet used: the email address, a hash of the code, its expiry time and the number of wrong attempts | Signing in. A code is valid for 10 minutes |
| A SHA-256 hash of your email address and how many sign-in codes were tried for it in the past hour | Limiting how many sign-in codes can be tried. Deleted when you sign in. Otherwise the count expires one hour after the first try and is deleted later, the next time anyone requests a sign-in code |
| A hash of each sign-in token, when it was created and last used, and when you signed out | Keeping you signed in. A token stops working after 180 days without use, or when you sign out |
| Free pages remaining; for subscribers, the start of the current monthly period and pages used in it | Your page quota |
| Usage records: measurements and classifications of your requests and of how you use the extension, such as, for each successful translation, Series Notes or series title guess request, the kind of request, the AI model used, token counts and cost, how many sentences and Series Notes entries it involved, and whether it was a retranslation or the practice page on our website; and random identifiers the extension generated, such as the one for the series. The exact fields are defined in the service's [database migrations](https://github.com/yurenju/naruhodo-manga-translator/tree/main/worker/migrations) | Usage and cost accounting, and improving Naruhodo. Usage records contain no text, translations, series names, page titles or page addresses |
| A SHA-256 hash of each email address that has received free pages, and when | Making sure free pages are given only once per email address |
| A SHA-256 hash of each email address that has had a subscription payment refunded, or whose account was deleted while a refund was being processed, and when | Making sure only the first refund for an email address can be requested in the extension; later ones are handled by email (see the [Refund Policy](/refund)) |
| Your Paddle subscription and customer identifiers, subscription status, billing period (quarterly or yearly), start date, end of the paid period, whether cancellation is scheduled, and the time of the last update from Paddle | Your subscription |
| For each subscription payment: Paddle's transaction identifier, when it was paid, the amount, and the status of any refund request with Paddle's identifier for it | Showing the 14-day refund period and handling refund requests (see the [Refund Policy](/refund)). Deleted when you delete your account |
| Identifiers of the payment notifications Paddle has sent, and when they arrived | Processing each notification only once. They contain no account or email information |

When Anthropic charges for a request whose answer cannot be used (for example, an incomplete answer), the service creates no usage record. It writes only the kind of request, the AI model, token counts, cost and the reason to its service logs, which are kept for 7 days. These log lines contain no account information, text or translations.

The service also uses your IP address and email address to limit how often sign-in codes can be requested and tried. Apart from the hourly count above, it does not store them for this purpose.

The service does not store your payment card, billing address, or the text you translate.

## Retention and deletion

### On your computer

Data on your computer stays until you delete it:

- **Delete** in the Own API Key settings removes your API key.
- **Sign out** in the Hosted Translation settings removes your sign-in from this computer.
- **Clear this series' cache** in the Series Notes page clears the translation cache of **that one series**.
- Series, page addresses, Series Notes, settings and data consent status are deleted only when you remove the extension.
- Removing the extension deletes all of its data.

### On the Naruhodo service

- Your account data is kept until you delete your account, or until Hosted Translation has ended: after January 20, 2027, we shut the service down and delete everything it keeps, including the accounts, the usage records and the hashes of email addresses described below.
- When you sign out, the service marks that sign-in token as signed out, and it stops working. If the service cannot be reached when you sign out, the sign-in is still removed from your computer, and the token stops working after 180 days without use. The record of a token that is signed out or has stopped working is deleted later, the next time anyone requests a sign-in code.
- A sign-in code is deleted as soon as it is used. A code that is never used expires after 10 minutes and is deleted later, the next time anyone requests a sign-in code.

**Deleting your account** (in the extension, right-click the Naruhodo icon on the toolbar and choose 帳號與訂閱, Account and subscription):

- If you have a subscription, it is cancelled first: it stays usable until the end of the paid quarter or year and will not renew. If a renewal payment has failed and is still being retried, or the subscription is paused, it is cancelled immediately, so no further payment is attempted. **Payments already made are not refunded automatically.** If the cancellation fails, nothing is deleted and you can try again.
- The service then deletes your account, all of your sign-in tokens (signing you out on every computer), your page quota, your subscription record and payment records, any sign-in code not yet used for your email address, and the count of sign-in codes tried for it. Your usage records are kept anonymously: the link to your account and the random identifiers are removed, and only the numbers stay.
- The service keeps only the SHA-256 hash of your email address, with when it received free pages and, if you have had a refund, when that was. New accounts can no longer be created, so you cannot register again. A later refund is requested by writing to us. It also keeps the anonymous usage records and the payment notification identifiers described above. **After deletion, the service keeps no copy of your email address.**
- Data held by third parties is not deleted by the Naruhodo service: Paddle keeps its customer, subscription and transaction records under its own policy and its legal record-keeping obligations, and Resend keeps its email delivery records under its own policy.
- On your computer, deleting your account only signs you out. The translation cache, Series, Series Notes and settings stay.

For text already sent to Anthropic, see Anthropic's data retention policy.

## Security

All connections use HTTPS. The Naruhodo service stores sign-in codes and sign-in tokens only as SHA-256 hashes. Payment details are handled by Paddle and never reach the Naruhodo service or the extension.

## Limited Use

Naruhodo's use and transfer of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/program-policies/policies), including the Limited Use requirements. Data is used only to provide, protect, bill for and improve Naruhodo, including the account and subscription that pay for it; it is not sold, not used for advertising, and not used to determine creditworthiness.

## Your rights

Wherever you live, you can:

- **See your data.** The extension's settings show the email address and plan of your account. To get a copy of everything the Naruhodo service keeps about you, write to us.
- **Correct your data.** Your account holds only your email address. To use a different one, write to us.
- **Delete your data.** Delete your account in the extension, as described above, or write to us and we will delete it for you.
- **Take your data with you.** The extension's export feature saves your local data to a file. Write to us for a copy of what the Naruhodo service keeps.
- **Withdraw consent.** Sign out or delete your account (Hosted Translation), or delete your API key (Own API Key). Nothing more is sent after that.

We do not sell or share your personal information for advertising, and we do not make automated decisions about you that have legal or similarly significant effects. If you are in the European Economic Area or the United Kingdom, we process your data to provide the service you asked for and to meet our legal obligations, and you can also complain to your local data protection authority.

We answer requests within 30 days.

## Children

Naruhodo is not directed at children under 13, and we do not knowingly collect personal information from them. If you believe a child under 13 has created an account, write to us and we will delete it.

## Changes to this policy

We update this policy and its effective date whenever what it describes changes. Past versions are available in this file's history on GitHub.

For a **material change**, the extension also explains the change and asks for your consent again before sending any more text. A material change is any of:

- loosening one of the commitments above;
- a new kind of content leaving your computer: images, page addresses, page titles, or anything else that shows what you read. New numbers or flags about the requests or how you use the extension (such as a count of entries, or whether a page was translated again) are not a new kind of content, even when the extension sends them;
- a new third party receiving your data;
- using data beyond providing, protecting, billing for and improving Naruhodo;
- keeping data longer than this policy says.

Other changes, such as recording a new measurement within the commitments, adding a setting, or rewording, are recorded only in this file's history.

## Contact

Sad Coder, Inc., a Delaware corporation. Questions, or requests about your data: dev@sadcoder.com
