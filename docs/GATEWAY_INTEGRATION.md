# 學生 E：digiRunner 串接與驗收

## 目前狀態（2026-12-01）

- 本機 `release-rc-v4.8.5.0` 管理台：`http://localhost:31080/dgrv4/ac4/login`。
- 六條 Plan2Sim API 已註冊並啟用，No Auth 全部未勾選。
- 使用者已建立專用用戶端 `plan2sim-frontend`。專用群組 `plan2sim-local`（ID `2000000000`）只包含下列六條 API，不含 Admin Console 群組。
- 專用 X-Api-Key 別名 `plan2sim-local-202612`，有效日期為 2026/12/01–2026/12/31。用戶端測試 email 為 `plan2sim@example.invalid`；這不是實際收件信箱。完整值經本次通知排程的官方管理 API 取得，只寫入 Git 忽略的 `.env`／`.env.local`，檔案權限 600。
- 本機前端 `http://localhost:3000` 已切換至 `digirunner`。實測包含前端同源入口、Gateway 授權與啟停、FastAPI 同步 Demo、Redis/Celery 非同步 Experiment 與結果輪詢。
- AI 建議 `/api/insights` 仍直連 Modal。獨立科學營預覽 `http://localhost:3001` 保留原本環境，不算本次 Gateway 文件上傳驗收。

### 2026-12-04 更新

- 本機後端（8000）已升級為 `Annie` `9e8c5ac`：Alembic 接管舊資料庫並升到 `0002`（`simulation_runs`），升級前的 MySQL 備份在 `~/plan2sim-backups/`（不進 Git）。`.env` 設 `DOCUMENT_LLM_PROVIDER=modal`，企劃書沿用 Modal Qwen 解析，不送 Google。
- 直連 FastAPI 驗證：Experiment、Agent 世界（含 `/agents?offset=&limit=` 分頁）、情境研究都在 MySQL＋Celery 完成。
- 本機前端（3000）已重建為含 Agent 現場模擬與情境研究的版本。經 Gateway 時 `agent-runs`、`studies` 回 404，原因是 Gateway 尚未註冊。
- 12-04 以 OpenAPI 匯入（目標 URL `http://host.docker.internal:8000`）註冊並啟用 8 條：`documents/knowledge`、`documents/compile`、`agent-runs`、`agent-runs/{p}`、`agent-runs/{p}/agents`、`agent-runs/{p}/events`、`studies`、`studies/{p}`；名稱沿用「Plan2Sim - …」，No Auth 未勾選，JWT 維持預設停用。群組 `plan2sim-local` 現在包含全部 14 條，描述同步更新（群組描述過長會回 1286 更新失敗）。
- `check-gateway.mjs --agent-run --study` 全部 PASS：Agent 世界分頁的 `offset`、`limit`、`agent_id` 經 Gateway 保留。
- 3000 端到端（digirunner 模式，虛構企劃「星光科學營」，真實 Modal Qwen）：`documents/knowledge` 200（166 秒，含 GPU 冷啟動，Gateway 未逾時）→ `documents/compile` 422 → 補 8 個場地容量後 200 → `experiments` → `agent-runs`（流程內自動一次，以及 Agent 分頁 `camp`＋座位＋分隊指派，含 `/agents`、`/events` 分頁）→ `studies`，全部成功；`/api/insights` AI 分析亦完成。
- 實測發現的後端辨識問題（已回報 A 組）：Qwen 會把部分活動名稱轉成簡體（「时段一A关」）並截掉「3vs4」等小隊編號，導致「從活動名稱帶入小隊」帶不到；「報到人員」被填成場地「中廊」。

## 連線路徑

瀏覽器 → 同源 Next.js `/api/backend/*` → digiRunner → FastAPI `/api/v1/*`。

Next.js 仍負責同源代理與檔案大小檢查；digiRunner 負責 API 註冊、啟停、用戶端授權及治理。不能把 Next.js proxy 當成已接上 digiRunner。

目前 digiRunner 在外層 Compose，FastAPI 在後端 Compose，網路不同。已驗證本機 Gateway 可透過 `http://host.docker.internal:8000` 存取 FastAPI。只有服務位於共同網路、且 DNS alias 已確認時，才能填 `http://api:8000`。這個位址是 Gateway 的上游，不能填成 Next.js 的 Gateway 位址，否則可能形成代理迴圈。

