# 學生 E 分工與交付界線

依後端 `docs/TEAM_HANDOFF.md`，E 是 Frontend / Platform，跨前後端兩個 repo，範圍包括：

| 工作 | 目前可確認的內容 | 缺口 |
|---|---|---|
| 資料與實驗 UI | 文件上傳、知識庫、AI 建議、缺值確認、Experiment 輪詢與時程重播；Agent 現場模擬（人口類型、座位、分隊指派、人物原型、分頁結果）與情境研究（KPI、壓力情境、模擬風險、改善建議） | 持久化、完整 Model Builder、版本及報告；Agent 事件的視覺化重播 |
| API Client | 同源 Next.js proxy，Gateway 模式、專用金鑰與 Demo／Experiment 端到端驗收；proxy 轉發 `Retry-After`，knowledge 回 429 時上傳按鈕倒數停用；顯示知識庫 `roles`（角色人數）與 `verification` 降級為待查證的項目 | 文件 API 需以 `origin/Annie` 後端（含請求限制）重驗，含 digiRunner 路徑 |
| MySQL migration | Alembic（baseline `0001`、Compose `migrate` 服務、舊資料庫自動接管）已併入後端 `Annie` 分支，SQLite／MySQL 8.4 測試與 CI 通過（見後端 `docs/MIGRATIONS.md`） | 本機已於 12-04 升到 `0002`（先 `mysqldump` 備份至 `~/plan2sim-backups/`，再 `docker compose run --rm migrate`）；正式環境照同一流程，之後新增資料表都要附 migration |
| Celery operations | Experiment、Agent 世界、情境研究三種背景工作在本機 MySQL＋Celery 實測完成；前端共用 `pollJob` 輪詢 | Worker 運作檢查、失敗任務處理、重試、佇列及維運紀錄 |
| digiRunner 註冊與治理 | 14 條代理已註冊啟用並授權 `plan2sim-local`（12-04 新增文件、agent-runs、studies 共 8 條），`check-gateway.mjs --agent-run --study` 與 3000 端到端通過，專用群組／金鑰、401 與啟停驗收通過 | 每個用戶端的配額／限流與授權（後端 knowledge 限制以來源 IP 計次、存在記憶體，經 Gateway 時所有人共用 Gateway 的額度）、跨層追蹤、AI Gateway 與 G1–G7 需求對照 |
| 部署與監控 | 前後端各有 Docker Compose 與 CI | 部署環境設定、健康監測、備份還原、告警與正式環境驗收 |

這份清單是本機程式與文件的查核，沒有將整個 E 工作標為完成。後端 README 提及 G1–G7，但 repo 內未找到七項原始需求的完整定義；必須取得原始規格後逐項對照，不能自行編造 G1–G7 編號與內容。

前端 `/api/insights` 目前是 Next.js 伺服器直接呼叫 Modal 的 AI 建議服務，不是 D 組 RiskAnalyzer 的 HTTP API，也不是 digiRunner AI Gateway。A–D 的演算法應維持各組責任與共同資料契約。

第一個 Sprint 對 E 的明確要求是：Model／Experiment API 串到 UI，並完成 digiRunner Proxy API 的**真實驗證**。操作與目前證據見 [GATEWAY_INTEGRATION.md](GATEWAY_INTEGRATION.md)。
