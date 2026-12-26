import { PointerEvent, ReactNode } from 'react';

const MAX_TILT_DEG = 3;

/** The sign-in box: floats above the photos and leans toward the mouse (styles: .login-float in index.css). */
export function FloatingCard({ children }: { children: ReactNode }) {
  const lean = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'mouse') return;
    const box = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - box.left) / box.width - 0.5;
    const y = (e.clientY - box.top) / box.height - 0.5;
    e.currentTarget.style.setProperty('--tilt-x', `${(-y * MAX_TILT_DEG).toFixed(2)}deg`);
    e.currentTarget.style.setProperty('--tilt-y', `${(x * MAX_TILT_DEG).toFixed(2)}deg`);
  };
  const rest = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.style.removeProperty('--tilt-x');
    e.currentTarget.style.removeProperty('--tilt-y');
  };

  return (
    <div className="login-float w-full" onPointerMove={lean} onPointerLeave={rest}>
      <div className="login-card rounded-panel bg-white p-6 sm:p-8">{children}</div>
    </div>
  );
}
