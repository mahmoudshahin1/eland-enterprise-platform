/**
 * Centralized icon registry for the Energya Connect design system.
 *
 * ONE source of truth mapping domain concepts → concrete icon components.
 * Business/domain code should import named icons from here rather than
 * reaching into `lucide-react` directly, so the visual language stays
 * consistent and swappable.
 *
 * Strategy:
 *  - Prefer the already-installed `lucide-react` (v0.546) for generic glyphs.
 *  - Reuse the existing bespoke `WoodenDrumIcon` (cable reel / drum).
 *  - Add bespoke SVGs only for cable-manufacturing glyphs lucide lacks
 *    (e.g. `CableCrossSectionIcon`).
 *
 * All icons share the same signature: `React.ComponentType<{ className?: string }>`
 * (SVG props), render at 24×24 with `currentColor`, so they inherit text color
 * and size via Tailwind classes (e.g. `className="h-4 w-4 text-brand-600"`).
 */
import { WoodenDrumIcon } from '../../common/WoodenDrumIcon';
import { CableCrossSectionIcon } from './CableCrossSectionIcon';

export { CableCrossSectionIcon, WoodenDrumIcon };
