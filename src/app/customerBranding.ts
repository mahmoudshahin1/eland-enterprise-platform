export interface CustomerBranding {
  primary: string;
  secondary: string;
  logoUrl: string | null;
  tagline: string | null;
}

const DEFAULT_PRIMARY = '#0050a2';
const DEFAULT_SECONDARY = '#3373b5';

function safeColor(value: unknown, fallback: string) {
  const color = String(value ?? '').trim();
  return /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

export function resolveCustomerBranding(profile: Record<string, unknown> | null | undefined): CustomerBranding {
  return {
    primary: safeColor(profile?.brandPrimaryColor, DEFAULT_PRIMARY),
    secondary: safeColor(profile?.brandSecondaryColor, DEFAULT_SECONDARY),
    logoUrl: typeof profile?.companyLogoUrl === 'string' && profile.companyLogoUrl.trim() ? profile.companyLogoUrl.trim() : null,
    tagline: typeof profile?.companyTagline === 'string' && profile.companyTagline.trim() ? profile.companyTagline.trim() : null,
  };
}
