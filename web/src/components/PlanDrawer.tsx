import { useEffect, useMemo, useState } from "react";

import { api } from "../api";
import { fileUrl } from "../lib/fileLinks";
import type {
  PlanAoi,
  PlanCreateBody,
  PlanHistory,
  PlanHistoryItem,
  PlanJob,
  PlanOptions,
  PlanResult,
  PurchaseRecord,
  ReportInfo,
} from "../types";
import { percent, RevisitCoverage } from "./RevisitCoverage";
import { MapDrawModal } from "./MapDrawModal";

interface Props {
  open: boolean;
  onClose: () => void;
  onAnalyze: (path: string) => void;
}

const STEPS = ["范围", "任务", "约束", "求解与报告"];
const LEVEL_LABELS: Record<string, string> = {
  city: "市级",
  district: "区县",
};
const FIELD_LABELS: Record<string, string> = {
  revisit_hours: "重访时间",
  window_hours: "评估窗口",
  hours: "时间窗",
  area_target_pct: "面积目标",
  fallback_area_target_pct: "面积回退",
  auto_expand: "自动扩窗",
  mrt_target_minutes: "最长重访",
  n_budget: "星数",
  mrt_area_quantile_pct: "面积分位",
  exact_budget: "精确星数",
};
const JOB_KEY = "siri.plan.job";
const PROGRESS_STAGES = [
  { key: "prepare", label: "读取卫星与 TLE" },
  { key: "grid", label: "生成网格" },
  { key: "opportunities", label: "传播与过境机会" },
  { key: "cloud", label: "云量过滤" },
  { key: "selection", label: "选星（贪心 + ILP）" },
  { key: "metrics", label: "指标计算" },
  { key: "playback", label: "回放与报告数据" },
];
const RESOLUTION_OPTIONS = [1, 2, 5, 10];

function nowLocal(): string {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}T${pad(now.getHours())}:00`;
}

function CheckIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8.4l2.7 2.7 6.3-6.2" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" />
    </svg>
  );
}

function ArrowIcon({ back = false }: { back?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={back ? "flip" : undefined}>
      <path d="M3 8h10M9 4l4 4-4 4" />
    </svg>
  );
}

function HistoryIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 4.2V8l2.6 1.6" />
      <path d="M13.2 8a5.2 5.2 0 1 1-1.7-3.8" />
      <path d="M13.4 1.8v2.6h-2.6" />
    </svg>
  );
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true" className={`history-chevron ${open ? "open" : ""}`}>
      <path d="M4 6l4 4 4-4" />
    </svg>
  );
}

function formatMoment(value?: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(
    date.getMinutes(),
  )}`;
}

function formatNumber(value: number | null | undefined, digits = 1): string {
  if (value == null || Number.isNaN(Number(value))) return "—";
  return Number(value).toFixed(digits);
}

function formatDuration(minutes: number | null | undefined): string {
  const value = formatNumber(minutes ?? null, 0);
  if (minutes == null || Number.isNaN(Number(minutes))) return "—";
  return Number(minutes) >= 120 ? `${formatNumber(Number(minutes) / 60, 1)} h` : `${value} 分`;
}

function formatElapsed(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "—";
  if (seconds < 60) return `${Math.max(0, Math.round(seconds))} 秒`;
  return `${Math.floor(seconds / 60)} 分 ${Math.round(seconds % 60)} 秒`;
}

function formatKpi(item: PlanHistoryItem): string {
  const value = item.kpi?.value;
  if (value == null || Number.isNaN(value)) return "—";
  const unit = item.kpi?.unit ?? "";
  if (unit === "%") return percent(value);
  if (unit === "h") return `${value.toFixed(1)} h`;
  return `${Math.round(value)} ${unit}`.trim();
}

function aoiDigits(item: PlanAoi): string {
  return (item.adcode || item.code || "").replace(/\D/g, "");
}

function parentCityCode(item: PlanAoi): string {
  const digits = aoiDigits(item);
  return digits.length >= 4 ? `${digits.slice(0, 4)}00` : "";
}

function MinusIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8h9" />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg viewBox="0 0 16 16" aria-hidden="true">
      <path d="M3.5 8h9M8 3.5v9" />
    </svg>
  );
}

interface NumberStepperProps {
  label: string;
  value: number;
  onChange: (value: number) => void;
  min: number;
  max: number;
  step?: number;
}

function NumberStepper({ label, value, onChange, min, max, step = 1 }: NumberStepperProps) {
  const clamp = (next: number) => Math.min(max, Math.max(min, next));
  const bump = (direction: 1 | -1) => onChange(clamp((Number.isFinite(value) ? value : min) + direction * step));
  return (
    <div className="plan-number">
      <button
        type="button"
        className="plan-number-btn"
        onClick={() => bump(-1)}
        disabled={Number.isFinite(value) && value <= min}
        aria-label={`减少${label}`}
      >
        <MinusIcon />
      </button>
      <input
        type="number"
        inputMode="numeric"
        aria-label={label}
        value={Number.isFinite(value) ? value : ""}
        min={min}
        max={max}
        step={step}
        onChange={(event) => onChange(Number(event.target.value) || 0)}
        onBlur={() => onChange(clamp(Number.isFinite(value) ? value : min))}
      />
      <button
        type="button"
        className="plan-number-btn"
        onClick={() => bump(1)}
        disabled={Number.isFinite(value) && value >= max}
        aria-label={`增加${label}`}
      >
        <PlusIcon />
      </button>
    </div>
  );
}

