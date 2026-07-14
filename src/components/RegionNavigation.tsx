interface RegionNavigationProps {
  regionName: string
  isNational: boolean
  onReturnToNational: () => void
}

export function RegionNavigation({
  regionName,
  isNational,
  onReturnToNational,
}: RegionNavigationProps) {
  return (
    <nav className="region-navigation" aria-label="Geographic view">
      {!isNational && (
        <button
          type="button"
          className="region-navigation__back"
          onClick={onReturnToNational}
        >
          ← USA
        </button>
      )}
      <span className="region-navigation__name">{regionName}</span>
    </nav>
  )
}
