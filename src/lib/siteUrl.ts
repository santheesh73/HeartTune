/** The public address of this deployment, without a slash at the end. */
export function getSiteUrl() {
  // Vercel gives the host only.
  const vercelHost = process.env.VERCEL_PROJECT_PRODUCTION_URL
  const url =
    process.env.NEXT_PUBLIC_SITE_URL ||
    (vercelHost && `https://${vercelHost}`) ||
    `http://localhost:${process.env.PORT || 3000}`
  return url.trim().replace(/\/+$/, '')
}
