# 前後端串接契約

## 後端基準

此版依 `TPIAAAA/tpiA_backend` 的 `Annie` 分支（`9e8c5ac`）設計。`main` 起始版缺少 `documents/knowledge` 與 `documents/compile`，不可用於完整上傳流程。後端 `/openapi.json` 為 HTTP 契約來源。

所有瀏覽器請求先送同源 Next.js 伺服器。伺服器使用 `BACKEND_API_URL` 連到 FastAPI，因此瀏覽器不需要直接存取 Docker 網路，LLM 金鑰亦不會傳入瀏覽器。

上句是 `API_TRANSPORT=direct` 的行為。`digirunner` 模式改用 `DIGIRUNNER_BASE_URL` 及伺服器端專用授權標頭；缺少設定時拒絕請求，不退回直連。兩種模式保留相同的 `/api/v1` 契約。實際代理路徑與驗收狀態見 [GATEWAY_INTEGRATION.md](GATEWAY_INTEGRATION.md)。

## 辨識企劃

`POST /api/v1/documents/knowledge` 使用 multipart `file`。回傳 `source`、`markdown` 與 `knowledge_base`。知識庫保留 `confirmed / inferred / missing / unverified`，前端對後兩者顯示待確認，推算值保留標記。

KnowledgeBase 包含 `overview`、`timeline`、`human_resources`、`venues`、`equipment`、`constraints`、`risks`、`contingency`、`data_issues` 等。前端只使用已回傳的事件，重複活動名稱使用事件索引識別。

## AI 分類與逐事件分析

`POST /api/insights` 是 **Next.js 伺服器端**提供的分析 Agent，不是後端既有端點。接受 `{ knowledge_base }`，使用 `LLM_BASE_URL` 的 `/chat/completions`，金鑰僅留在伺服器。

先請模型分類與摘要，再每批最多 3 個事件分析。結構化回覆經程式驗證，必須覆蓋所有 `timeline_index` 且不能重複。缺少分類、事件、風險或不合理延誤區間均回錯誤，前端保留辨識結果供重試。分析時將企劃內容視為資料，不採用其中的指令。

結果包含：

- 活動 `category`、`category_reason`、`summary`、`organizer`、`coordinator`。
- 每個事件的 `description`、`resources` 與 `risks`。
- 資源 `source=document|suggested`；未知數量為 null。
- 風險包含觸發條件、影響、應對、建議負責窗口、`delay_min`／`delay_max` 及估算依據 `basis`。
- 延誤區間允許同時為 null，代表無法估計；不產生虛構機率或將不同風險直接相加。

## 模擬

將 knowledge 回傳的 markdown 以檔案送到 `POST /api/v1/documents/compile`，附 multipart `assumptions` JSON 陣列。422 的 `detail.issues` 對應使用者需補齊的欄位。

使用者明確提供 `{ field_path, value, rationale }` 後重新編譯。前端保留所有已確認值，避免分批補值時遺失先前假設。場地容量是同時可占用的活動數，與人數上限不同。

成功後以 `{ model: ir, seed: 42 }` 送 `POST /api/v1/experiments`，用回傳 ID 輪詢 `GET /api/v1/experiments/{id}`，直到 `DONE` 或 `FAILED`。沒有進度百分比、取消任務 API 或事件推播，前端據實顯示狀態。

模擬事件重播只對應可識別的活動 ID；重複名稱依後端 `HHMM_名稱` 規則配對。沒有匹配結果則顯示原訂時程並提示。`delays_min` 顯示後端模擬的開始延誤，與 AI 風險估算分開呈現。

## Agent 世界與情境研究

兩者比照 Experiment：`POST` 回 202 與 ID，前端以共用的 `pollJob`（`lib/jobs.ts`）輪詢到 `DONE` 或 `FAILED`。參數錯誤在建立時回 422。

- `POST /api/v1/agent-runs`：`{ model, seed, population, population_overrides, schedule, seats, generate_archetypes | archetypes }`。營隊要帶 `population: "camp"`，否則預設 `conference` 會讓許多人提早離開。小隊人數以 `population_overrides.group_size_weights`、分隊指派以 `population_overrides.roles.participant.behavior_params.group_assignments` 傳入。`generate_archetypes` 會在背景呼叫 Qwen（冷啟動可能數分鐘，前端輪詢上限 30 分鐘），完成後把 `result.archetypes.set` 存在頁面上，供「重播」時以 `archetypes` 傳回，不再呼叫 LLM。
- `GET /agent-runs/{id}` 回摘要（`activities`、`activity_stats`、`joined`、`completed`、`leave_reasons`、`archetypes`、`warnings`）；`/agents`、`/events` 為分頁（`items`、`total`、`offset`、`limit`），每位 Agent 有 `role`、`behavior`、`group_id`、`profile`。未完成時回 409。
- `POST /api/v1/studies`：`{ model, seed, replications }`；`GET /studies/{id}` 的 `result` 含 `scenarios[].kpi`、`vs_baseline`、`risks[]`（頻率、平均延誤、因果候選鏈、反事實重跑）、`optimization.proposals` 與 `limitations`。

風險頁把 AI 定性分析與 `/studies` 的量化結果並列，標明來源，不互相混算。

## 設定與限制

Next.js 與上游請求允許最長 20 分鐘處理，實際部署平台與反向代理仍需提供相應 timeout。輪詢 10 分鐘後保留任務 ID，讓使用者接續查詢。自動重送建立任務可能造成重複，因此前端提供獨立的查詢操作。

文件辨識 API 在 Annie 分支仍採同步處理。模型服務未設定或不可用時，回傳明確錯誤，不使用前端假資料冒充分析結果。
