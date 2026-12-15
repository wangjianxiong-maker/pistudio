import assert from 'node:assert/strict';

// Run with a fresh page, an installed documents plugin and a session linking a real DOCX.
export async function checkWordPanel(page, { url, file, phrase }) {
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  const link = page.getByRole('link', { name: file, exact: true }).first();
  await link.waitFor();
  await page.locator('button[aria-label="显示文件面板"]:visible').first().click();
  await page.locator('.uwork-side-launcher-row').filter({ hasText: 'Word文档' }).first().click();
  const viewer = page.locator('iframe[src*="server=documents"]:visible').contentFrame();
  await viewer.getByText('打开你的 Word 文件').waitFor();
  await viewer.locator('body').evaluate(body => { body.dataset.instance = 'original'; });
  await link.click();
  await viewer.getByText(phrase).first().waitFor();
  assert.equal(await viewer.locator('body').getAttribute('data-instance'), 'original');
  assert.equal(await page.locator('.uwork-side-tab:visible').count(), 1);
  await page.reload({ waitUntil:'domcontentloaded' });
  await viewer.getByText(phrase).first().waitFor();
  assert.equal(await page.locator('.uwork-side-tab:visible').count(), 1);
}
