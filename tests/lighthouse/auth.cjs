/**
 * Logowanie przed pomiarem Lighthouse /plan (demo@user.pl).
 * Endpoint demo-login działa tylko w środowisku testowym z hookami
 * (APP_ENV=test, OTP_TEST_ENDPOINT_ENABLED=true, DEMO_LOGIN_ENABLED=true).
 */
module.exports = async (browser, { url }) => {
  const base = process.env.PB_URL || 'http://127.0.0.1:8091'
  const response = await fetch(`${base}/api/ordynariat/demo-login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: 'demo@user.pl', code: '12345' }),
  })
  if (!response.ok) throw new Error(`demo-login: ${response.status}`)
  const { token, record } = await response.json()
  const user = JSON.stringify({ ...record, email: record.email || 'demo@user.pl' })

  const page = await browser.newPage()
  try {
    // Statyczny plik ustawia origin bez ładowania aplikacji i rejestracji SW.
    await page.goto(`${new URL(url).origin}/early-theme.js`, { waitUntil: 'domcontentloaded' })
    await page.evaluate(
      ([sessionToken, sessionUser]) => {
        localStorage.setItem('ordynariat:web:token', sessionToken)
        localStorage.setItem('ordynariat:web:user', sessionUser)
      },
      [token, user],
    )
  } finally {
    await page.close()
  }
}
