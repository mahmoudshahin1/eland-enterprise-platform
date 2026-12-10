import { driver, type DriveStep } from 'driver.js';
import 'driver.js/dist/driver.css';
import { markCustomerTourSeen, type CustomerTourPageKey } from '../../../domain/customerTour';
import type { CustomerTourStepDef } from './tourSteps';

function elementVisible(selector: string): boolean {
  const el = document.querySelector(selector);
  if (!el || !(el instanceof HTMLElement)) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  const rect = el.getBoundingClientRect();
  return rect.width > 0 && rect.height > 0;
}

function isModalOpen(): boolean {
  return Boolean(
    document.querySelector('[role="dialog"]:not([aria-hidden="true"]), [data-modal-open="true"], .fixed.inset-0.z-40, .fixed.inset-0.z-50')
  );
}

/** Filter to visible anchors; optional steps drop silently when missing. */
export function filterVisibleTourSteps(steps: CustomerTourStepDef[]): CustomerTourStepDef[] {
  return steps.filter((step) => {
    const visible = elementVisible(step.element);
    if (visible) return true;
    return false;
  });
}

export function startCustomerTour(input: {
  userId: string;
  page: CustomerTourPageKey;
  steps: CustomerTourStepDef[];
  onDone?: () => void;
}): { destroy: () => void } | null {
  if (isModalOpen()) return null;
  const visible = filterVisibleTourSteps(input.steps);
  if (!visible.length) {
    markCustomerTourSeen(input.userId, input.page);
    input.onDone?.();
    return null;
  }

  const driveSteps: DriveStep[] = visible.map((step) => ({
    element: step.element,
    popover: {
      title: step.title,
      description: step.description,
      side: 'bottom',
      align: 'start',
    },
  }));

  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    markCustomerTourSeen(input.userId, input.page);
    input.onDone?.();
  };

  const d = driver({
    showProgress: true,
    animate: true,
    allowClose: true,
    overlayOpacity: 0.45,
    stagePadding: 6,
    steps: driveSteps,
    onDestroyStarted: () => {
      finish();
      d.destroy();
    },
    onDestroyed: () => {
      finish();
    },
  });

  d.drive();
  return {
    destroy: () => {
      finish();
      d.destroy();
    },
  };
}
