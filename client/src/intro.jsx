import { useEffect, useState } from 'react';

// One-time "book opening" reveal when the app loads.
export default function Intro() {
  const [gone, setGone] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setGone(true), 1500);
    return () => clearTimeout(t);
  }, []);
  if (gone) return null;
  return (
    <div className="intro" aria-hidden="true">
      <div className="cover left"><span className="cover-title">Study</span></div>
      <div className="cover right"><span className="cover-title">Sync</span></div>
    </div>
  );
}