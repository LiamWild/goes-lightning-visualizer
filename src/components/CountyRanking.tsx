import type {
  CountyMetric,
  CountyRankingEntry,
  CountyWindow,
} from '../counties/countyAggregation'

interface CountyRankingProps {
  entries: CountyRankingEntry[]
  windowMinutes: CountyWindow
  metric: CountyMetric
  onWindowChange: (windowMinutes: CountyWindow) => void
  onMetricChange: (metric: CountyMetric) => void
  onSelectCounty: (countyId: string) => void
}

function formatDensity(value: number) {
  if (value < 0.01) return '<0.01'
  if (value < 1) return value.toFixed(2)
  return value.toFixed(1)
}

export function CountyRanking({
  entries,
  windowMinutes,
  metric,
  onWindowChange,
  onMetricChange,
  onSelectCounty,
}: CountyRankingProps) {
  return (
    <aside className="county-ranking" aria-label="Most active Florida counties">
      <div className="county-ranking__controls">
        <span>activity</span>
        <label>
          <span className="sr-only">Activity period</span>
          <select
            value={windowMinutes}
            onChange={(event) => onWindowChange(Number(event.target.value) as CountyWindow)}
          >
            <option value={5}>5m</option>
            <option value={15}>15m</option>
            <option value={60}>60m</option>
          </select>
        </label>
        <label>
          <span className="sr-only">Ranking metric</span>
          <select
            value={metric}
            onChange={(event) => onMetricChange(event.target.value as CountyMetric)}
          >
            <option value="total">total</option>
            <option value="density">per mi²</option>
          </select>
        </label>
      </div>

      {entries.length > 0 ? (
        <ol className="county-ranking__list">
          {entries.map((county, index) => (
            <li key={county.countyId}>
              <span className="county-ranking__position">{index + 1}</span>
              <button type="button" onClick={() => onSelectCounty(county.countyId)}>
                {county.name}
              </button>
              <span className="county-ranking__value">
                {metric === 'total'
                  ? county.total.toLocaleString()
                  : `${formatDensity(county.strikesPerSquareMile)} /mi²`}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="county-ranking__quiet">no recent activity</p>
      )}
    </aside>
  )
}
