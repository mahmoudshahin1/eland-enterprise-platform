import React from 'react';

/** The design's tray (a figure card's icon, filled). */
export const TrayIcon = React.forwardRef<SVGSVGElement, React.SVGProps<SVGSVGElement>>(function TrayIcon(props, ref) {
  return (
    <svg ref={ref} viewBox="0 0 24 24" fill="currentColor" aria-hidden {...props}>
      <path d="M4 3h16l2.5 11v7h-21v-7zM5.9 5.3L4.2 13H8.5a3.5 3.5 0 007 0h4.3L18.1 5.3z" />
    </svg>
  );
});

/** The design's workflow line icon: three boxes joined. */
export const FlowIcon: React.FC<{ className?: string }> = ({ className }) => (
  <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
    <path d="M4 4h6v5H4zM14 4h6v5h-6zM14 15h6v5h-6zM10 6.5h4M7 9v8.5h7" />
  </svg>
);
