# digiRunner 路由選擇（ADR-004 的前端實作補充）

- 日期：2026-12-01
- 狀態：已完成本機六條代理、專用用戶端授權、前端同步與非同步端到端驗收；治理與文件／AI Gateway 驗收仍待完成
- 負責範圍：學生 E，Frontend / Platform

## 背景與決策

既有前端透過 Next.js 同源代理直連 FastAPI，不能據此宣稱已接上 digiRunner。保留 `direct` 開發模式，新增明確的 `API_TRANSPORT=digirunner` 模式，將伺服器端請求送往管理台實測確認的代理根位址。

Gateway 模式必須有專用用戶端授權設定，不借用管理台登入帳號，不把授權值送入瀏覽器。設定錯誤或上游失敗時不改走直連，防止測試誤認 Gateway 已運作。保留 401／403 與請求 ID，供後續治理與追蹤驗收。

## 影響

- 影響 `/api/backend/*` 的上游選擇與授權標頭；FastAPI 的 `/api/v1` schema 不變。
- Next.js 仍承擔同源存取與檔案大小限制；digiRunner 承擔註冊、用戶端授權及 API 治理。
- `/api/insights` 的 Modal 請求未改動。AI Gateway 是另一項待驗證的整合。
- 本機現有 Gateway 和後端使用不同 Compose 網路；只有已驗證的主機位址可直接採用。

## 驗證與回退

設定單元測試涵蓋 Gateway 不退回直連、路徑前綴、憑證隔離、非法標頭與不合法 URL。另提供實際 Gateway Smoke test，不能用單元測試代替其結果。

如需回退，將 `API_TRANSPORT=direct` 並使用已驗證的 `BACKEND_API_URL`，重新啟動前端。這是明確的部署選擇，不能在 Gateway 錯誤時自動觸發。
