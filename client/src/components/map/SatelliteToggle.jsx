import { useTranslation } from 'react-i18next';

// Small switch between the street map and aerial photos, so a requester can put the pin on
// the exact door of the house. Placed inside a `relative` map wrapper.
export default function SatelliteToggle({ satellite, onChange }) {
  const { t } = useTranslation();
  return (
    <button type="button" data-testid="map-satellite-toggle" aria-pressed={satellite}
      onClick={() => onChange(!satellite)}
      className="absolute top-2 end-2 z-[1000] px-3 py-1.5 rounded-pill text-[12.5px] bg-surface text-fg border border-border shadow-sm">
      {satellite ? `🗺️ ${t('map.standard_map')}` : `🛰️ ${t('map.satellite')}`}
    </button>
  );
}
