import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { startVisitTracking, trackPage } from '../../utils/visitTracker';

// AYK-548: starts the visit's tracking once and counts each page. Renders nothing.
export default function VisitTracker() {
  const location = useLocation();
  const first = useRef(true);
  useEffect(() => { startVisitTracking(); }, []);
  useEffect(() => { if (first.current) { first.current = false; return; } trackPage(); }, [location.pathname]);
  return null;
}
