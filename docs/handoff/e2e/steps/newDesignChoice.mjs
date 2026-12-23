// The "New design" switch of My profile (R13-12), driven the way a person does it. The older dashboard steps test the classic
// dashboards, so they choose Off for their account first; r13ManagerPilots gives the choice back (Follow the default).
export async function chooseNewDesign(s, choice, { timeout = 15000 } = {}) {
  await s.go('/internal/profile');
  const button = await s.waitFor(() => s.document.querySelector(`[data-testid="new-design-${choice}"]`), { what: `New design: ${choice}`, timeout });
  if (button.getAttribute('aria-checked') !== 'true') await s.click(button, { settle: 800 });
  await s.waitFor(() => s.document.querySelector(`[data-testid="new-design-${choice}"]`)?.getAttribute('aria-checked') === 'true', { what: `New design ${choice} saved`, timeout: 10000 });
}
