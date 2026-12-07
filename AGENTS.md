# AGENTS.md

> 给 Agent 的项目指令。只放两类内容：**项目全貌** + **违反就会出错的硬规则**；细节一律链到 `docs/`。
> 真理源：需求与验收看 `docs/PHASE2-REQUIREMENTS.md`（§1.3 验收、§2 范围、§11 决策）；排障看 `docs/TROUBLESHOOTING.md`；星历后端在 `../RS-Service`。
> 本文与 docs 冲突时以 docs 为准，并在同一个 PR 里修正本文。

## 项目概述

`SIRIAgent` 是遥感任务平台：左 1/3 星历可视化，右 2/3 与 DSH Agent 对话；卫星目录、过境、覆盖与成像规划来自 `RS-Service`。

- **形态**：Flask（`app.py`）+ DSH Python SDK（`sdk_runtime.py`）跑在 `127.0.0.1:8000`；前端 `web/` 构建产物由 Flask 托管；公网只经 Cloudflare Tunnel + Access。
- **技术栈**：Python 3.12 · Flask/gunicorn；React 19 + Vite + TypeScript + CesiumJS（pnpm）。
- **数据**：本仓不连数据库；运行数据都在 `RS-Service` 的 PostgreSQL `rs_service`。仓库只放源码、skills、脚本、文档。
- **现状**：Phase 2 已完成（2026-11-07）；完成口径、里程碑与遗留项看 `docs/PHASE2-REQUIREMENTS.md` §1.3、§9.1、§9.2。

## 仓库里真实存在什么

不要凭记忆，用命令确认：

```sh
ls app.py sdk_runtime.py web/src skills docs
git log --oneline -10
```

- `web/dist/`、`reports/`、`.venv/`、`node_modules/` 是产物或本机环境（gitignored）：不手改、不 commit。
- `docs/PHASE2-REQUIREMENTS.html` 由 `scripts/build_requirements_html.py` 生成：改 `.md`，不手改 `.html`。
- `static/` 是旧页面，只在 `web/dist` 不存在时兜底；新功能只进 `web/`。
- 临时脚本、抓包与草稿放 `.scratch/`（gitignored），不留在仓库根目录。

## 快速命令

| 场景 | 命令 |
|---|---|
| 前端依赖 | `cd web && pnpm install` |
| 前端构建 + 类型检查 | `cd web && pnpm build` |
| 前端开发 | `cd web && pnpm dev`（`/api` 代理到 8000） |
| 后端依赖 | `~/.local/bin/uv venv --python 3.12 .venv && ~/.local/bin/uv pip install --python .venv/bin/python -r requirements.txt` |
| 前台起服务 | `.venv/bin/gunicorn -w 1 --threads 4 --timeout 0 -b 127.0.0.1:8000 app:app` |
| 重启线上单元 | `systemctl --user restart siriagent-demo` |
| 星历后端门禁 | `cd ../RS-Service && uv run pytest` |
| 需求 HTML | `.venv/bin/python scripts/build_requirements_html.py` |

- `uv` 在 `~/.local/bin/uv`，不在 systemd 单元的 PATH 里：脚本与服务用 `.venv/bin/...` 绝对路径，不依赖 PATH。
- 只重启改动对应的单元：前端/后端改 `siriagent-demo`；星历改 `rs-service-api` 与 `rs-service-mcp`（两个都要）。
- `.env` 只在本机存在（目前只放高德 key）；仓库里只提交 `.env.example`。

## 成图产物（运行时约定）

- 成图由右栏“卫星成图”抽屉提交到 RS-Service，不再走 DSH skill；`skills/imaging-plan` 已移除。
- 产物在 `reports/imaging-plan/<task>/<run_id>/`（`plan.json` + `report.html` + `meta.json`），对外任务键是 `task1`..`task6`：task1 区域重访，task2..task6 是恢复的历史五任务；`latest` 指向最近一次。
- 抽屉的「历史结果」是扁平列表，读 RS-Service 的 `GET /api/rs/plans/history`（只读 `meta.json`）；run 的 task/task_label 直接来自 meta，六类任务统一展示。
- 要分析方案，先读 `reports/imaging-plan/latest/plan.json` 与 `report.html`；不要重新求解。

## 架构：四条不能破的线

