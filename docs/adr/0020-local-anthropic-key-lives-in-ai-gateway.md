# 本地工具的 Anthropic key 存在 AI Gateway

本地開發與測試的 Claude 呼叫仍然一律經 AI Gateway（[ADR 0019](0019-local-claude-calls-go-through-ai-gateway.md)），但 Anthropic key 改存在 gateway（BYOK），本地只帶 gateway token，不送 `x-api-key`。Windows、Docker Sandbox 和雲端環境都一樣。

原因是要能在 Claude Code 的雲端環境跑翻譯，又不想把 Anthropic key 也放進那裡：交給 gateway 保管，每台機器和雲端環境都只需要一把只有 Run 權限、限定這個 gateway 的 token。直接打 `api.anthropic.com` 不行，因為雲端的 secret 不會送到那個網域。

代價：key 多存一份在 Cloudflare，輪替時要去那裡換；雲端用 key 時不再逐次核准，開發者改用 gateway 的花費上限和 log 控制用量。

不採用的做法：把 key 明文放進雲端的環境變數（session 裡的任何指令都讀得到）；維持雙 header，把兩把都存成雲端的 secret（不用改程式，但 Anthropic key 要多放一個地方）；只有雲端用 BYOK、其他機器維持雙 header（兩條路會長出不同的行為）。

是「不送」`x-api-key`，不是送佔位值：request 帶了 provider 的驗證 header 時，gateway 會直接轉送那個值。