export function PlanDrawer({ open, onClose, onAnalyze }: Props) {
  const [options, setOptions] = useState<PlanOptions | null>(null);
  const [optionsError, setOptionsError] = useState<string | null>(null);
  const [hasFixedPair, setHasFixedPair] = useState(false);
  const [step, setStep] = useState(0);
  const [cityCode, setCityCode] = useState("330100");
  const [districtCode, setDistrictCode] = useState("");
  const [aoiWkt, setAoiWkt] = useState("");
  const [drawOpen, setDrawOpen] = useState(false);
  const [aoiMode, setAoiMode] = useState<"admin" | "draw">("admin");
  const [startLocal, setStartLocal] = useState(nowLocal);
  const [revisitHours, setRevisitHours] = useState(48);
  const [evalHours, setEvalHours] = useState(144);
  const [maxResolution, setMaxResolution] = useState(10);
  const [cloud, setCloud] = useState(false);
  const [taskKey, setTaskKey] = useState("task1");
  const [hours, setHours] = useState(72);
  const [areaTarget, setAreaTarget] = useState(90);
  const [mrtHours, setMrtHours] = useState(48);
  const [nBudget, setNBudget] = useState(3);
  const [quantile, setQuantile] = useState(90);
  const [autoExpand, setAutoExpand] = useState(false);
  const [jobId, setJobId] = useState<string | null>(null);
  const [job, setJob] = useState<PlanJob | null>(null);
  const [jobSummary, setJobSummary] = useState<{
    aoi_label: string;
    task?: string;
    task_label?: string;
    revisit_hours: number;
    window_hours: number;
    hours?: number;
    area_target_pct?: number;
    mrt_hours?: number;
    n_budget?: number;
    max_resolution_m: number;
    cloud_filter: boolean;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pollError, setPollError] = useState<string | null>(null);
  const [report, setReport] = useState<ReportInfo | null>(null);
  const [reporting, setReporting] = useState(false);
  const [view, setView] = useState<"wizard" | "history">("wizard");
  const [history, setHistory] = useState<PlanHistory | null>(null);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [purchased, setPurchased] = useState<Record<string, string>>({});
  const [historySeq, setHistorySeq] = useState(0);
  const [, setTick] = useState(0);

  const effectiveCode = districtCode || cityCode;
  const aoi = useMemo(
    () => options?.aoi.find((item) => item.code === effectiveCode) ?? null,
    [options, effectiveCode],
  );
  const cities = useMemo(
    () => (options?.aoi ?? []).filter((item) => item.level === "city"),
    [options],
  );
  const districts = useMemo(
    () =>
      (options?.aoi ?? []).filter(
        (item) => item.level === "district" && parentCityCode(item) === cityCode,
      ),
    [options, cityCode],
  );
  const activeTask = useMemo(
    () => options?.tasks.find((item) => item.operation === taskKey) ?? null,
    [options, taskKey],
  );

  const chooseTask = (operation: string) => {
    setTaskKey(operation);
    const defaults = options?.tasks.find((item) => item.operation === operation)?.defaults;
    if (typeof defaults?.hours === "number") setHours(defaults.hours);
    if (typeof defaults?.area_target_pct === "number") setAreaTarget(defaults.area_target_pct);
    if (typeof defaults?.mrt_target_minutes === "number") {
      setMrtHours(Math.round(defaults.mrt_target_minutes / 60));
    }
    if (typeof defaults?.n_budget === "number") setNBudget(defaults.n_budget);
    if (typeof defaults?.mrt_area_quantile_pct === "number") {
      setQuantile(defaults.mrt_area_quantile_pct);
    }
    setAutoExpand(Boolean(defaults?.auto_expand));
  };

  useEffect(() => {
    if (!open || options) return;
    let alive = true;
    api
      .planOptions()
      .then((payload) => {
        if (!alive) return;
        setOptions(payload);
        setOptionsError(null);
        const firstCity = payload.aoi.find((item) => item.level === "city");
        setCityCode((current) => current || firstCity?.code || "");
        setDistrictCode("");
        setCloud(Boolean(payload.revisit?.cloud_filter_default));
        setRevisitHours(payload.revisit?.default_hours ?? 48);
        setTaskKey(payload.tasks[0]?.operation ?? "task1");
      })
      .catch((reason: unknown) => {
        if (alive) setOptionsError(reason instanceof Error ? reason.message : "无法读取规划选项");
      });
    return () => {
      alive = false;
    };
  }, [open, options]);

  useEffect(() => {
    if (!open) return;
    let alive = true;
    api
      .buildingChange()
      .then((payload) => {
        if (alive) setHasFixedPair(payload.image_files.length >= 2);
      })
      .catch(() => {
        if (alive) setHasFixedPair(false);
      });
    return () => {
      alive = false;
    };
  }, [open]);

  // 关闭抽屉不丢任务：重开时从 localStorage 恢复 job_id。
  useEffect(() => {
    if (!open || jobId) return;
    const stored = window.localStorage.getItem(JOB_KEY);
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored) as {
        job_id?: string;
        aoi_label?: string;
        task?: string;
        task_label?: string;
        revisit_hours?: number;
        window_hours?: number;
        hours?: number;
        area_target_pct?: number;
        mrt_hours?: number;
        n_budget?: number;
        max_resolution_m?: number;
        cloud_filter?: boolean;
      };
      if (parsed?.job_id) {
        setJobId(parsed.job_id);
        setStep(3);
        setJobSummary({
          aoi_label: parsed.aoi_label ?? "—",
          task: parsed.task ?? "task1",
          task_label: parsed.task_label ?? "",
          revisit_hours: parsed.revisit_hours ?? 48,
          window_hours: parsed.window_hours ?? Math.min(3 * (parsed.revisit_hours ?? 48), 336),
          hours: parsed.hours ?? 72,
          area_target_pct: parsed.area_target_pct ?? 90,
          mrt_hours: parsed.mrt_hours ?? 48,
          n_budget: parsed.n_budget ?? 3,
          max_resolution_m: parsed.max_resolution_m ?? 10,
          cloud_filter: Boolean(parsed.cloud_filter),
        });
        if (parsed.task) setTaskKey(parsed.task);
        setRevisitHours(parsed.revisit_hours ?? 48);
        setEvalHours(parsed.window_hours ?? Math.min(3 * (parsed.revisit_hours ?? 48), 336));
        setHours(parsed.hours ?? 72);
        setAreaTarget(parsed.area_target_pct ?? 90);
        setMrtHours(parsed.mrt_hours ?? 48);
        setNBudget(parsed.n_budget ?? 3);
        setMaxResolution(parsed.max_resolution_m ?? 10);
        setCloud(Boolean(parsed.cloud_filter));
      }
    } catch {
      setJobId(stored);
      setStep(3);
    }
  }, [open, jobId]);

  useEffect(() => {
    if (!open || view !== "history") return;
    let alive = true;
    setHistoryLoading(true);
    Promise.all([
      api.planHistory(),
      api.purchases().catch(() => ({ ok: false, items: [] as PurchaseRecord[] })),
    ])
      .then(([snapshot, purchases]) => {
        if (!alive) return;
        setHistory(snapshot);
        const bought: Record<string, string> = {};
        for (const item of purchases.items ?? []) {
          if (item?.run_id && !bought[item.run_id]) bought[item.run_id] = item.purchase_id;
        }
        setPurchased(bought);
        setHistoryError(null);
      })
      .catch((reason: unknown) => {
        if (alive) setHistoryError(reason instanceof Error ? reason.message : "历史报告读取失败");
      })
      .finally(() => {
        if (alive) setHistoryLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [open, view, historySeq]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !drawOpen && !jobId) onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener("keydown", onKey);
    };
  }, [open, drawOpen, jobId, onClose]);

  // 选星阶段可能 60s 没有新的 progress 事件；本地每秒刷新已用时间，避免看起来卡死。
  useEffect(() => {
    if (job?.status !== "queued" && job?.status !== "running") return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 1000);
    return () => window.clearInterval(timer);
  }, [job?.status]);

  useEffect(() => {
    if (!open || !jobId) return;
    let alive = true;
    let timer: number | undefined;
    let failures = 0;
    const poll = async () => {
      try {
        const data = await api.planJob(jobId);
        if (!alive) return;
        failures = 0;
        setJob(data);
        setPollError(null);
        if (data.status === "completed" || data.status === "failed") {
          window.localStorage.removeItem(JOB_KEY);
          return;
        }
      } catch (reason: unknown) {
        failures += 1;
        const message = reason instanceof Error ? reason.message : "状态查询失败";
        if (alive) {
          if (/404/.test(message)) {
            window.localStorage.removeItem(JOB_KEY);
            setJobId(null);
            setPollError("任务已失效（服务可能重启过），请重新求解。");
            return;
          }
          setPollError(failures >= 2 ? `状态查询暂时失败，正在重试（${message}）` : message);
        }
      }
      timer = window.setTimeout(poll, failures > 0 ? 2000 : 1200);
    };
    void poll();
    return () => {
      alive = false;
      if (timer) window.clearTimeout(timer);
    };
  }, [open, jobId]);

  if (!open) return null;

  const stepValid = (index: number): boolean => {
    if (index === 0) {
      return aoiMode === "admin" ? Boolean(effectiveCode) : Boolean(aoiWkt);
    }
    if (index === 1) {
      if (!startLocal) return false;
      if (taskKey === "task1") {
        return (
          Number.isFinite(revisitHours) && revisitHours >= 48 && revisitHours <= 168 &&
          Number.isFinite(evalHours) && evalHours >= 48 && evalHours <= 336
        );
      }
      if (taskKey === "task3") {
        return Number.isFinite(mrtHours) && mrtHours >= 1 && mrtHours <= 336;
      }
      if (taskKey === "task4" || taskKey === "task5" || taskKey === "task6") {
        return Number.isFinite(nBudget) && nBudget >= 1 && nBudget <= 20;
      }
      return (
        Number.isFinite(hours) && hours >= 24 && hours <= 336 &&
        Number.isFinite(areaTarget) && areaTarget >= 1 && areaTarget <= 100
      );
    }
    return true;
  };

  const canGoNext = stepValid(step);
  const busy = job?.status === "queued" || job?.status === "running";
  const progress = job?.progress ?? null;
  const elapsedSeconds = job?.created_at
    ? Math.max(0, (Date.now() - new Date(job.created_at).getTime()) / 1000)
    : progress?.elapsed_s ?? null;

  const buildBody = (): PlanCreateBody => {
    const common = {
      aoi_code: aoiWkt ? null : effectiveCode,
      aoi_wkt: aoiWkt || null,
      start_utc: new Date(startLocal).toISOString(),
      sensor_types: ["optical"],
      max_resolution_m: maxResolution,
      cloud_filter: cloud,
      cloud_threshold_pct: 70,
    };
    if (taskKey === "task1") {
      return { ...common, operation: "task1", revisit_hours: revisitHours, window_hours: evalHours };
    }
    if (taskKey === "task2") {
      return {
        ...common,
        operation: "task2",
        hours,
        area_target_pct: areaTarget,
        fallback_area_target_pct: areaTarget,
        auto_expand: autoExpand,
      };
    }
    if (taskKey === "task3") {
      return { ...common, operation: "task3", hours, mrt_target_minutes: mrtHours * 60 };
    }
    if (taskKey === "task4") {
      return { ...common, operation: "task4", hours, n_budget: nBudget, exact_budget: true };
    }
    if (taskKey === "task5") {
      return {
        ...common,
        operation: "task5",
        hours,
        n_budget: nBudget,
        area_target_pct: areaTarget,
        mrt_area_quantile_pct: quantile,
        exact_budget: true,
      };
    }
    return { ...common, operation: "task6", hours, n_budget: nBudget };
  };

  const solve = async () => {
    setError(null);
    setPollError(null);
    setReport(null);
    setJob(null);
    setJobId(null);
    try {
      const created = await api.createPlan(buildBody());
      setJob(created);
      setJobId(created.job_id);
      const summary = {
        job_id: created.job_id,
        aoi_label: aoiWkt ? "自定义多边形" : aoi?.name ?? effectiveCode,
        task: taskKey,
        task_label: activeTask?.label ?? "",
        revisit_hours: revisitHours,
        window_hours: evalHours,
        hours,
        area_target_pct: areaTarget,
        mrt_hours: mrtHours,
        n_budget: nBudget,
        max_resolution_m: maxResolution,
        cloud_filter: cloud,
      };
      setJobSummary(summary);
      window.localStorage.setItem(JOB_KEY, JSON.stringify(summary));
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "求解任务创建失败");
    }
  };

  const runReport = async () => {
    if (!jobId) return;
    setReporting(true);
    setError(null);
    try {
      let info;
      try {
        info = await api.renderReport(jobId);
      } catch {
        await new Promise((resolve) => window.setTimeout(resolve, 800));
        info = await api.renderReport(jobId);
      }
      setPollError(null);
      setReport(info);
    } catch (reason: unknown) {
      setError(reason instanceof Error ? reason.message : "报告生成失败");
    } finally {
      setReporting(false);
    }
  };

  const resetJob = () => {
    window.localStorage.removeItem(JOB_KEY);
    setJobId(null);
    setJob(null);
    setJobSummary(null);
    setReport(null);
    setError(null);
    setPollError(null);
    setStep(2);
  };

  const renderAoiStep = () => (
    <div className="plan-step" key="aoi">
      <header className="plan-step-head">
        <h2>框定目标范围</h2>
        <p>只支持浙江省内的市、区县，或在地图上画一个多边形（面积上限 2 万 km²）。</p>
      </header>
      <div className="plan-segment" role="tablist" aria-label="范围方式">
        <button
          type="button"
          role="tab"
          aria-selected={aoiMode === "admin"}
          className={aoiMode === "admin" ? "active" : ""}
          onClick={() => {
            setAoiMode("admin");
            setAoiWkt("");
            setDrawOpen(false);
          }}
        >
          按行政区
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={aoiMode === "draw"}
          className={aoiMode === "draw" ? "active" : ""}
          onClick={() => setAoiMode("draw")}
        >
          在地图上画范围
        </button>
      </div>
      {aoiMode === "admin" ? (
        <div className="plan-grid-2">
          <label className="plan-field">
            <span>市</span>
            <select
              value={cityCode}
              onChange={(event) => {
                setCityCode(event.target.value);
                setDistrictCode("");
                setAoiWkt("");
              }}
            >
              {cities.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
          <label className="plan-field">
            <span>区县</span>
            <select
              value={districtCode}
              onChange={(event) => setDistrictCode(event.target.value)}
              disabled={districts.length === 0}
            >
              <option value="">全市（不选区县）</option>
              {districts.map((item) => (
                <option key={item.code} value={item.code}>
                  {item.name}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : (
        <div className="plan-draw-card">
          <div>
            <strong>{aoiWkt ? "已绘制自定义范围" : "在地图上圈出目标区域"}</strong>
            <p>画完后按多边形裁剪 5km 网格；面积上限 2 万 km²。</p>
          </div>
          <div className="plan-draw-actions">
            <button type="button" className="plan-primary" onClick={() => setDrawOpen(true)}>
              {aoiWkt ? "重新绘制" : "开始绘制"}
            </button>
            {aoiWkt ? (
              <button
                type="button"
                className="plan-link"
                onClick={() => {
                  setAoiWkt("");
                  setDrawOpen(false);
                }}
              >
                清除
              </button>
            ) : null}
          </div>
        </div>
      )}
      {aoiMode === "draw" && aoiWkt ? (
        <p className="plan-note">已使用自定义多边形；求解时按 WKT 裁剪网格。</p>
      ) : aoiMode === "admin" && aoi ? (
        <p className="plan-note">
          将分析 {aoi.name}
          {aoi.level ? `（${LEVEL_LABELS[aoi.level] ?? aoi.level}）` : ""}；省级范围本版不开放。
        </p>
      ) : null}
    </div>
  );

  const renderTaskStep = () => (
    <div className="plan-step" key="task">
      <header className="plan-step-head">
        <h2>选择任务并给参数</h2>
        <p>六个任务共用同一套卫星目录与时间窗；切换任务只改变要填的目标字段和报告 KPI。</p>
      </header>
      <div className="plan-task-list" role="radiogroup" aria-label="选择规划任务">
        {(options?.tasks ?? []).map((item, index) => {
          const active = item.operation === taskKey;
          return (
            <button
              key={item.operation}
              type="button"
              role="radio"
              aria-checked={active}
              className={`plan-task ${active ? "active" : ""}`}
              onClick={() => chooseTask(item.operation)}
            >
              <span className="plan-task-mark">{active ? <CheckIcon /> : String(index + 1)}</span>
              <span className="plan-task-copy">
                <strong>{item.label}</strong>
                <small>{item.description}</small>
              </span>
              <span className="plan-task-req">
                {item.required.map((name) => FIELD_LABELS[name] ?? name).join(" · ")}
              </span>
            </button>
          );
        })}
      </div>

      <div className="plan-grid-2">
        <label className="plan-field">
          <span>开始时间 <small>北京时间</small></span>
          <input
            type="datetime-local"
            value={startLocal}
            onChange={(event) => setStartLocal(event.target.value)}
          />
        </label>
        {taskKey === "task1" ? (
          <label className="plan-field">
            <span>重访时间</span>
            <NumberStepper
              label="重访时间"
              value={revisitHours}
              min={48}
              max={168}
              onChange={(next) => {
                setRevisitHours(next);
                setEvalHours(Math.min(3 * next, 336));
              }}
            />
            <small className="plan-help">至少 48h；评估窗口默认取 3T，可再单独调整。</small>
          </label>
        ) : (
          <div className="plan-field">
            <span>时间窗</span>
            <NumberStepper label="时间窗" value={hours} min={24} max={336} onChange={setHours} />
            <small className="plan-help">本次求解的评估窗口，24–336h。</small>
          </div>
        )}
      </div>

      {taskKey === "task1" ? (
        <div className="plan-field">
          <span>评估窗口</span>
          <NumberStepper label="评估窗口" value={evalHours} min={48} max={336} onChange={setEvalHours} />
          <small className="plan-help">默认 3T，最长 336h。每 {revisitHours} 小时为一个周期，末段不足一个周期也保留。同一网格每周期只计一次。</small>
        </div>
      ) : null}

      {taskKey === "task2" ? (
        <div className="plan-grid-2">
          <label className="plan-field">
            <span>面积目标 %</span>
            <NumberStepper label="面积目标" value={areaTarget} min={1} max={100} onChange={setAreaTarget} />
            <small className="plan-help">按“至少成像一次”判定，默认 90%。</small>
          </label>
          <label className="plan-switch">
            <input
              type="checkbox"
              checked={autoExpand}
              onChange={(event) => setAutoExpand(event.target.checked)}
            />
            <span>
              自动扩窗
              <small>先试当前窗口，不达标再按 72h → 168h 扩窗，最多 3 次求解；报告标注实际窗口。</small>
            </span>
          </label>
        </div>
      ) : null}

      {taskKey === "task3" ? (
        <div className="plan-field">
          <span>最长重访上限 <small>小时</small></span>
          <NumberStepper label="最长重访" value={mrtHours} min={1} max={336} onChange={setMrtHours} />
          <small className="plan-help">
            至少 90% 的区域须有两次或更多独立访问，且最长空档不超过 {mrtHours} 小时。重叠或相接的时段合并，空档含夜间和窗口首尾。
          </small>
        </div>
      ) : null}

      {taskKey === "task4" || taskKey === "task5" || taskKey === "task6" ? (
        <div className="plan-grid-2">
          <label className="plan-field">
            <span>星数预算</span>
            <NumberStepper label="星数预算" value={nBudget} min={1} max={20} onChange={setNBudget} />
            <small className="plan-help">固定用 N 颗星求解。</small>
          </label>
          {taskKey === "task5" ? (
            <label className="plan-field">
              <span>面积目标 %</span>
              <NumberStepper label="面积目标" value={areaTarget} min={1} max={100} onChange={setAreaTarget} />
              <small className="plan-help">分位 MRT 覆盖的面积目标，默认 90%。</small>
            </label>
          ) : null}
          {taskKey === "task5" ? (
            <label className="plan-field">
              <span>面积分位 %</span>
              <NumberStepper label="面积分位" value={quantile} min={1} max={100} onChange={setQuantile} />
              <small className="plan-help">默认 90% 面积分位 MRT。</small>
            </label>
          ) : null}
        </div>
      ) : null}

      <p className="plan-note">开始时间按本机时区填写，提交时转成 UTC；AOI、载荷与云量在下一步统一设置。</p>
    </div>
  );

  const renderConstraintStep = () => (
    <div className="plan-step" key="constraints">
      <header className="plan-step-head">
        <h2>载荷与云量</h2>
        <p>本次只使用光学卫星；高光谱仍保留在目录与星历里，但不参与本场景选星。</p>
      </header>
      <div className="plan-grid-2">
        <label className="plan-field">
          <span>最大分辨率</span>
          <select
            value={maxResolution}
            onChange={(event) => setMaxResolution(Number(event.target.value))}
          >
            {RESOLUTION_OPTIONS.map((value) => (
              <option key={value} value={value}>
                {value} m
              </option>
            ))}
          </select>
        </label>
        <div className="plan-field">
          <span>可规划目录</span>
          <div className="plan-readout">
            <strong>{options?.capability.plannable ?? "—"} 颗</strong>
            <small>
              ≤{maxResolution} m 光学 · TLE 最大年龄 {options?.tle?.max_age_hours ?? "—"} h
            </small>
          </div>
        </div>
      </div>
      <label className="plan-switch">
        <input type="checkbox" checked={cloud} onChange={(event) => setCloud(event.target.checked)} />
        <span>
          按云量过滤
          <small>默认关闭。开启后按 AOI 内网格代表点的 Open-Meteo 逐小时 cloud_cover 剔除访问，覆盖面积可能减少。</small>
        </span>
      </label>
    </div>
  );

  const tle = options?.tle;
  const result = job?.result ?? null;

  const renderProgress = () => {
    const stageKey = progress?.stage ?? "queued";
    const cloudOn = jobSummary?.cloud_filter ?? cloud;
    const stages = cloudOn
      ? PROGRESS_STAGES
      : PROGRESS_STAGES.filter((item) => item.key !== "cloud");
    const activeIndex = stages.findIndex((item) => item.key === stageKey);
    return (
      <div className="plan-progress" role="status" aria-live="polite">
        <div className="plan-progress-head">
          <span className="plan-spinner" />
          <div>
            <strong>{progress?.label ?? (job?.status === "queued" ? "排队中…" : "准备中…")}</strong>
            <p>
              已用 {formatElapsed(elapsedSeconds)} · {Math.round(progress?.pct ?? 0)}%
            </p>
          </div>
        </div>
        <div className="plan-progress-bar" aria-hidden="true">
          <span style={{ width: `${Math.max(2, progress?.pct ?? 0)}%` }} />
        </div>
        <ol className="plan-progress-stages">
          {stages.map((item, index) => {
            const done = stageKey === "done" || (activeIndex >= 0 && index < activeIndex);
            const active = activeIndex === index;
            const current =
              active && progress?.current != null && progress?.total != null
                ? ` · ${progress.current}/${progress.total}`
                : "";
            return (
              <li key={item.key} className={`${done ? "done" : ""} ${active ? "active" : ""}`}>
                <span className="plan-progress-dot">{done ? <CheckIcon /> : index + 1}</span>
                <span>
                  {item.label}
                  {current}
                </span>
              </li>
            );
          })}
        </ol>
        <p className="plan-note">
          任务 {jobId}；关闭抽屉不会中断后台任务，重开可以从这里继续看。这里不估算剩余时间。
        </p>
      </div>
    );
  };

  const renderResult = (value: PlanResult) => {
    const cards = value.summary_cards ?? {};
    const sats = value.report_data?.sats ?? [];
    const feasible = Boolean(value.feasible);
    const task = value.task ?? taskKey;
    const taskLabel = value.task_label ?? activeTask?.label ?? "任务";
    const selection = (value.selection ?? {}) as {
      result?: Record<string, unknown>;
      recommended_result?: Record<string, unknown>;
    };
    const recommendation = selection.result ?? selection.recommended_result ?? {};
    const ceiling = cards.ceiling_area_pct;
    const primary = (() => {
      if (task === "task2") {
        return {
          label: `达标面积（目标 ${value.targets?.area_pct ?? areaTarget}%）`,
          value: `${formatNumber(cards.qualified_area_pct)}%`,
        };
      }
      if (task === "task3") {
        return {
          label: `达标面积（${value.targets?.min_visits ? `访问 ≥ ${value.targets.min_visits} 次，` : ""}最长重访 ≤ ${value.targets?.revisit_hours ?? mrtHours} h）`,
          value: `${formatNumber(cards.qualified_area_pct)}%`,
        };
      }
      if (task === "task4") {
        return {
          label: "覆盖面积",
          value: `${formatNumber(cards.covered_area_pct ?? cards.qualified_area_pct)}%`,
        };
      }
      if (task === "task5") {
        const seconds = Number(recommendation.area_quantile_mrt_s);
        const hoursValue = Number.isFinite(seconds)
          ? seconds / 3600
          : cards.area_weighted_mrt_minutes != null
            ? cards.area_weighted_mrt_minutes / 60
            : null;
        return {
          label: `${value.targets?.area_pct ?? areaTarget}% 面积分位 MRT`,
          value: hoursValue == null ? "—" : `${formatNumber(hoursValue)} h`,
        };
      }
      if (task === "task6") {
        const seconds = Number(recommendation.area_weighted_art_s);
        return {
          label: "面积加权 ART",
          value: Number.isFinite(seconds)
            ? `${formatNumber(seconds / 3600)} h`
            : formatDuration(cards.area_weighted_art_minutes),
        };
      }
      return {
        label: `达标面积（≤${value.targets?.revisit_hours ?? revisitHours} h · 目标 100%）`,
        value: `${formatNumber(cards.qualified_area_pct)}%`,
      };
    })();
    return (
      <div className="plan-result">
        {task === "task1" ? (
          <>
            <div className="plan-verdict">
              <strong>选中卫星 {cards.satellite_count ?? sats.length} 颗</strong>
              <span>
                {value.optimality === "time_limited" ? "限时求解 · " : ""}
                窗口 {value.window?.used_horizon_h ?? "—"} h
              </span>
            </div>
            {value.optimality === "feasible_heuristic" && (
              <p className="plan-note">整数求解器不可用，已采用贪心选星方案，卫星数量可能还能减少。</p>
            )}
            <RevisitCoverage period_coverage_pct={cards.period_coverage_pct} coverage_by_visit_pct={cards.coverage_by_visit_pct} />
            {value.accuracy_note && <p className="plan-note">{value.accuracy_note}</p>}
          </>
        ) : (
          <>
            <div className={`plan-verdict ${feasible ? "ok" : "warn"}`}>
              <strong>{feasible ? "目标可行" : "未达标"}</strong>
              <span>
                {taskLabel} · {value.optimality ?? "—"} · 窗口 {value.window?.used_horizon_h ?? "—"}h
                {value.window?.capped_by_horizon ? "（受 336h 上限限制）" : ""} · 候选{" "}
                {value.candidate_count ?? "—"} 颗
              </span>
            </div>
            <div className="plan-stats">
              <div>
                <span>选中卫星</span>
                <strong>{cards.satellite_count ?? sats.length}</strong>
              </div>
              <div>
                <span>{primary.label}</span>
                <strong>{primary.value}</strong>
              </div>
              <div>
                <span>评估窗口</span>
                <strong>{value.window?.used_horizon_h ?? "—"} h</strong>
              </div>
              <div>
                <span>全目录上限</span>
                <strong>{formatNumber(ceiling)}%</strong>
              </div>
            </div>
            <p className="plan-note">
              任务：{taskLabel}。KPI 口径以报告为准；面积加权 MRT {formatDuration(cards.area_weighted_mrt_minutes)}、ART{" "}
              {formatDuration(cards.area_weighted_art_minutes)}。
            </p>
          </>
        )}
        {value.window?.capped_by_horizon ? (
          <p className="plan-note">
            请求窗口 {evalHours}h，实际按 {value.window.used_horizon_h}h 计算。
          </p>
        ) : null}

        {sats.length > 0 ? (
          <table className="plan-table">
            <thead>
              <tr>
                <th>卫星</th>
                <th>类型</th>
                <th className="num">分辨率</th>
                <th className="num">过境</th>
              </tr>
            </thead>
            <tbody>
              {sats.map((item) => (
                <tr key={item.sat_id}>
                  <td>
                    {item.name}
                    <small>NORAD {item.sat_id}</small>
                  </td>
                  <td>{item.sensor_label}</td>
                  <td className="num">{item.resolution_m == null ? "—" : `${item.resolution_m} m`}</td>
                  <td className="num">{item.passes ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : null}

        {value.candidate_review?.summary ? (
          <p className="plan-note">
            候选与排除：目录 {value.candidate_review.catalog_total ?? "—"} 颗，入选{" "}
            {value.candidate_review.summary.selected ?? 0}、备选{" "}
            {value.candidate_review.summary.candidate ?? 0}、未采用{" "}
            {value.candidate_review.summary.excluded ?? 0}；逐颗原因见报告第 04 节。
          </p>
        ) : null}

        <div className="plan-report">
          <div>
            <strong>报告</strong>
            <p>{task === "task1" ? "五节：卫星构成 / 访问覆盖 / 推荐计划 / 候选与排除 / 口径与精度。" : "四节：卫星构成 / 访问覆盖 / 推荐计划 / 口径与精度。"}</p>
          </div>
          <div className="plan-report-actions">
            {report ? (
              <>
                <a className="plan-primary" href={fileUrl(report.relative_report)} target="_blank" rel="noopener">
                  打开报告
                </a>
                <button
                  type="button"
                  className="plan-ghost"
                  onClick={() => onAnalyze(report.relative_plan)}
                  disabled={!hasFixedPair}
                  title={hasFixedPair ? undefined : "先购买方案获得图像"}
                >
                  让 Agent 分析
                </button>
              </>
            ) : (
              <button type="button" className="plan-primary" onClick={() => void runReport()} disabled={reporting}>
                {reporting ? "生成中…" : "生成报告"}
              </button>
            )}
            <button type="button" className="plan-ghost" onClick={resetJob}>
              调整参数
            </button>
          </div>
        </div>
      </div>
    );
  };

  const summaryTask = jobSummary?.task ?? taskKey;
  const summaryTaskLabel = jobSummary?.task_label ?? activeTask?.label ?? "任务";
  const summaryParams =
    summaryTask === "task1"
      ? `≤ ${jobSummary?.revisit_hours ?? revisitHours} h · 窗口 ${jobSummary?.window_hours ?? evalHours} h`
      : summaryTask === "task3"
        ? `最长重访 ≤ ${jobSummary?.mrt_hours ?? mrtHours} h · 窗口 ${jobSummary?.hours ?? hours} h`
        : summaryTask === "task4" || summaryTask === "task5" || summaryTask === "task6"
          ? `${jobSummary?.n_budget ?? nBudget} 颗 · 窗口 ${jobSummary?.hours ?? hours} h`
          : `面积目标 ${jobSummary?.area_target_pct ?? areaTarget}% · 窗口 ${jobSummary?.hours ?? hours} h`;

  const renderSolveStep = () => (
    <div className="plan-step" key="solve">
      <header className="plan-step-head">
        <h2>求解并生成报告</h2>
        <p>求解在 RS-Service 里执行；关闭抽屉不会中断后台任务，重开可以继续看进度。</p>
      </header>

      <dl className="plan-summary">
        <div>
          <dt>范围</dt>
          <dd>{jobSummary?.aoi_label ?? (aoiWkt ? "自定义多边形" : aoi?.name ?? effectiveCode)}</dd>
        </div>
        <div>
          <dt>任务</dt>
          <dd>{summaryTaskLabel}</dd>
        </div>
        <div>
          <dt>参数</dt>
          <dd>{summaryParams}</dd>
        </div>
        <div>
          <dt>约束</dt>
          <dd>
            光学 · ≤{jobSummary?.max_resolution_m ?? maxResolution} m ·{" "}
            {(jobSummary?.cloud_filter ?? cloud) ? "云量过滤" : "不过滤云量"}
          </dd>
        </div>
      </dl>

      {error ? (
        <div className="plan-error" role="alert">
          {error}
        </div>
      ) : null}

      {pollError && !error ? <p className="plan-note">状态查询暂时失败，正在重试：{pollError}</p> : null}

      {!jobId ? (
        <button type="button" className="plan-solve" onClick={() => void solve()}>
          开始求解
          <ArrowIcon />
        </button>
      ) : null}

      {busy ? renderProgress() : null}

      {job?.status === "failed" ? (
        <div className="plan-error" role="alert">
          <strong>{job.error?.code ?? "execution_error"}</strong>
          <p>{job.error?.message ?? "求解失败"}</p>
          <button type="button" className="plan-ghost" onClick={resetJob}>
            返回修改
          </button>
        </div>
      ) : null}

      {job?.status === "completed" && result ? renderResult(result) : null}
    </div>
  );

  const renderHistoryCard = (run: PlanHistoryItem) => {
    const purchaseId = purchased[run.run_id];
    const custom = run.aoi_kind === "custom";
    return (
      <article className="history-card" key={run.run_id}>
        <div className="history-card-top">
          <span className="history-card-numeral">◷</span>
          <span className={`history-card-area${custom ? " custom" : ""}`}>
            {run.area_name || "—"}
          </span>
          {purchaseId ? (
            <span className="history-card-bought" title={`购买单 ${purchaseId}`}>
              已购买
            </span>
          ) : null}
        </div>
        <div className="history-card-kpi">
          <strong>{formatKpi(run)}</strong>
          <span>{run.kpi?.label ?? "KPI"}</span>
          <em>{run.sat_count} 颗星</em>
        </div>
        <div className="history-card-meta">
          <span className="mono">id {run.run_id}</span>
          <span>{run.task_label}</span>
          <span>{formatMoment(run.created_at)}</span>
        </div>
        <div className="history-card-window mono">
          {formatMoment(run.window_start)} → {formatMoment(run.window_end)}
        </div>
        <div className="history-card-actions">
          <a className="plan-primary" href={fileUrl(run.relative_report)} target="_blank" rel="noopener">
            打开报告
          </a>
          <button type="button" className="plan-ghost" onClick={() => onAnalyze(run.relative_plan)}>
            让 Agent 分析
          </button>
        </div>
      </article>
    );
  };

  const renderHistoryView = () => {
    const runs = history?.runs ?? [];
    const empty = history !== null && !historyLoading && !historyError && history.total === 0;
    return (
      <div className="history" key="history">
        <header className="history-head">
          <div>
            <span className="plan-mark">归档</span>
            <h2>历史结果</h2>
            <p>一份报告一张卡；六个任务的 run 都在这里，点开可看当时的任务与口径。</p>
          </div>
          <button type="button" className="plan-ghost" onClick={() => setView("wizard")}>
            返回向导
          </button>
        </header>

        {historyLoading && !history ? <div className="plan-loading">正在读取历史报告…</div> : null}

        {historyError ? (
          <div className="plan-error" role="alert">
            <strong>历史报告读取失败</strong>
            <p>{historyError}</p>
            <button type="button" className="plan-ghost" onClick={() => setHistorySeq((value) => value + 1)}>
              重试
            </button>
          </div>
        ) : null}

        {empty ? (
          <div className="history-empty">
            <strong>还没有历史报告</strong>
            <p>先完成一次求解；报告会归档到这里。</p>
            <button type="button" className="plan-primary" onClick={() => setView("wizard")}>
              回到向导
            </button>
          </div>
        ) : null}

        {runs.length > 0 ? <div className="history-grid">{runs.map(renderHistoryCard)}</div> : null}
      </div>
    );
  };

  const stepContent = [renderAoiStep, renderTaskStep, renderConstraintStep, renderSolveStep][step];

  return (
    <div
      className="plan-overlay"
      role="dialog"
      aria-modal="true"
      aria-label="卫星成图"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget && !jobId) onClose();
      }}
    >
      <div className="plan-shell">
        <button type="button" className="plan-close plan-close-fixed" onClick={onClose} aria-label="关闭">
          <CloseIcon />
        </button>
        <aside className="plan-rail">
          <div className="plan-rail-head">
            <div>
              <span className="plan-mark">成图</span>
              <h2>成图规划</h2>
            </div>
          </div>
          <ol className="plan-steps">
            {STEPS.map((label, index) => {
              const active = view === "wizard" && index === step;
              const done = index < step;
              return (
                <li key={label}>
                  <button
                    type="button"
                    className={`${active ? "active" : ""} ${done ? "done" : ""}`}
                    aria-current={active ? "step" : undefined}
                    onClick={() => {
                      if (view === "history") {
                        setView("wizard");
                        if (index <= step) setStep(index);
                        return;
                      }
                      if (index < step) setStep(index);
                    }}
                    disabled={view === "wizard" && index > step}
                  >
                    <span className="plan-step-dot">{done ? <CheckIcon /> : index + 1}</span>
                    <span>{label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
          <div className="plan-rail-split" role="separator" aria-orientation="horizontal" />
          <button
            type="button"
            className={`plan-rail-history${view === "history" ? " active" : ""}`}
            aria-pressed={view === "history"}
            aria-label="历史结果"
            onClick={() => setView(view === "history" ? "wizard" : "history")}
          >
            <span className="plan-rail-history-icon">
              <HistoryIcon />
            </span>
            <span>历史结果</span>
            {history && history.total > 0 ? <em>{history.total}</em> : null}
          </button>
          <div className="plan-rail-foot">
            <span>{options?.capability.plannable ?? "—"} 颗可规划</span>
            <small>浙江省 · 5 km 网格 · 光学 ≤10m</small>
          </div>
        </aside>

        <section className={`plan-main${view === "history" ? " is-history" : ""}`}>
          {view === "wizard" && optionsError ? (
            <div className="plan-error" role="alert">
              <strong>规划服务不可用</strong>
              <p>{optionsError}</p>
            </div>
          ) : null}
          {view === "wizard" && !options && !optionsError ? (
            <div className="plan-loading">正在读取任务与范围…</div>
          ) : null}
          {view === "wizard" && options ? stepContent() : null}
          {view === "history" ? renderHistoryView() : null}

          {view === "wizard" && options ? (
            <footer className="plan-nav">
              <button
                type="button"
                className="plan-ghost"
                onClick={() => (step === 0 ? onClose() : setStep(step - 1))}
              >
                {step === 0 ? "取消" : "上一步"}
              </button>
              {step < 3 ? (
                <button type="button" className="plan-primary" disabled={!canGoNext} onClick={() => setStep(step + 1)}>
                  下一步
                  <ArrowIcon />
                </button>
              ) : (
                <button type="button" className="plan-ghost" onClick={onClose}>
                  完成
                </button>
              )}
            </footer>
          ) : null}
        </section>
      </div>

      <MapDrawModal
        open={drawOpen}
        initialWkt={aoiWkt}
        onClose={() => setDrawOpen(false)}
        onComplete={(wkt) => {
          setAoiWkt(wkt);
          setDrawOpen(false);
        }}
      />
    </div>
  );
}
