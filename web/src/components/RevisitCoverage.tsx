interface Props {
  coverage_by_visit_pct?: number[] | null;
}

export function percent(value?: number | null) {
  if (value == null) return "—";
  if (value > 99.94 && value < 100) return value > 99.99 ? ">99.99%" : value.toFixed(2) + "%";
  if (value > 0 && value < 0.05) return value < 0.01 ? "<0.01%" : value.toFixed(2) + "%";
  return value.toFixed(1) + "%";
}

export function RevisitCoverage({ coverage_by_visit_pct: levels }: Props) {
  return (
    <section className="revisit-coverage" aria-label="重访次数分布">
      <h4>重访次数分布</h4>
      <p className="plan-note">首次覆盖后，每次独立访问计一次重访。各档包含更高次数的面积，不能相加；次数按评估窗口 ÷ 重访间隔向下取整封顶，超出部分并入最高档。</p>
      {levels?.length ? levels.map((pct, index) => index === 1 ? null : (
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