## 已註冊 API 與重建匯入檔

以實際 `/openapi.json` 為來源，補上 `servers: [{"url":"http://host.docker.internal:8000"}]`，在 API 註冊的 OpenAPI 模式匯入。這是部署位址資訊，沒有修改後端資料 schema。

可重建匯入檔（本機 Node.js 22）：

```bash
GATEWAY_OPENAPI_URL=http://localhost:8000/openapi.json \
GATEWAY_TARGET_URL=http://host.docker.internal:8000 npm run export:gateway
```

產出 `.gateway/plan2sim-openapi.json`，不會自動註冊或啟用 API；產物不提交 Git，以實際後端規格重新產生。

| HTTP 方法 | FastAPI 上游路徑 | 說明 |
|---|---|---|
| GET | `/api/v1/health` | 健康檢查 |
| GET | `/api/v1/models/demo` | Demo 模型 |
| POST | `/api/v1/simulations/demo/run` | 同步 Demo |
| GET、POST | `/api/v1/projects` | 專案 |
| POST | `/api/v1/experiments` | 建立非同步實驗 |
| GET | `/api/v1/experiments/{experiment_id}` | 查詢實驗；digiRunner 匯入時顯示 `{p}` |
| POST | `/api/v1/agent-runs` | 建立 Agent 世界執行 |
| GET | `/api/v1/agent-runs/{run_id}` | Agent 世界狀態與摘要 |
| GET | `/api/v1/agent-runs/{run_id}/events` | 逐筆事件；查詢參數 `offset`、`limit`、`agent_id` |
| GET | `/api/v1/agent-runs/{run_id}/agents` | 每位 Agent 最終狀態；查詢參數 `offset`、`limit` |
| POST | `/api/v1/studies` | 建立情境研究 |
| GET | `/api/v1/studies/{run_id}` | 情境研究狀態與報告 |
| POST | `/api/v1/documents/knowledge` | 企劃書 → 知識庫（multipart，呼叫 LLM） |
| POST | `/api/v1/documents/compile` | 知識庫 → EventSimIR（multipart） |

這十四條代理已要求驗證、啟用，並授權專用群組。重新匯入時仍須另行確認啟用與群組設定。管理台帳號不作為 Next.js 的 API 憑證。


文件 API 的 multipart、20 MB 上限與長請求（LLM 冷啟動）需以實際上傳驗收，結果見下方 12-04 端到端紀錄。

## 前端設定

本機 `.env.local` 的已驗證設定如下；Docker `.env` 將主機改成 `host.docker.internal`，即 `http://host.docker.internal:31080/dgrc`：

```dotenv
API_TRANSPORT=digirunner
DIGIRUNNER_BASE_URL=http://localhost:31080/dgrc
DIGIRUNNER_AUTH_HEADER=X-Api-Key
DIGIRUNNER_AUTH_VALUE=<專用用戶端要求的完整授權值>
```

程式會在根位址後接 `/api/v1/{endpoint}`。需保留管理台實際分配的 context path／代理前綴；如果註冊後的路徑不能符合這個規則，應先調整代理映射，不能猜路徑。不要填 `/ac4` 管理台網址。

本次使用 `X-Api-Key`，值為完整金鑰，不加 Bearer 前綴。其他部署的標頭名稱和值仍須依實際 client 方案確認。憑證只在 Next.js 伺服器讀取。`digirunner` 模式缺少位址或授權值會回 503，不會退回直連 FastAPI。Gateway 的 401／403 會保留狀態，並顯示授權失敗。

Docker 設定在執行時讀取，變更後 `docker compose up -d web`。程式有更新時先 `docker compose up --build -d web`。

## 驗收

```bash
npm test
npm run build
npm run test:proxy
# Node.js 22；讀取本機已設定的伺服器環境檔
node --env-file=.env.local --experimental-strip-types scripts/check-gateway.mjs
# 以下額外測試 POST Demo，以及建立一筆實驗並輪詢；會新增開發資料庫紀錄
node --env-file=.env.local --experimental-strip-types scripts/check-gateway.mjs --run-demo --experiment
# 新端點註冊後：Agent 世界（含分頁查詢參數是否被 Gateway 保留）與情境研究；同樣會新增資料庫紀錄
node --env-file=.env.local --experimental-strip-types scripts/check-gateway.mjs --agent-run --study
```

