import type { APIRoute } from 'astro'
import { handleRemote } from '../../../remote/api'
import { ensureLanServer } from '../../../remote/lan-server'

export const prerender = false

// Loopback entry point: the jukebox window talks to the host endpoints here.
// Phones reach the same handler through the network listener instead.
const handle: APIRoute = ({ request }) =>
  handleRemote(request, { lan: false, source: 'local', startLan: ensureLanServer })

export const GET = handle
export const POST = handle
export const PUT = handle
