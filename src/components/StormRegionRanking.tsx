import type { StormCellVisualState } from '../types/lightning'

interface StormRegionRankingProps {
  clusters: StormCellVisualState[]
}

function formatRate(value: number | undefined) {
  if (value === undefined) return '—'
  if (value < 0.1) return '<0.1/min'
  return `${value.toFixed(1)}/min`
}

export function StormRegionRanking({ clusters }: StormRegionRankingProps) {
  const ranked = [...clusters]
    .sort((left, right) => (right.flashesPerMinute ?? 0) - (left.flashesPerMinute ?? 0))
    .slice(0, 3)

  return (
    <aside className="county-ranking" aria-label="Most electrically active storm regions">
      <div className="county-ranking__controls">
        <span>electrical regions</span>
        <span>live · 5m</span>
      </div>

      {ranked.length > 0 ? (
        <ol className="county-ranking__list">
          {ranked.map((cluster, index) => (
            <li key={cluster.id}>
              <span className="county-ranking__position">{index + 1}</span>
              <span className="storm-region-ranking__label">{cluster.label ?? 'Florida activity'}</span>
              <span className="county-ranking__value">
                {formatRate(cluster.flashesPerMinute)}
              </span>
            </li>
          ))}
        </ol>
      ) : (
        <p className="county-ranking__quiet">no clustered activity</p>
      )}
    </aside>
  )
}
