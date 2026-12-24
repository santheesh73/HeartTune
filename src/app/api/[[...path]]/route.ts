import { NextResponse } from 'next/server'

// The page route is an optional catch-all, so without this an unknown API path would get the
// app's HTML with status 200.
const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 })

export {
  notFound as GET,
  notFound as HEAD,
  notFound as POST,
  notFound as PUT,
  notFound as PATCH,
  notFound as DELETE,
}
