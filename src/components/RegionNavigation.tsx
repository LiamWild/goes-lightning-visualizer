interface RegionNavigationProps {
  regionName: string
  isNational: boolean
  onReturnToNational: () => void
  onResetView: () => void
}

export function RegionNavigation({
  regionName,
  isNational,
  onReturnToNational,
  onResetView,
}: RegionNavigationProps) {
  return (
    <nav className="region-navigation" aria-label="Geographic view">
      <span className="region-navigation__name">{regionName}</span>
      <div className="region-navigation__actions">
        {!isNational && (
          <button
            type="button"
            onClick={onReturnToNational}
          >
            ← United States
          </button>
        )}
        <button type="button" onClick={onResetView}>Reset view</button>
      </div>
    </nav>
  )
}