新增路徑要在 digiRunner 管理台從後端最新 `/openapi.json` 匯入（`npm run export:gateway`；`.gateway/` 是隱藏資料夾，檔案選擇視窗看不到時先複製到可見位置），並與既有路徑相同設定驗證、啟用與授權專用群組；`events`、`agents` 必須確認查詢參數有轉送到上游。後端需先執行 migration `0002`（`simulation_runs` 資料表）。

單元測試只驗證路由選擇、前綴保留、憑證隔離及設定缺漏時的拒絕行為；**不代表真實 Gateway 已通過驗收**。Smoke test 會呼叫實際 Gateway，檢查 Health、模型、Demo 與非同步結果。

`test:proxy` 使用真正的 Next.js server 與本機測試上游，驗證 JSON、multipart、路徑前綴、授權標頭、請求 ID、422 與 403 行為；不呼叫 Modal 或真實 Gateway，使用的憑證只是假測試值。

Next.js 回應含 `X-Request-ID`、`X-Plan2Sim-Upstream`；Request ID 也會傳往上游，伺服器輸出方法、端點、狀態及耗時，不輸出憑證、上傳文件或模型回覆。還須實測 digiRunner 日誌是否記錄、傳遞該 ID，才能稱為跨層追蹤。

| 項目 | 驗收證據 | 現況 |
|---|---|---|
| Gateway 啟動 | 管理台登入 | 已確認 |
| Gateway → FastAPI | 管理台測試 Health 回 200 | 已確認，僅上游連通性 |
| 完整 API proxy | Health、Model、Demo、Project GET/POST、Experiment POST/GET | 六條代理的七種方法組合均成功 |
| 啟用／停用 | 停用 Health 後，Gateway 與 Next.js 均 503；恢復後均 200 | 已驗證，最終維持啟用 |
| 用戶端授權 | 無金鑰與錯誤金鑰均 401；專用金鑰成功；管理 API 對專用金鑰回 401 | 已驗證 |
| 監控／追蹤 | UI／Next.js／Gateway 可對應同一請求 | Next.js 已提供 ID，Gateway 待驗證 |
| 限流 | 超出配額與重試行為 | 待驗證 |
| 文件上傳 | multipart、大小與長請求 | 待後端整合及代理驗證 |
| AI Gateway | Modal 路由、授權、結構化輸出及耗時 | 尚未整合 |

參考：[官方 API Registry](https://docs.tpi.dev/guide/api-management/api-registry)、[註冊、啟用及測試 API](https://docs.tpi.dev/get-started/registering-your-first-apis-with-digirunner)。

## 實測紀錄

2026/12/01（Asia/Taipei），使用合成 Demo 資料：

- `npm test`：6 項設定測試通過；`npm run test:proxy`：5 項真正 Next.js + 測試上游的整合測試通過；Docker production build 成功。
- 真實 Gateway Smoke：Health 200、Model 200、Demo POST 200、Experiment POST 202、帶 ID 的 GET 200 並輪詢到 DONE。
- 真實前端入口 `/api/backend/*` 重跑同一流程成功，各回應包含 `X-Plan2Sim-Upstream: digirunner` 與請求 ID。測試 Experiment ID：`b45775b7-3755-4d7f-9418-dd21d7fe13cd`。
- Health 停用後前端回 503，恢復啟用後回 200，證明錯誤時沒有改走直接 FastAPI。
- Project 列表與建立回 200／201。首次列表曾出現一次 500，後續同路徑及不同 Content-Type 的四次檢查均 200，原因未定位；仍需後續穩定性監測。
- `.gateway/` 同時被 Git 與 Docker context 忽略，已確認映像中沒有 `/app/.gateway`。本機憑證不提交 Git、不寫入文件或前端 JavaScript。

此驗收只代表本機最小 API Gateway 流程完成；限流、監控與跨層追蹤、文件上傳、AI Gateway 仍依上表追蹤。
