/** Open the full settings layer through the sidebar's quick preferences. */
export async function openFullSettings(page) {
  await page.locator('.uwork-sidebar-footer-btn').click();
  await page.locator('.uwork-sidebar-footer [role="dialog"]').getByRole('button', { name: 'Settings', exact: true }).click();
}
