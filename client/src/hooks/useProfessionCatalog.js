import { useEffect, useState } from 'react';
import { listCategories, listServices } from '../services/serviceService';

// AYK-576: the professions and their services, read once per page, for the search box and its results.
let cached = null;
export default function useProfessionCatalog(enabled = true) {
  const [catalog, setCatalog] = useState(cached);
  useEffect(() => {
    if (!enabled || cached) return undefined;
    let alive = true;
    Promise.all([listCategories(), listServices().catch(() => [])])
      .then(([categories, services]) => { cached = { categories: categories || [], services: services || [] }; if (alive) setCatalog(cached); })
      .catch(() => { if (alive) setCatalog({ categories: [], services: [] }); });
    return () => { alive = false; };
  }, [enabled]);
  return catalog;
}