**① 边界。** 浏览器 → Flask `8000` → RS-Service `8766`。浏览器与公网都不直连 `8766`；`/api/rs/*` 是唯一反代入口。

**② 单轮串行。** 同一时刻只跑一轮（进程内锁）；断线用同一个 `turn_id` + 最后游标续读，不重开回合，也不把已答问题再问一遍。

**③ 文件访问。** `/api/files` 只允许 `PROJECT_ROOT` 内的文件，越界返回 403；前端链接一律走 `/api/files`，不拼 `file://`。

**④ 一个真相源。** 需求只认 `docs/PHASE2-REQUIREMENTS.md`；接口与字段只认 `../RS-Service/docs/api.md`；skill 命令只认 `skills/<slug>/COMMANDS.md`。不在代码、注释或本文件里另抄一份字段与数字。

## 硬规则（违反即为缺陷）

### 星历口径（每个输出都要带）

- 所有对外结果带 `accuracy_note`；SGP4 在 LEO 约 1 km/天，过境时间只到 ±1 分钟。
- 门限：可视化 5°、成像 10°、光学另加太阳高度 >10°；足迹边缘 ±2–5 km；覆盖率与重访标 `estimate`。
- TLE 年龄只作信息展示；不再做 >72h 降级或 >7d 拒绝，过期数据由同步任务更新。
- `payload_public=false` 的卫星只给轨道与可见性，不给分辨率、幅宽，不参与成像推荐。

### 成图规划口径

- 成图有六个任务：`task1` 区域重访（给定 T，求最少卫星，面积目标 100%）；`task2` 最少星达到覆盖率；`task3` 最少星达到重访；`task4` 给定星数最大化覆盖面积；`task5` 给定星数最小化面积分位 MRT；`task6` 给定星数最小化 ART。对外编号 task1..task6，引擎内部仍复用 revisit/task1..task5 的历史实现，映射在 `plan_api.py` 的 `ENGINE_OPERATIONS`。
- 评估窗口默认 `W = min(3T, 336h)`；用户可用 `window_hours`（48–336）覆盖，此时 `window.window_rule="user"`。未覆盖且 T>112h 时达到 336h 上限（14 天），结果标 `window.capped_by_horizon=true`。禁止自动扩窗。
- 达标 = 每个 5km 网格代表点的最长重访间隔（**含夜间与窗口首尾空档**）≤ T；100% 指全部网格代表点，不四舍五入。`targets.temporal_coverage_pct` 必须为 `null`，`targets.area_pct` 固定 100，`targets.revisit_hours` 是 T。
- 不可行时禁止返回“0 颗星、0%”：必须再跑限时贪心，返回最佳努力 + `summary_cards.ceiling_area_pct`（全目录上限），并给 `suggestion`（放宽到 ≤1km 的实测建议，不自动切换）。`optimality` 只能是 `proven_optimal|time_limited|infeasible_heuristic`。
- AOI 只允许市/区县/自定义 ≤20,000 km²；省级 AOI 返回 `aoi_too_large`。载荷只开光学，`max_resolution_m` 只接受 1/2/5/10；高光谱留在星历，不参与成图选星。
- 云量默认**不过滤**；开启时逐网格剔除 >70% 访问，并在 assumptions 说明。成像门限：非 SAR 仰角 ≥10°，光学地面太阳高度 ≥10°。
- 选星限时：贪心 ≤60s（`greedy_time_limit_s`）+ ILP ≤30s；超时返回最佳努力并标 `time_limited`。机会计算按卫星并行，结果按 `sat_index` 确定性归并，golden 测试不得漂移。
- 进度：`GET /plans/{id}` 必须带 `progress={stage,label,current,total,pct,elapsed_s}`；前端显示阶段、逐星 `N/总数`、已用时间，**不做 ETA**；job_id 存 localStorage，重开抽屉恢复，404 提示任务失效。
- 报告：首屏 KPI 只保留两项 = 最少卫星数 / 达标面积（最长重访 ≤ T · 目标 100%）；不再出现全目录上限、评估窗口、时间覆盖率、面积加权 MRT。第 04 节「候选与排除」例外：允许在该节内出现目录计数与逐颗原因；判定与字段只认 `docs/PHASE2-REQUIREMENTS.md` §11 Q8 与 `../RS-Service/docs/api.md`，不得把计数搬回首屏。不可行时标题写“未达标，最好方案覆盖 X%”。访问按并集分组，每次访问 100%。正文 17px、辅助 ≥13px。
- 数据闸门：≤10m 光学补到 203 颗后，**杭州 144h / 48h / 100% 必须实测可行**（`scripts/revisit_gate.py`），才允许在 UI 承诺 100%。不过闸门就停止扩容，按 `suggestion` 发布并需产品负责人签字；不许为了凑 100% 塞近似参数或无限补星。
- 每次改任务口径或报告，必须用修改后的代码实际跑杭州报告并核对：六个 task 都要能跑通、各自有 KPI、未达标时不出现“0 颗星”、报告无旧 task KPI；只跑单测不算验收。

