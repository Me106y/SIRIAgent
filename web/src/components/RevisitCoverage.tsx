interface Props {
  hours?: number | null;
  qualified_area_pct?: number | null;
  covered_area_pct?: number | null;
  coverage_by_visit_pct?: number[] | null;
}

export function percent(value?: number | null) {
  if (value == null) return "—";
  if (value > 99.94 && value < 100) return value > 99.99 ? ">99.99%" : value.toFixed(2) + "%";
  if (value > 0 && value < 0.05) return value < 0.01 ? "<0.01%" : value.toFixed(2) + "%";
  return value.toFixed(1) + "%";
}

export function RevisitCoverage({ hours, qualified_area_pct, covered_area_pct, coverage_by_visit_pct: levels }: Props) {
  return (
    <section className="revisit-coverage" aria-label="区域覆盖估算">
      <div className="plan-stats">
        <div>
          <span>{hours ? hours + " 小时内可重访" : "可重访面积"}</span>
          <strong>{percent(qualified_area_pct)}</strong>
        </div>
        <div>
          <span>至少覆盖一次</span>
          <strong>{percent(covered_area_pct)}</strong>
        </div>
      </div>
      <p className="plan-note">两项均按全区面积估算。可重访区域至少有一次有效覆盖，最长空档含夜间和窗口首尾。</p>
      <h4>重访次数分布</h4>
      <p className="plan-note">首次覆盖后，每次独立访问计一次重访。各档包含更高次数的面积，不能相加。次数统计不限间隔。</p>
      {levels?.length ? levels.map((pct, index) => (
        <div className="revisit-row" key={index}>
          <span>{index ? `至少重访 ${index} 次` : "至少覆盖 1 次"}</span>
          <span className="revisit-track" aria-hidden="true"><span style={{ width: pct + "%" }} /></span>
          <strong>{percent(pct)}</strong>
        </div>
      )) : <p className="plan-note">次数分布 —</p>}
      {levels?.length === 1 && <p className="plan-note">没有重复访问</p>}
    </section>
  );
}
