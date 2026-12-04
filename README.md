# Plan2Sim Frontend

上傳自己的活動企劃，由 AI 整理活動類別、簡介、人數、場地、分工及事件流程。每個事件有獨立詳情頁，顯示所需資源、可能突發狀況、應對建議及 AI 估算的延誤區間。介面使用酒紅色與淺色卡片。

## 啟動

需要 Node.js 22，以及包含 `Annie` 分支文件 API 的 Plan2Sim 後端。後端 `main` 起始版沒有文件辨識端點。

```bash
cp .env.example .env.local
npm ci
npm run dev
```

開啟 http://localhost:3000。先在 `.env.local` 設定：

```dotenv
BACKEND_API_URL=http://localhost:8000
LLM_BASE_URL=https://your-modal-service.modal.run/v1
LLM_API_KEY=your-server-side-key
LLM_MODEL=Qwen/Qwen2.5-7B-Instruct
```

LLM 使用團隊在 Modal 部署的 OpenAI 相容模型，網址需包含 `/v1`，並支援 `json_schema` 結構化輸出。後端文件辨識本身也需要設定其 LLM 變數。前端伺服器的分析 Agent 另讀上述設定，後端容器裡的環境變數不會自動傳給前端。

金鑰只放伺服器 `.env.local` 或部署環境，不使用 `NEXT_PUBLIC_`。企劃、原文、人名、模型回覆與金鑰都不包含在這個 repository。

## 使用流程

1. 選擇 20 MB 以內的 PDF、DOCX、XLSX、CSV、Markdown 或 TXT 企劃。
2. 按「開始分析活動」。後端讀取文件並產出含來源狀態的活動知識庫。
3. 前端伺服器的 AI Agent 辨識活動類別、撰寫簡介，再以每批最多 3 個事件分析資源、風險、應對與延誤。畫面不使用固定活動或預填風險。
4. 在活動總整理、當日流程與時程、風險與應對頁查看結果。點選事件可進入詳情。沒有手動延誤預演。
5. 知識庫經後端編譯成 EventSimIR，送出非同步實驗並輪詢狀態。缺值、資料衝突或待查證項目會要求確認內容與依據，不擅自補值。
6. 模擬完成後，可切換企劃原訂時間與模擬事件重播。AI 延誤區間與後端計算的開始延誤分開標示。

AI 模型初次啟動與分析可能需要數分鐘。分析失敗可單獨重試，已整理的企劃保留。「停止等待」取消前端等待與上游連線，但已送出的 Celery 任務可能繼續執行，可用「查詢模擬結果」接續。

## 串接範圍

學生 E 另負責平台與 Gateway。分工查核見 [`docs/STUDENT_E_HANDOFF.md`](docs/STUDENT_E_HANDOFF.md)，digiRunner 設定、路由與實測狀態見 [`docs/GATEWAY_INTEGRATION.md`](docs/GATEWAY_INTEGRATION.md)。本機 3000 已透過專用 X-Api-Key 串接 digiRunner，Health／Demo／非同步 Experiment 的端到端驗收已通過；文件 API 與 AI Gateway 仍待整合。

- `POST /api/backend/documents/knowledge` 代理後端 `POST /api/v1/documents/knowledge`。
- `POST /api/insights` 是此 repository 新增的伺服器端 AI 分類與逐事件風險分析入口。
- `POST /api/backend/documents/compile` 代理後端編譯端點，接受使用者確認的 `assumptions`。
- `POST /api/backend/experiments`、`GET /api/backend/experiments/{id}` 建立及查詢模擬。
- `POST /api/backend/agent-runs`、`GET /api/backend/agent-runs/{id}`、`/events`、`/agents` 建立及查詢 Agent 世界；分頁只轉送 `offset`、`limit`、`agent_id`。
- `POST /api/backend/studies`、`GET /api/backend/studies/{id}` 建立及查詢情境研究（Monte Carlo、風險、最佳化）。

「Agent 現場模擬」分頁可選人口類型（`camp`、`conference` 等）、排程模式、小隊人數、各活動座位上限與指派小隊（`group_assignments`），人物原型可不使用、重播上次結果或由 Qwen 產生。「風險與應對」分頁把兩種風險並列：AI 定性分析（`/api/insights` 直接呼叫 Modal）與模擬量化分析（後端 `/studies`）。AI 建議不能視為已校準的發生機率，風險延誤不能直接加總為活動總延誤；模擬結果仍受後端 EventSimIR、Agent 參數未校準等限制。

活動知識庫與分析結果只保存在目前頁面記憶體中，重新整理需重新上傳。後端目前也沒有保存知識庫與文件的 API。

## Docker

```bash
cp .env.example .env
# 填寫 LLM 設定，並把 BACKEND_API_URL 改為容器可連線的後端位址
# Docker Desktop 後端發布於本機時可用 http://host.docker.internal:8000
docker compose up --build -d
```

Docker 的環境變數在執行時讀取，不會把金鑰編譯到瀏覽器。前端與後端使用不同 Compose 亦可運行。

## 檢查

```bash
npm ci
npm test
npm run build
```

GitHub Actions 使用鎖定版本的 `npm ci` 執行 Next.js build。瀏覽器回歸檢查涵蓋上傳、AI 分類、事件風險、編譯缺值補齊、背景模擬、錯誤重試、取消與手機寬度；外部服務可用測試替身驗證契約，真實模型需由部署環境驗收。