### 交互与安全

- 追问一次一问：`ask_user_question` 的 `questions` 只放 1 项，等用户回答后再决定下一问。
- 日志、会话与 PR 里不出现凭据：`.env` 内容、DSH 凭据、高德 key 一律打码或不打印。
- 模型输出的 Markdown 必须经 `marked` + `dompurify` 渲染，不绕过；报告写到 `reports/`，保证前端能 link 到。

### 语言

- 与用户交互一律简体中文：最终回答、追问、选项，**以及思考过程（reasoning）**，即使用户用英文提问。
- 代码标识符、命令、日志、协议字段、错误码保持原文，不翻译。
- 文档、README、`COMMANDS.md`、PR 正文用中文；提交标题用英文（见下）。

### 排障

- 遇到报错先查 `docs/TROUBLESHOOTING.md` 速查表，用原始报错文本匹配；按「浏览器/SSE → 隧道 → gunicorn → DSH SDK/node → MCP/REST → planner/DB → skill」由外到内排查。
- 一次排查至少留一样证据：`journalctl`、会话 JSONL、`curl`、服务状态或测试输出。只看界面文案不算定位。
- 改了后端必须重启对应单元再验证，否则验的是旧代码。
- 修完的新错误按模板补进 `docs/TROUBLESHOOTING.md`；同一现象只维护一条。

## 提交与 PR：`main` 只接受 PR

没有直推。代码、文档、一行修正、配置都一样：**开分支 → 提交 → push → `gh pr create` → 门禁 + 评审 → 合并**。所有改动经 PR 落到 `main`。

- **起分支**：先 `git fetch origin`，从 `origin/main` 开 `<type>/<kebab-slug>`（如 `docs/agents-md`、`fix/answer-submit-409`）；agent 建的分支用 `agent/<slug>-<hash>`。
- **开 PR**：`gh pr create --base main --fill`，再按模板补正文。
- **一个 PR 只做一件事**：跨仓改动拆成两个 PR（本仓 + `RS-Service`），先合接口/后端，再合前端；两边正文互相链接。
- **合并后追加的提交不会进 `main`**：PR 合并后再往同一分支推的提交只留在分支上（如 `agent/plan-tle-auto-e547316` 上的 `a76060d`）。声称某修复“已在 main”前，用 `git merge-base --is-ancestor <sha> origin/main`（退出 0 才算进了）或 `git log origin/main --grep '<关键词>'` 验证；不要只看开着的分支/PR。
- **提交信息**：Conventional Commits；**标题英文**、祈使句、小写开头、不加句号；**正文中文**说清为什么。类型：`feat` `fix` `docs` `test` `refactor` `perf` `ci` `build` `chore`。
  - 例：`fix(web): keep SSE alive across tunnel drops`
  - 一个提交只做一件事；重构与行为变更不混。
- **PR 标题**沿用同一格式；**正文按 `.github/pull_request_template.md` 填**：做了什么 / 为什么 / 改了哪一层 / 硬规则自查 / 怎么验证 / 风险与回滚。
- **agent 提的 PR，正文第一行写 `This is by an automated agent, not a human.`**
- **门禁（命令与结果贴进 PR 正文）**：
  - `cd web && pnpm build` 必须绿（含 `tsc --noEmit`）；
  - 碰了星历/后端：`cd ../RS-Service && uv run pytest` 必须绿；
  - 碰了界面：1280 / 1440 / 1920 三档无横向溢出，<1024 正常堆叠。
  - A7 的 PR CI（ruff + pytest / tsc + build）落地后，以 CI 绿为准，本地命令仍要跑。
