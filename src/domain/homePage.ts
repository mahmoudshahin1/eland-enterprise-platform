/**
 * The one home page per user (R5), as pure rules: what it puts first for the signed-in role, the button that opens
 * the role's own work page (where WP-A used to land it), and whether the company overview is the page or folds under
 * the role's work. The page (src/components/home/HomePage.tsx) draws it from existing dashboard parts.
 */
import { isSystemAdministrator, normalizeRoleCodes, roleWork, type RoleHome, type RoleWork } from './internalNavPolicy';

/** The departments whose home lists the quotations waiting in their box. */
export type BoxDepartment = 'costing' | 'procurement' | 'planning';

export interface HomePlan {
  work: RoleWork | null;
  /** The role's own work page (WP-A's landing) and the words on its button; null when the overview is the page. */
  workPage: { page: RoleHome; label: string } | null;
  /** One line under the greeting: what the page shows first. */
  intro: string;
  /** Sales: the home offers New Quotation too. */
  newQuotation: boolean;
  /** The company overview is the page (no work of its own: administrator, Auditor, Report viewer) or folds under the work. */
  overview: 'page' | 'folded';
  /** The company overview section that counts this department's work (its cards open the department's lists). */
  overviewSection: 'costing' | 'procurement' | 'orders' | null;
  /** A box department: the home lists what waits in its box. */
  boxDepartment: BoxDepartment | null;
  /** The administrator's home also folds the Sales dashboard ("Sales"), loaded when opened (R5 review). */
  salesFold: boolean;
}

const WORK: Record<RoleWork, { label: string; intro: string; overviewSection: HomePlan['overviewSection']; boxDepartment: BoxDepartment | null }> = {
  technical_office_manager: {
    label: 'Open Incoming',
    intro: 'Your office today: what needs you first, what came in, and what each engineer is working on.',
    overviewSection: null,
    boxDepartment: null,
  },
  technical_office_engineer: {
    label: 'Open my box',
    intro: 'Your box and your own work. Each card opens the list it counts.',
    overviewSection: null,
    boxDepartment: null,
  },
  sales: { label: 'Open quotations', intro: '', overviewSection: null, boxDepartment: null },
  costing: {
    label: 'Open the Costing box',
    intro: 'What waits for Costing: releases from the Technical Office and questions from Sales.',
    overviewSection: 'costing',
    boxDepartment: 'costing',
  },
  procurement: {
    label: 'Open the Procurement box',
    intro: 'Questions from Technical Office engineers waiting for Procurement.',
    overviewSection: 'procurement',
    boxDepartment: 'procurement',
  },
  planning: {
    label: 'Open Planning',
    intro: 'The quotations the Technical Office released, newest first.',
    overviewSection: null,
    boxDepartment: 'planning',
  },
  finance: {
    label: 'Open Order Release',
    intro: 'Orders at each release stage. Each card opens its stage.',
    overviewSection: 'orders',
    boxDepartment: null,
  },
};

/** The home page of a user holding these roles. */
export function homePlanFor(roles: readonly string[]): HomePlan {
  const found = roleWork(roles);
  if (!found) {
    return {
      work: null,
      workPage: null,
      intro: 'Where the work stands in every department today.',
      newQuotation: false,
      overview: 'page',
      overviewSection: null,
      boxDepartment: null,
      salesFold: isSystemAdministrator(roles),
    };
  }
  const w = WORK[found.work];
  const salesManager = normalizeRoleCodes(roles).includes('SALES_MANAGER');
  const intro = found.work === 'sales' ? (salesManager ? 'Your team’s quotations and where each one is now.' : 'Your quotations and where each one is now.') : w.intro;
  return {
    work: found.work,
    workPage: { page: found.page, label: w.label },
    intro,
    newQuotation: found.work === 'sales',
    overview: 'folded',
    overviewSection: w.overviewSection,
    boxDepartment: w.boxDepartment,
    salesFold: false,
  };
}

/** "Welcome back, Sara" from the user's full name (the first word), or "Welcome back". */
export function homeGreeting(fullName: string | null | undefined): string {
  const first = (fullName || '').trim().split(/\s+/)[0];
  return first ? `Welcome back, ${first}` : 'Welcome back';
}

/** The greeting of a manager's dashboard, by the hour of the reader's own clock. */
export function dayGreeting(fullName: string | null | undefined, hour: number = new Date().getHours()): string {
  const first = (fullName || '').trim().split(/\s+/)[0];
  const part = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return first ? `${part}, ${first}` : part;
}

/** The list over a box department's waiting quotations, and what it says when the box is empty. */
export const BOX_WAITING_TEXT: Record<BoxDepartment, { title: string; empty: string }> = {
  costing: { title: 'Waiting in the Costing box', empty: 'Nothing is waiting for Costing.' },
  procurement: { title: 'Waiting for Procurement', empty: 'No quotation is waiting for Procurement.' },
  planning: { title: 'Released recently', empty: 'No quotation has been released yet.' },
};

/** How many waiting quotations the home lists (the button opens the whole box). */
export const HOME_WAITING_ROWS = 5;
