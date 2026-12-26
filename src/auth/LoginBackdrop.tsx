import { useEffect, useState } from 'react';

// Photos from Energya Cables' official website (energyacables.com).
const PHOTOS = [
  '/login/cable-drums.jpg',
  '/login/power-cables.jpg',
  '/login/plant-at-dusk.jpg',
  '/login/substation.jpg',
];
const SLIDE_MS = 6000;

/** Full-page crossfading photos behind the sign-in card. Stays on the first one for reduced motion. */
export function LoginBackdrop() {
  const [active, setActive] = useState(0);

  useEffect(() => {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const timer = window.setInterval(() => setActive((i) => (i + 1) % PHOTOS.length), SLIDE_MS);
    return () => window.clearInterval(timer);
  }, []);

  return (
    <div className="fixed inset-0 overflow-hidden bg-brand-900" aria-hidden="true">
      {PHOTOS.map((src, i) => (
        <img
          key={src}
          src={src}
          alt=""
          loading="eager"
          className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 motion-reduce:transition-none ${
            i === active ? 'opacity-100' : 'opacity-0'
          }`}
        />
      ))}
      <div className="absolute inset-0 bg-brand-900/65" />
    </div>
  );
}