- **合并由人做**：agent 可以开 PR、推修复，不自己点合并；评审意见（含 CodeRabbit）逐条处理，或写明不采纳的理由。
- **推送双写**：`git push` 要同时推到 Gitee 镜像，别只推 GitHub：
  ```bash
  git push origin <branch>
  git push gitee  <branch>
  ```
  远端已配好（`git remote -v` 里应有 `gitee`）；新克隆先
  `git remote add gitee https://gitee.com/su4iky/<repo>.git`。
  `main` 合并后由 `.github/workflows/mirror-to-gitee.yml` 自动镜像；
  分支也双推，是为了不依赖 Actions（可能排队或失败）就能让镜像跟上。
- **合并方式**：Squash merge，PR 标题即最终提交信息；合并后删分支。评审期间用追加提交修意见，不 force-push（会打断评审上下文）。
- **部署随合并自动发生**：`main` 有新提交后约 2 分钟内，本机 autoship 自动
  `cd web && pnpm build` 并重启 `autoship-SIRIAgent.service`（127.0.0.1:8000）；
  结果看 `autoship status`、`autoship logs SIRIAgent`，失败会弹通知。
  PR 里写清这次改动是否影响运行中的服务、回滚要做什么。
- **改需求/决策**：先改 `docs/PHASE2-REQUIREMENTS.md`（§11 决策记录、§12.3 变更记录），再改代码；不在代码里悄悄偏离文档。

## 版本与发布

- 每个合并到 `main` 的 PR 必须把仓库根 `VERSION` 升一级，同步 `web/package.json` 的 `version`，并在 `CHANGELOG.md` 顶部写该版本条目。
- 1.0 之后：破坏性变更 MAJOR、新能力或口径变化 MINOR、修复/文档 PATCH。`SIRIAgent` 与 `RS-Service` 各自编号，不共用平台版本。
- 合并后打 `v<version>` tag。级别判定、并行冲突、回滚与 CHANGELOG 格式见 [`docs/VERSIONING.md`](docs/VERSIONING.md)。

## 完成定义：跑通才算完

改代码不算完成，验证过才算：

1. 门禁绿：`cd web && pnpm build`；碰后端加 `cd ../RS-Service && uv run pytest`。
2. 验收项可复现：需求文档 §1.3 对应场景实跑一遍，PR 里写怎么复现。
3. 界面改动：三档宽度无横向溢出；WebGL 不可用时 2D 列表能开。
4. 文档同步：MCP/命令变了同步 `skills/*/COMMANDS.md`；需求变了同步 §12.3；新错误补 `docs/TROUBLESHOOTING.md`。
5. 线上验收前确认修复所在 PR 已合并、对应 unit 已重启；未合并时只能拿本地修复版生成的结果做证据，并在回复里说明线上仍是旧结果。
6. `git status` 干净：没有 `.env`、数据库、`web/dist/`、`reports/`、临时草稿混进提交。
7. 版本已 bump：`VERSION`、`web/package.json`、`CHANGELOG.md` 三者一致（规则见 [`docs/VERSIONING.md`](docs/VERSIONING.md)）。

## 文档导航

| 想了解 | 去哪看 |
|---|---|
| 需求、范围、验收演示 | `docs/PHASE2-REQUIREMENTS.md` §1–§2、§9.1、§9.2 |
| 星历精度与门限 | `docs/PHASE2-REQUIREMENTS.md` §4.6 |
| REST / MCP / 字段 | `../RS-Service/docs/api.md` |
| skill 命令与失败处理 | `skills/<slug>/COMMANDS.md` |
| 报错与真正原因 | `docs/TROUBLESHOOTING.md` |
| 部署、systemd、配置项 | 本文件「快速命令」、`docs/TROUBLESHOOTING.md` |
| 评审与 PR 要填什么 | `.github/pull_request_template.md` |
| 版本与发布 | `docs/VERSIONING.md`、`CHANGELOG.md` |

<!-- 全文控制在 200 行内：放不下的写进 docs/，这里只加一行链接。
     每条规则只有一个真理源；新增前先确认它不是 docs 里已有内容的副本。 -->
